/**
 * Issue #80 and the shipping-cost money path: store settings that the price,
 * stock and shipping checks now read, and the shipping each check counts.
 *
 * - `checkout.underpaymentTolerancePercent` (seller app; default 10): how far
 *   a fiat line's sats quote may trail the seller's current conversion, in
 *   acceptance (manual and the automatic paid check) and the invoice
 *   suggestion. Was a fixed 10%.
 * - `pricing.rateMaxAgeMs` (default 5 minutes): when checkout's quote, the
 *   seller's rate and displayed prices turn stale, and how often the rate is
 *   fetched again. Was a fixed 5 minutes, refreshed every 4.
 * - `inventory.lowStockBuffer` (shop; default 0) and
 *   `inventory.lowStockWarning` (seller app; default 5).
 * - Shipping: the seller's checks count shipping at the seller's signed
 *   policy price; an order whose shipped lines carry no policy quote is not
 *   priced by the seller, and its invoice amount is left to the seller (the
 *   automatic paid check is in merchant-order-fulfilment.scenario.test.ts).
 *
 * Each case changes core's configuration as an app's settings would and
 * restores it after.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  spyOn,
} from "bun:test"
import {
  config,
  configure,
  type ConduitConfig,
} from "../packages/core/src/config"
import {
  DEFAULT_CHECKOUT_SHIPPING,
  acceptMerchantOrder,
  admitPublicEvent,
  authorizeCurrentCheckoutItems,
  buildCheckoutPricingIntent,
  deriveCheckoutEligibility,
  getCheckoutZapVisibility,
  orderSchema,
  parseProductEvent,
  suggestOrderInvoiceAmountSats,
  type BtcUsdRateQuote,
  type CartItem,
  type OrderSchema,
  type ProductSchema,
  type SignedPublicNostrEvent,
} from "../packages/core/src/internal"
import { __resetProtectedReadSigner } from "../packages/core/src/engine/account/protected-read-authorization"
import {
  getBtcUsdRateRefreshIntervalMs,
  getBtcUsdRateStaleMs,
} from "../packages/core/src/platform-web/rates/btc-usd-rate"
import {
  getInvoiceCheckoutUnavailableReasons,
  isLowStockOrderFirst,
  LOW_STOCK_ORDER_FIRST_REASON,
} from "../packages/core/src/protocol/checkout/checkout-validation"
import {
  getOrderItemPriceBindingError,
  getOrderPolicyShipping,
  getOrderSubtotalBindingError,
  SHIPPING_NOT_POLICY_PRICED,
} from "../packages/core/src/protocol/orders/order-price-binding"
import { getPricingRateRefreshIntervalMs } from "../packages/core/src/protocol/pricing"
import { useCheckoutPricingPreview } from "../packages/core/src/react/useCheckoutPricingPreview"
import { useMerchantInvoiceForm } from "../packages/core/src/react/useMerchantInvoiceForm"
import * as paymentAutomation from "../packages/core/src/react/useMerchantPaymentAutomation"
import * as btcUsdRate from "../packages/core/src/react/useBtcUsdRate"
import * as pricePreference from "../packages/core/src/react/useShopperPricePreference"
import { useShopperPricing } from "../packages/core/src/react/useShopperPricing"
import {
  installHookWindow,
  renderHook,
} from "../packages/core/tests/support/render-hook"
import { getProductStockDisplay } from "../templates/sell/src/lib/productStock"
import {
  buyer,
  installMerchantInventoryTestDb,
  listing,
  merchant,
  observed,
  order,
  signInMerchant,
} from "./support/merchant-inventory-fixture"
import {
  US,
  policyListing,
  policyMerchant,
  preparedPolicyCart,
} from "./support/shipping-policy-cart-fixture"
import { cartItem, signedListing } from "./support/signed-listing-fixture"

const testDb = installMerchantInventoryTestDb()

const original = { ...config }
afterEach(() => configure(original))

/** Core configured as an app with these store settings would be. */
function withSettings(settings: {
  checkout?: Partial<ConduitConfig["checkout"]>
  pricing?: Partial<ConduitConfig["pricing"]>
  inventory?: Partial<ConduitConfig["inventory"]>
}): void {
  configure({
    ...original,
    checkout: { ...original.checkout, ...settings.checkout },
    pricing: { ...original.pricing, ...settings.pricing },
    inventory: { ...original.inventory, ...settings.inventory },
  })
}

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
beforeEach(() => {
  __resetProtectedReadSigner()
  signInMerchant()
})

const session = {
  merchantPubkey: merchant,
  authenticatedPubkey: merchant as string | null,
  shouldContinue: () => true,
}
const DEFAULT_POLICY = {
  underpaymentTolerancePercent: 10,
  rateMaxAgeMs: 300_000,
}
const MINUTE_MS = 60_000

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

/** The seller's invoice form for `order`, its listings loaded. */
async function invoiceForm(
  placed: OrderSchema,
  products: ProductSchema[],
  btcUsdRate: BtcUsdRateQuote | number | null
) {
  const view = await renderHook(
    () =>
      useMerchantInvoiceForm(
        {
          btcUsdRate,
          merchantProfileQuery: { profileContext: undefined },
          orderProductsQuery: {
            data: { data: products.map((product) => ({ product })) },
          },
          weblnAvailable: false,
        } as unknown as Parameters<typeof useMerchantInvoiceForm>[0],
        {
          selectionId: placed.id,
          order: placed,
          accepted: false,
          paymentAcceptsOrder: true,
        }
      ),
    undefined
  )
  const result = view.result
  await view.unmount()
  return result
}

describe("checkout.underpaymentTolerancePercent", () => {
  // At 100,000,000 USD/BTC an $11 listing is 11 sats.
  const rate = 100_000_000
  const BELOW = "Order line quotes less than the signed product price."

  it("in the price check: 0 refuses a 1-sat shortfall; 10 accepts 10 of 11 sats and refuses 9, as before", async () => {
    const sticker = await product(
      listing("sticker", { stock: 5, price: ["price", "11", "USD"] })
    )
    const line = (sats: number) =>
      orderSchema.parse(fiatOrder("order-line", "sticker", 11, sats)).items[0]!
    const check = (sats: number, underpaymentTolerancePercent: number) =>
      getOrderItemPriceBindingError(line(sats), sticker, rate, {
        ...DEFAULT_POLICY,
        underpaymentTolerancePercent,
      })
    expect(check(11, 0)).toBeNull()
    expect(check(10, 0)).toBe(BELOW)
    expect(check(10, 10)).toBeNull()
    expect(check(9, 10)).toBe(BELOW)
    // Devin's review of #92: the boundary is exact, with no floating-point
    // extra sat (17,000 sats at 6.1% is 15,963, not 15,964).
    const big = await product(
      listing("lamp", { stock: 5, price: ["price", "17000", "USD"] })
    )
    const bigLine = (sats: number) =>
      orderSchema.parse(fiatOrder("order-lamp", "lamp", 17000, sats)).items[0]!
    const policy61 = { ...DEFAULT_POLICY, underpaymentTolerancePercent: 6.1 }
    expect(
      getOrderItemPriceBindingError(bigLine(15_963), big, rate, policy61)
    ).toBeNull()
    expect(
      getOrderItemPriceBindingError(bigLine(15_962), big, rate, policy61)
    ).toBe(BELOW)
    // A sats-priced line needs its exact price whatever the setting.
    const sats = await product(
      listing("badge", { stock: 5, price: ["price", "11", "SATS"] })
    )
    const satsLine = orderSchema.parse(
      order("order-sats", [{ name: "badge", quantity: 1 }], { subtotal: 10 })
    ).items[0]!
    satsLine.priceAtPurchase = 10
    expect(
      getOrderItemPriceBindingError(satsLine, sats, rate, DEFAULT_POLICY)
    ).toBe(BELOW)
  })

  it("the seller app's setting reaches acceptance and the invoice suggestion: at 0 a 1-sat shortfall is refused (was: accepted within a fixed 10%)", async () => {
    const event = listing("sticker", {
      stock: 5,
      price: ["price", "11", "USD"],
    })
    const products = [await product(event)]
    withSettings({ checkout: { underpaymentTolerancePercent: 0 } })

    const short = fiatOrder("order-short", "sticker", 11, 10)
    await expect(
      acceptMerchantOrder({
        ...session,
        order: short,
        products: [observed(event)],
        pricingRate: rate,
      })
    ).rejects.toThrow(BELOW)
    expect(await testDb.merchantInventoryAcceptedOrders.count()).toBe(0)
    const form = await invoiceForm(orderSchema.parse(short), products, rate)
    expect(form.invoiceAmount).toBe("")
    expect(form.invoicePriceWarning).toBe(
      `The buyer's quote does not match your listing: ${BELOW} The amount was not filled in.`
    )

    // The default (10) accepts it, as before.
    configure(original)
    expect(
      (
        await acceptMerchantOrder({
          ...session,
          order: short,
          products: [observed(event)],
          pricingRate: rate,
        })
      ).replayed
    ).toBe(false)
  })
})

describe("pricing.rateMaxAgeMs", () => {
  /** A BTC/USD quote the rate feed reported `ageMs` ago. */
  const observedRate = (ageMs: number): BtcUsdRateQuote => ({
    rate: 100_000,
    fetchedAt: Date.now() - ageMs,
    source: "mempool",
  })
  const ebook: CartItem[] = [
    {
      productId: `30402:${merchant}:ebook`,
      merchantPubkey: merchant,
      title: "Ebook",
      price: 10,
      currency: "USD",
      quantity: 1,
      format: "digital",
    } as CartItem,
  ]

  it("a shorter age makes a 2-minute-old quote stale at checkout (was: fresh for 5 minutes whatever the app set)", async () => {
    const quote = observedRate(2 * MINUTE_MS)
    const preview = async () => {
      const view = await renderHook(
        (props: { items: CartItem[]; rate: BtcUsdRateQuote }) =>
          useCheckoutPricingPreview(props.items, props.rate),
        { items: ebook, rate: quote }
      )
      const result = view.result
      await view.unmount()
      return result
    }
    expect((await preview()).status).toBe("ok")
    withSettings({ pricing: { rateMaxAgeMs: MINUTE_MS } })
    expect(await preview()).toMatchObject({
      status: "error",
      code: "stale_quote",
    })
    // The pure price takes the age as an argument; its default is unchanged.
    expect(buildCheckoutPricingIntent(ebook, quote).status).toBe("ok")
    expect(
      buildCheckoutPricingIntent(ebook, quote, Date.now(), MINUTE_MS)
    ).toMatchObject({ code: "stale_quote" })
  })

  it("the seller's acceptance counts an older rate as none (was: 5 minutes)", async () => {
    const event = listing("camera", {
      stock: 5,
      price: ["price", "100", "USD"],
    })
    // At 100,000 USD/BTC the $100 listing is 100,000 sats.
    const placed = fiatOrder("order-rate", "camera", 100, 100_000)
    withSettings({ pricing: { rateMaxAgeMs: MINUTE_MS } })
    await expect(
      acceptMerchantOrder({
        ...session,
        order: placed,
        products: [observed(event)],
        pricingRate: observedRate(2 * MINUTE_MS),
      })
    ).rejects.toThrow(
      "Refresh exchange rates before accepting this fiat-priced order."
    )
    configure(original)
    expect(
      (
        await acceptMerchantOrder({
          ...session,
          order: placed,
          products: [observed(event)],
          pricingRate: observedRate(2 * MINUTE_MS),
        })
      ).replayed
    ).toBe(false)
  })

  it("prices shown with a rate older than the setting say the conversion is stale (was: 5 minutes)", async () => {
    const rate = spyOn(btcUsdRate, "useBtcUsdRate").mockReturnValue({
      data: observedRate(2 * MINUTE_MS),
    } as never)
    const preference = spyOn(
      pricePreference,
      "useShopperPricePreference"
    ).mockReturnValue({
      preference: { currency: "USD", bitcoinUnit: "sats" },
    } as never)
    try {
      const shown = async () => {
        const view = await renderHook(() => useShopperPricing(), undefined)
        const display = view.result.formatSatsAmount(21_000)
        await view.unmount()
        return display.state
      }
      expect(await shown()).toBe("ready")
      withSettings({ pricing: { rateMaxAgeMs: MINUTE_MS } })
      expect(await shown()).toBe("rate_stale")
    } finally {
      rate.mockRestore()
      preference.mockRestore()
    }
  })

  it("the rate is fetched again before it turns stale: at 80% of the age, at least every 15 s (was: every 4 minutes)", () => {
    expect(getBtcUsdRateStaleMs()).toBe(5 * MINUTE_MS)
    expect(getBtcUsdRateRefreshIntervalMs()).toBe(4 * MINUTE_MS)
    withSettings({ pricing: { rateMaxAgeMs: MINUTE_MS } })
    expect(getBtcUsdRateStaleMs()).toBe(MINUTE_MS)
    expect(getBtcUsdRateRefreshIntervalMs()).toBe(48_000)
    withSettings({ pricing: { rateMaxAgeMs: 30_000 } })
    expect(getBtcUsdRateRefreshIntervalMs()).toBe(24_000)
    expect(getPricingRateRefreshIntervalMs(10_000)).toBe(15_000)
    expect(getPricingRateRefreshIntervalMs(3_600_000)).toBe(2_880_000)
  })
})

describe("inventory.lowStockBuffer (shop)", () => {
  const line = (
    stock: number | undefined,
    quantity: number,
    productId = "a"
  ) => ({
    merchantPubkey: merchant,
    productId,
    quantity,
    stock,
  })

  it("triggers when stock after the purchase is below the buffer; untracked stock and a buffer of 0 never do", () => {
    expect(isLowStockOrderFirst([line(3, 2)], 2)).toBe(true)
    expect(isLowStockOrderFirst([line(3, 1)], 2)).toBe(false)
    expect(isLowStockOrderFirst([line(3, 1), line(3, 1)], 2)).toBe(true)
    expect(isLowStockOrderFirst([line(3, 1), line(3, 1, "b")], 2)).toBe(false)
    expect(isLowStockOrderFirst([line(undefined, 99)], 2)).toBe(false)
    expect(isLowStockOrderFirst([line(1, 1)], 0)).toBe(false)
    const ready = {
      merchantLud16: "shop@example.com",
      lnurlAllowsNostr: true,
    }
    expect(getInvoiceCheckoutUnavailableReasons(ready)).toEqual([])
    expect(
      getInvoiceCheckoutUnavailableReasons({
        ...ready,
        lowStockOrderFirst: true,
      })
    ).toEqual([LOW_STOCK_ORDER_FIRST_REASON])
  })

  it("the checkout screen offers no pay now for it, with the reason; a buffer the purchase does not reach changes nothing", () => {
    const eligibility = (lowStockBuffer?: number) =>
      deriveCheckoutEligibility({
        form: {
          shipping: DEFAULT_CHECKOUT_SHIPPING,
          note: "",
          isGuestCheckout: false,
          isShippingCheckout: false,
          isAllDigital: true,
          guestContactRequirements: { requirePhone: false },
        },
        checkoutItems: [{ ...line(3, 2), format: "digital" } as CartItem],
        shippingOptionsIsFetching: false,
        physicalItemsMissingShippingZone: false,
        shippingOptionsAvailable: true,
        paymentPathEnabled: true,
        selectedWallet: null,
        wallet: { connection: null, status: "idle" },
        walletPaymentConstraint: null,
        wallets: { loading: false },
        selectedPaymentTarget: { type: "manual" },
        selectedPaymentTargetIsStale: false,
        weblnAvailable: false,
        selectedZapMode: "private_checkout",
        zapVisibility: getCheckoutZapVisibility("private_checkout"),
        lnurlPayAvailable: true,
        lnurlAllowsNostr: true,
        lnurlPayMetadata: {
          minSendable: 1_000,
          maxSendable: 1_000_000,
        } as never,
        publicZapPolicy: { publicZapsAllowed: true } as never,
        pricingPreview: { status: "ok", totalMsats: 21_000 } as never,
        pricingPreviewIsStale: false,
        merchantLud16: "merchant@wallet.example",
        merchantTrust: { profileEvidenceState: "available" },
        checkoutShippingCost: { status: "not_required" } as never,
        payNowOffered: true,
        lowStockBuffer,
      })
    expect(eligibility().directCheckoutEligible).toBe(true)
    expect(eligibility(1).directCheckoutEligible).toBe(true)
    const low = eligibility(2)
    expect(low.directCheckoutEligible).toBe(false)
    expect(low.manualInvoiceAvailable).toBe(false)
    expect(low.fastUnavailableReasons).toEqual([LOW_STOCK_ORDER_FIRST_REASON])
  })

  it("at the last check before paying, a purchase that leaves fewer than the buffer stops paying at checkout with the reason; order first goes on (was: paid)", async () => {
    const five = await signedListing({
      dTag: "ebook-buffer",
      title: "Ebook",
      price: 100,
      format: "digital",
      stock: 5,
    })
    const three = await signedListing({
      dTag: "ebook-buffer",
      title: "Ebook",
      price: 100,
      format: "digital",
      stock: 3,
      revision: 1,
    })
    const items = [cartItem(five, 2)]
    const authorize = (mode: "direct_payment" | "order_first") =>
      authorizeCurrentCheckoutItems({
        mode,
        reviewedItems: items,
        rawItems: items,
        refreshedProducts: [three.product],
        readShippingOptions: async () => [],
      })
    expect((await authorize("direct_payment")).status).toBe("ok")

    withSettings({ inventory: { lowStockBuffer: 2 } })
    await expect(authorize("direct_payment")).rejects.toThrow(
      LOW_STOCK_ORDER_FIRST_REASON
    )
    expect(LOW_STOCK_ORDER_FIRST_REASON).toBe(
      "Few left: the seller confirms this order first."
    )
    expect((await authorize("order_first")).status).toBe("ok")

    // 3 - 2 is not below a buffer of 1.
    withSettings({ inventory: { lowStockBuffer: 1 } })
    expect((await authorize("direct_payment")).status).toBe("ok")

    // Without order first to send it, paying at checkout stays.
    withSettings({
      inventory: { lowStockBuffer: 2 },
      checkout: { flows: ["pay_now"] },
    })
    expect((await authorize("direct_payment")).status).toBe("ok")
  })
})

describe("inventory.lowStockWarning (seller app)", () => {
  it("the Products page warns at or below the setting; 0 never warns (was: a fixed 5)", () => {
    expect(getProductStockDisplay(5)).toEqual({
      label: "5 left",
      variant: "warning",
    })
    expect(getProductStockDisplay(6).variant).toBe("success")
    withSettings({ inventory: { lowStockWarning: 0 } })
    expect(getProductStockDisplay(1)).toEqual({
      label: "1 in stock",
      variant: "success",
    })
    expect(getProductStockDisplay(0).label).toBe("Sold out")
    withSettings({ inventory: { lowStockWarning: 10 } })
    expect(getProductStockDisplay(10).variant).toBe("warning")
  })
})

describe("shipping counted by the seller's checks", () => {
  it("a shipped line without a policy quote is not priced by the seller: the invoice amount is left to the seller (was: the buyer's 0 was filled in)", async () => {
    const event = listing("kettle", {
      stock: 5,
      type: ["type", "simple", "physical"],
    })
    const placed = order("order-unquoted", [{ name: "kettle", quantity: 1 }], {
      shippingCostSats: 0,
      shippingCostStatus: "included",
    })
    placed.items[0]!.format = "physical"
    const parsed = orderSchema.parse(placed)
    const products = [await product(event)]

    expect(getOrderPolicyShipping(parsed)).toEqual({
      status: "unpriced",
      reason: SHIPPING_NOT_POLICY_PRICED,
    })
    expect(
      suggestOrderInvoiceAmountSats(parsed, products, null, DEFAULT_POLICY)
    ).toEqual({
      status: "shipping_unpriced",
      reason: SHIPPING_NOT_POLICY_PRICED,
    })
    const form = await invoiceForm(parsed, products, null)
    expect(form.invoiceAmount).toBe("")
    expect(form.invoicePriceWarning).toBe(
      `${SHIPPING_NOT_POLICY_PRICED} The amount was not filled in: set it with the shipping you agreed with the buyer.`
    )
    expect(form.paymentPriceWarning).toBe(
      `${SHIPPING_NOT_POLICY_PRICED} Confirming accepts the order at the buyer's shipping.`
    )
    expect(form.paymentPriceBlocker).toBeNull()

    // A digital-only order is unchanged: bound, filled in.
    const digital = orderSchema.parse(
      order("order-digital", [{ name: "kettle-ebook", quantity: 1 }])
    )
    const ebook = await product(listing("kettle-ebook", { stock: 5 }))
    expect(getOrderPolicyShipping(digital)).toEqual({ status: "not_required" })
    expect(
      suggestOrderInvoiceAmountSats(digital, [ebook], null, DEFAULT_POLICY)
    ).toEqual({ status: "bound", amountSats: 10 })
  })

  it("a line quoted under the seller's signed policy counts the policy's price; free shipping counts 0", async () => {
    const kettle = await policyListing({
      dTag: "kettle",
      price: 100,
      format: "physical",
      weightGrams: 300,
    })
    const mug = await policyListing({
      dTag: "mug",
      price: 50,
      format: "physical",
      weightGrams: 200,
    })
    const items = await preparedPolicyCart(
      [
        { listing: kettle, quantity: 2 },
        { listing: mug, quantity: 1 },
      ],
      US
    )
    const pricing = buildCheckoutPricingIntent(items, null)
    if (pricing.status !== "ok") throw new Error(pricing.reason)
    const placed = orderSchema.parse({
      id: "order-quoted",
      merchantPubkey: policyMerchant,
      buyerPubkey: buyer,
      buyerIdentityKind: "signed_in",
      items: pricing.items,
      subtotal: pricing.totalSats,
      currency: "SATS",
      shippingCostSats: pricing.shippingCost.totalSats,
      shippingCostStatus: pricing.shippingCost.status,
      shippingAddress: {
        name: "Ada",
        street: "1 Main St",
        city: "New York",
        postalCode: "10001",
        country: "US",
      },
      createdAt: 1_800_000_000_000,
    })
    // 2 x 300 g + 200 g = 800 g: the 2 kg band, 50 sats.
    expect(getOrderPolicyShipping(placed)).toEqual({
      status: "policy",
      sats: 50,
    })
    expect(getOrderSubtotalBindingError(placed)).toBeNull()
    expect(
      suggestOrderInvoiceAmountSats(placed, [kettle, mug], null, DEFAULT_POLICY)
    ).toEqual({ status: "bound", amountSats: 300 })
    // A total short of the policy's shipping is refused.
    expect(getOrderSubtotalBindingError({ ...placed, subtotal: 299 })).toBe(
      "Order total is less than its items plus shipping."
    )
    // A quote that ships free is a policy price of 0.
    const free = placed.items[0]!.shippingPolicyQuote!
    expect(
      getOrderPolicyShipping({
        items: placed.items.map((item) => ({
          ...item,
          shippingPolicyQuote: { ...free, amountSats: 0 },
        })),
      })
    ).toEqual({ status: "policy", sats: 0 })
  })
})
