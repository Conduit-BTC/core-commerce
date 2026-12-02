/**
 * Known issues batch 26 (Devin's review of #61): three gaps in binding a
 * buyer's order quote to the seller's signed listing price.
 *
 * - A stale stored rate accepted a fiat order. The seller's rate query
 *   starts from the rate saved in the browser and falls back to it when a
 *   fetch fails, and acceptance converted the listing at that rate whatever
 *   its age. An observed rate older than checkout's quote limit now counts as
 *   no rate: acceptance asks for a refresh, and the invoice amount is not
 *   filled in ("rates not loaded"). A configured rate, an order already
 *   accepted and the seller's "Accept buyer's price" are unchanged.
 * - The 10% allowance for rate movement rounded down: an 11-sat listing
 *   accepted a 9-sat quote. It now rounds up.
 * - The invoice suggestion stopped at the first line it could not check, so
 *   a later line's blocker (here a changed listing currency) was never seen:
 *   the seller was offered to accept the buyer's price, and confirming then
 *   refused. Every line is checked now, and a blocker anywhere wins.
 *
 * Acceptance runs over the real Dexie schema on in-memory IndexedDB with
 * real signatures; the invoice form hook renders with react-dom and a
 * stand-in payment automation.
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  spyOn,
} from "bun:test"
import {
  acceptMerchantOrder,
  admitPublicEvent,
  orderSchema,
  parseProductEvent,
  suggestOrderInvoiceAmountSats,
  type OrderSchema,
  type ProductSchema,
  type SignedPublicNostrEvent,
} from "../src/internal"
import { __resetProtectedReadSigner } from "../src/engine/account/protected-read-authorization"
import type { BtcUsdRateQuote } from "../src/protocol/pricing"
import { useMerchantInvoiceForm } from "../src/react/useMerchantInvoiceForm"
import * as paymentAutomation from "../src/react/useMerchantPaymentAutomation"
import {
  installMerchantInventoryTestDb,
  listing,
  merchant,
  observed,
  order,
  signInMerchant,
} from "../../../tests/support/merchant-inventory-fixture"
import { installHookWindow, renderHook } from "./support/render-hook"

const testDb = installMerchantInventoryTestDb()
/** The seller's price checks at the default store settings. */
const POLICY = { underpaymentTolerancePercent: 10, rateMaxAgeMs: 300_000 }

beforeEach(() => {
  __resetProtectedReadSigner()
  signInMerchant()
})

const session = {
  merchantPubkey: merchant,
  authenticatedPubkey: merchant as string | null,
  shouldContinue: () => true,
}

const MINUTE_MS = 60_000
/** A BTC/USD quote the rate feed reported `ageMs` ago. */
const observedRate = (ageMs: number): BtcUsdRateQuote => ({
  rate: 100_000,
  fetchedAt: Date.now() - ageMs,
  source: "mempool",
})

async function product(event: SignedPublicNostrEvent): Promise<ProductSchema> {
  const admission = await admitPublicEvent(event)
  if (admission.status !== "verified") throw new Error("fixture")
  return parseProductEvent(admission.event)
}

/** One line quoting `sats` for a listing priced `usd` dollars. */
function fiatOrder(id: string, name: string, usd: number, sats: number) {
  const placed = order(id, [{ name, quantity: 1 }], { subtotal: sats })
  placed.items[0]!.priceAtPurchase = sats
  placed.items[0]!.sourcePrice = {
    amount: usd,
    currency: "USD",
    normalizedCurrency: "USD",
  }
  return placed
}

it("known issues 26: a stored rate older than checkout's quote limit neither accepts a fiat order nor fills in its invoice (was: both, at that rate)", async () => {
  const event = listing("camera", {
    stock: 5,
    price: ["price", "100", "USD"],
  })
  // At 100,000 USD/BTC the $100 listing is 100,000 sats; 95,000 is within 10%.
  const placed = fiatOrder("order-1", "camera", 100, 95_000)
  const parsed = orderSchema.parse(placed)
  const products = [await product(event)]
  const stale = observedRate(6 * MINUTE_MS)

  await expect(
    acceptMerchantOrder({
      ...session,
      order: placed,
      products: [observed(event)],
      pricingRate: stale,
    })
  ).rejects.toThrow(
    "Refresh exchange rates before accepting this fiat-priced order."
  )
  expect(await testDb.merchantInventoryAcceptedOrders.count()).toBe(0)
  expect(
    suggestOrderInvoiceAmountSats(parsed, products, stale, POLICY)
  ).toEqual({
    status: "unverified",
  })

  // A current observation, or a configured rate however old, still binds.
  const fresh = observedRate(MINUTE_MS)
  expect(
    suggestOrderInvoiceAmountSats(parsed, products, fresh, POLICY)
  ).toEqual({
    status: "bound",
    amountSats: 95_000,
  })
  expect(
    suggestOrderInvoiceAmountSats(
      parsed,
      products,
      {
        ...stale,
        source: "env",
      },
      POLICY
    )
  ).toEqual({ status: "bound", amountSats: 95_000 })

  // The seller's "Accept buyer's price" needs no rate; nor does the order
  // once accepted, whether replayed or invoiced.
  expect(
    suggestOrderInvoiceAmountSats(parsed, products, stale, POLICY, {
      buyerQuoteAccepted: true,
    })
  ).toEqual({ status: "bound", amountSats: 95_000 })
  const accepted = await acceptMerchantOrder({
    ...session,
    order: placed,
    products: [observed(event)],
    pricingRate: stale,
    buyerQuoteAccepted: true,
  })
  expect(accepted.replayed).toBe(false)
  expect(
    (
      await acceptMerchantOrder({
        ...session,
        order: placed,
        products: [observed(event)],
        pricingRate: stale,
      })
    ).replayed
  ).toBe(true)
  expect(
    suggestOrderInvoiceAmountSats(parsed, products, stale, POLICY, {
      fiatQuoteAccepted: true,
    })
  ).toEqual({ status: "bound", amountSats: 95_000 })
})

it("known issues 26: an 11-sat fiat listing refuses a 9-sat quote and accepts 10 (was: accepted 9; the allowance rounded down)", async () => {
  const event = listing("sticker", {
    stock: 5,
    price: ["price", "11", "USD"],
  })
  // At 100,000,000 USD/BTC the $11 listing is 11 sats.
  const rate = 100_000_000
  const products = [await product(event)]

  const nine = fiatOrder("order-9", "sticker", 11, 9)
  expect(
    suggestOrderInvoiceAmountSats(
      orderSchema.parse(nine),
      products,
      rate,
      POLICY
    )
  ).toEqual({
    status: "below_listing",
    reason: "Order line quotes less than the signed product price.",
  })
  await expect(
    acceptMerchantOrder({
      ...session,
      order: nine,
      products: [observed(event)],
      pricingRate: rate,
    })
  ).rejects.toThrow("Order line quotes less than the signed product price.")
  expect(await testDb.merchantInventoryAcceptedOrders.count()).toBe(0)

  const ten = fiatOrder("order-10", "sticker", 11, 10)
  expect(
    suggestOrderInvoiceAmountSats(
      orderSchema.parse(ten),
      products,
      rate,
      POLICY
    )
  ).toEqual({ status: "bound", amountSats: 10 })
  expect(
    (
      await acceptMerchantOrder({
        ...session,
        order: ten,
        products: [observed(event)],
        pricingRate: rate,
      })
    ).replayed
  ).toBe(false)
})

describe("the invoice form of an order with a line whose listing is not loaded", () => {
  let restoreWindow: () => void
  let restoreAutomation: () => void
  beforeAll(() => {
    restoreWindow = installHookWindow()
    const automation = spyOn(
      paymentAutomation,
      "useMerchantPaymentAutomation"
    ).mockReturnValue({} as never)
    restoreAutomation = () => automation.mockRestore()
  })
  afterAll(() => {
    restoreAutomation()
    restoreWindow()
  })

  it("known issues 26: a later line whose listing currency changed blocks confirming payment (was: offered to accept the buyer's price, which confirming refused)", async () => {
    // Line 1's listing is not loaded; line 2 quotes a USD price for a listing
    // now priced in sats.
    const camera = await product(
      listing("camera", { stock: 5, price: ["price", "20", "SATS"] })
    )
    const placed: OrderSchema = order("order-2", [
      { name: "mug", quantity: 1 },
      { name: "camera", quantity: 1 },
    ])
    placed.items[1]!.sourcePrice = {
      amount: 10,
      currency: "USD",
      normalizedCurrency: "USD",
    }
    const parsed = orderSchema.parse(placed)
    const mismatch =
      "Order line currency does not match the signed product price."
    expect(
      suggestOrderInvoiceAmountSats(parsed, [camera], null, POLICY)
    ).toEqual({
      status: "below_listing",
      reason: mismatch,
    })

    const view = await renderHook(
      () =>
        useMerchantInvoiceForm(
          {
            btcUsdRate: null,
            merchantProfileQuery: { profileContext: undefined },
            orderProductsQuery: { data: { data: [{ product: camera }] } },
            weblnAvailable: false,
          } as unknown as Parameters<typeof useMerchantInvoiceForm>[0],
          {
            selectionId: "order-2",
            order: parsed,
            accepted: false,
            paymentAcceptsOrder: true,
          }
        ),
      undefined
    )
    expect(view.result.paymentPriceBlocker).toBe(
      `This order does not match the listing loaded here: ${mismatch} Refresh Orders if you changed the listing.`
    )
    expect(view.result.paymentPriceWarning).toBeNull()
    expect(view.result.invoiceAmount).toBe("")
    await view.unmount()
  })
})
