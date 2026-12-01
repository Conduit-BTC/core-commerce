/**
 * Known issues batch 20 (item 2): the seller's saved-invoice status query
 * was keyed on a token per conversation object. The inbox hands over new
 * objects on every refresh, so each refresh read the saved invoice status
 * again (and showed "Checking for a saved invoice…" meanwhile). The key is
 * now what the read depends on: the order and its invoice messages' ids.
 *
 * `useMerchantOrder` rendered with react-dom (`support/render-hook.ts`); the
 * saved acceptance, stock journal, payment automation and invoice module are
 * stand-ins, so nothing reaches storage or a relay.
 */
import { afterAll, beforeAll, expect, it, spyOn } from "bun:test"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createElement } from "react"
import * as acceptance from "../src/engine/merchant/merchant-order-acceptance"
import * as merchantInvoice from "../src/engine/merchant/merchant-invoice"
import { parseOrderMessageRumorEvent } from "../src/internal"
import * as localStock from "../src/platform-web/storage-dexie/local-product-stock"
import { merchantOrderAcceptanceBindings } from "../src/protocol/orders/merchant-order-acceptance-bindings"
import { buildMerchantConversationSummaries } from "../src/protocol/orders/order-conversation-projections"
import type { MerchantInvoiceStatus } from "../src/protocol/orders/merchant-invoice-rules"
import type { MerchantConversationSummary } from "../src/protocol/orders/order-conversation-summary"
import { useMerchantOrder } from "../src/react/useMerchantOrder"
import * as paymentAutomation from "../src/react/useMerchantPaymentAutomation"
import { installHookWindow, renderHook } from "./support/render-hook"

const BUYER = "a".repeat(64)
const MERCHANT = "b".repeat(64)

/** One message of the order "saved-order", as the seller's inbox parses it. */
function message(
  sequence: number,
  pubkey: string,
  content: object,
  tags: string[][]
) {
  return parseOrderMessageRumorEvent({
    id: sequence.toString(16).padStart(64, "0"),
    pubkey,
    created_at: 1_700_000_000 + sequence,
    content: JSON.stringify(content),
    tags: [
      ["p", pubkey === BUYER ? MERCHANT : BUYER],
      ...tags,
      ["order", "saved-order"],
    ],
  } as never)
}

const ORDER = message(
  1,
  BUYER,
  {
    id: "saved-order",
    merchantPubkey: MERCHANT,
    buyerPubkey: BUYER,
    items: [
      {
        productId: `30402:${MERCHANT}:mug`,
        quantity: 1,
        priceAtPurchase: 100,
        currency: "SATS",
        format: "digital",
      },
    ],
    subtotal: 100,
    currency: "SATS",
    createdAt: 1,
  },
  [["type", "order"]]
)
const ACCEPTED = message(2, MERCHANT, { status: "accepted" }, [
  ["type", "status_update"],
  ["status", "accepted"],
])
const INVOICE = message(
  3,
  MERCHANT,
  { invoice: "lnbc1saved", amount: 100, currency: "SATS" },
  [
    ["type", "payment_request"],
    ["amount", "100"],
    ["currency", "SATS"],
    ["payment_method", "lightning"],
  ]
)

/** The conversation as one inbox read hands it over: a new object each time. */
function conversation(
  messages: Parameters<typeof buildMerchantConversationSummaries>[0]
): MerchantConversationSummary {
  return buildMerchantConversationSummaries(messages, MERCHANT)[0]!
}

let statusReads = 0
/** What the saved invoice module reports, read by read. */
let savedStatus: () => MerchantInvoiceStatus = () => ({ state: "none" })
const stubs: Array<{ mockRestore(): void }> = []
let restoreWindow: () => void
beforeAll(() => {
  restoreWindow = installHookWindow()
  if (ORDER.type !== "order") throw new Error("not an order")
  stubs.push(
    spyOn(paymentAutomation, "useMerchantPaymentAutomation").mockReturnValue(
      {} as never
    ),
    spyOn(localStock, "getLocalProductStockRecoveryForOrder").mockResolvedValue(
      []
    ),
    spyOn(acceptance, "readMerchantAcceptedOrder").mockResolvedValue({
      orderId: "saved-order",
      merchantPubkey: MERCHANT,
      ...merchantOrderAcceptanceBindings(ORDER.payload),
      acceptedAt: 1,
      items: [],
    } as never),
    spyOn(acceptance, "hasUnpublishedAcceptedInventory").mockResolvedValue(
      false
    ),
    spyOn(
      merchantInvoice,
      "createDefaultMerchantInvoiceModule"
    ).mockReturnValue({
      getStatus: async () => {
        statusReads += 1
        return savedStatus()
      },
    } as never)
  )
})
afterAll(() => {
  for (const stub of stubs) stub.mockRestore()
  restoreWindow()
})

/** The seller's selected order as the Orders screen renders it, with its saved invoice status. */
async function renderSelectedOrder(selected: MerchantConversationSummary) {
  statusReads = 0
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const orders = {
    pubkey: MERCHANT,
    authenticatedPubkey: MERCHANT,
    authGeneration: 1,
    signerConnected: true,
    captureFreshOrderAuthority: () => ({
      accountPubkey: MERCHANT,
      authGeneration: 1,
    }),
    isCurrentOrderAction: () => true,
    isCurrentOrderAccount: () => true,
    queryClient: client,
    btcUsdRate: null,
    merchantProfileQuery: { profileContext: undefined },
    weblnAvailable: false,
    orderProductsQuery: { data: { data: [] } },
    invalidateProductQueries: async () => {},
  } as unknown as Parameters<typeof useMerchantOrder>[0]
  const view = await renderHook(
    (current: MerchantConversationSummary) =>
      useMerchantOrder(orders, current).pendingInvoiceQuery.data?.state,
    selected,
    (probe) => createElement(QueryClientProvider, { client }, probe)
  )
  return {
    view,
    /** Lets timers, promise chains and the renders they cause finish. */
    async wait(ms = 0) {
      for (let turn = 0; turn < 5; turn += 1)
        await view.run(() => new Promise((resolve) => setTimeout(resolve, ms)))
    },
    async unmount() {
      await view.unmount()
      client.clear()
    },
  }
}

it("known issues 20: an inbox refresh with no new invoice message does not read the saved invoice again; a new invoice message does (was: every refresh read it)", async () => {
  savedStatus = () => ({ state: "none" })
  const { view, wait, unmount } = await renderSelectedOrder(
    conversation([ORDER, ACCEPTED])
  )
  try {
    await wait()
    expect(view.result).toBe("none")
    expect(statusReads).toBe(1)

    // The next inbox read: the same messages in new objects.
    await view.rerender(conversation([ORDER, ACCEPTED]))
    await wait()
    expect(statusReads).toBe(1)
    expect(view.result).toBe("none")

    // The seller's invoice arrives.
    await view.rerender(conversation([ORDER, ACCEPTED, INVOICE]))
    await wait()
    expect(statusReads).toBe(2)

    await view.rerender(conversation([ORDER, ACCEPTED, INVOICE]))
    await wait()
    expect(statusReads).toBe(2)
  } finally {
    await unmount()
  }
})

it("known issues 20: a saved invoice stops being offered when it expires, with no inbox change: its status is read again at that moment, once (was: only at the next inbox refresh)", async () => {
  // The invoice module's rule: from its expiry second on, the status is "none".
  const expiresAt = Math.floor(Date.now() / 1_000) + 1
  savedStatus = () =>
    Math.floor(Date.now() / 1_000) >= expiresAt
      ? { state: "none" }
      : { state: "sent", expiresAt }
  const { view, wait, unmount } = await renderSelectedOrder(
    conversation([ORDER, ACCEPTED, INVOICE])
  )
  try {
    await wait()
    expect(view.result).toBe("sent")
    expect(statusReads).toBe(1)

    for (let turn = 0; turn < 30 && view.result === "sent"; turn += 1)
      await wait(20)
    expect(view.result).toBe("none")
    expect(statusReads).toBe(2)

    // No timer is left: nothing is read again.
    await wait(40)
    expect(statusReads).toBe(2)
  } finally {
    await unmount()
  }
})
