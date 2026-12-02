/**
 * Triage 7: an order is paid only on explicit evidence: the merchant's "paid"
 * status (by hand or from the merchant's wallet), or, on the buyer's side, the
 * buyer's own payment record. A shipping update, or a shipped, delivered or
 * complete status, from a client that skipped "paid", is not payment.
 *
 * The merchant app itself still requires "paid" before shipping, so its own
 * orders carry "paid" before "shipped" and stay paid; the last cases check that.
 */
import { describe, expect, it } from "bun:test"
import {
  buildOrderStatusTimeline,
  buildOrderViewModel,
  deriveMerchantOrderView,
  deriveOrderHeaderStatus,
  extractOrderSummary,
  getMerchantConversationQueue,
  getMerchantConversationState,
  getMerchantOrderActions,
  getMerchantOrderSummary,
  getOrderFilterPhase,
  isBuyerOrderPaid,
  isMerchantConversationActiveFulfillment,
  isMerchantOrderPaid,
  parseOrderMessageRumorEvent,
  type MerchantConversationSummary,
  type OrderLifecycle,
  type ParsedOrderMessage,
} from "../packages/core/src/internal"
import { invoiceFixture } from "./support/order-payment-fixture"

const buyer = "b".repeat(64)
const merchant = "a".repeat(64)

let sequence = 0
function message(
  from: string,
  to: string,
  type: string,
  content: Record<string, unknown>,
  tags: string[][] = []
): ParsedOrderMessage {
  sequence += 1
  return parseOrderMessageRumorEvent({
    id: sequence.toString(16).padStart(64, "0"),
    pubkey: from,
    created_at: 1_700_000_000 + sequence,
    content: JSON.stringify(content),
    tags: [["p", to], ["type", type], ["order", "order-1"], ...tags],
  } as never)
}
const orderMessage = () =>
  message(buyer, merchant, "order", {
    id: "order-1",
    merchantPubkey: merchant,
    buyerPubkey: buyer,
    items: [
      {
        productId: `30402:${merchant}:widget`,
        quantity: 1,
        priceAtPurchase: 100,
        currency: "SATS",
        format: "physical",
      },
    ],
    subtotal: 100,
    currency: "SATS",
    createdAt: 1,
  })
const status = (value: string) =>
  message(merchant, buyer, "status_update", { status: value }, [
    ["status", value],
  ])
const shipping = () =>
  message(merchant, buyer, "shipping_update", { carrier: "UPS" })
const merchantInvoice = (invoice: string) =>
  message(merchant, buyer, "payment_request", { invoice })

/** Each way a client that skipped "paid" can say the order went out. */
const skippedPaid = {
  "status shipped": () => [
    orderMessage(),
    status("accepted"),
    status("shipped"),
  ],
  "a shipping update": () => [orderMessage(), status("accepted"), shipping()],
  "status delivered": () => [orderMessage(), status("delivered")],
  "status complete": () => [orderMessage(), status("complete")],
}
/** The merchant app's own order of steps: paid, then shipped. */
const paidThenShipped = () => [
  orderMessage(),
  status("accepted"),
  status("paid"),
  shipping(),
  status("shipped"),
]

const conversation = (messages: ParsedOrderMessage[]) =>
  ({
    id: "conversation-1",
    orderId: "order-1",
    buyerPubkey: buyer,
    merchantPubkey: merchant,
    messages,
    status: null,
    latestAt: 0,
  }) as unknown as MerchantConversationSummary
const merchantView = (messages: ParsedOrderMessage[]) => {
  const selected = conversation(messages)
  return deriveMerchantOrderView({
    merchantPubkey: merchant,
    selected,
    orderSummary: getMerchantOrderSummary(selected),
    acceptedInventory: {},
    inventoryAcceptanceConflict: false,
    inventoryAcceptanceReady: true,
    paymentConfirmationTarget: null,
    nowMs: Date.now(),
  })
}

function lifecycle(overrides: Partial<OrderLifecycle> = {}): OrderLifecycle {
  return {
    orderId: "order-1",
    buyerPubkey: buyer,
    merchantPubkey: merchant,
    checkoutMode: "pay_later",
    items: [],
    itemSubtotalSats: 100,
    shippingCostSats: 0,
    totalSats: 100,
    totalMsats: 100_000,
    currency: "SATS",
    addressValidity: "not_required",
    shippingZoneEligibility: "not_required",
    orderDeliveryStatus: "sent",
    invoiceStatus: "not_requested",
    paymentStatus: "not_started",
    proofDeliveryStatus: "not_started",
    zapReceiptStatus: "not_applicable",
    phase: "in_progress",
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides,
  }
}
const buyerView = (
  row: OrderLifecycle | null,
  messages: ParsedOrderMessage[]
) =>
  buildOrderViewModel({
    orderId: "order-1",
    merchantPubkey: merchant,
    lifecycle: row,
    messages,
  })

describe("shipped without 'paid' is not paid", () => {
  for (const [name, messages] of Object.entries(skippedPaid)) {
    it(`${name}: neither side shows paid, and the merchant's fulfilment gate stays shut`, () => {
      const summary = extractOrderSummary(messages(), {
        buyerPubkey: buyer,
        merchantPubkey: merchant,
      })
      expect(summary.paymentConfirmed).toBe(false)

      const state = getMerchantConversationState(conversation(messages()))
      expect(state.paid).toBe(false)
      expect(isMerchantOrderPaid(state)).toBe(false)
      expect(merchantView(messages()).merchantPaid).toBe(false)
      expect(
        buildOrderStatusTimeline(state).find((row) => row.key === "payment")
          ?.status
      ).not.toBe("complete")

      for (const row of [lifecycle(), null]) {
        const vm = buyerView(row, messages())
        expect(vm.paymentStatus).not.toBe("paid")
        expect(isBuyerOrderPaid(vm)).toBe(false)
      }
    })
  }

  it("the merchant's queue, active count and status line still say shipped or closed", () => {
    const shipped = conversation(skippedPaid["status shipped"]())
    const updated = conversation(skippedPaid["a shipping update"]())
    expect(getMerchantConversationQueue(shipped)).toBe("shipped")
    expect(getMerchantConversationQueue(updated)).toBe("shipped")
    expect(isMerchantConversationActiveFulfillment(shipped)).toBe(true)
    expect(isMerchantConversationActiveFulfillment(updated)).toBe(true)
    expect(
      getMerchantConversationQueue(
        conversation(skippedPaid["status complete"]())
      )
    ).toBe("closed")
  })

  it("the merchant is offered no 'Mark delivered', only payment confirmation", () => {
    const actions = (messages: ParsedOrderMessage[]) =>
      merchantView(messages).orderActions.map((action) => action.action)
    expect(actions(skippedPaid["status shipped"]())).toEqual([
      "confirm_payment",
    ])
    // Accepted with no invoice, to a replyable buyer: confirming is offered
    // there since known issues batch 22 (was ["cancel"]).
    expect(actions(skippedPaid["a shipping update"]())).toEqual([
      "cancel",
      "confirm_payment",
    ])
    expect(
      getMerchantOrderActions({ status: "shipped", paymentObserved: true }).map(
        (action) => action.action
      )
    ).toEqual(["cancel", "confirm_payment"])
  })

  it("the buyer's header says shipped and the list files it in progress", () => {
    const vm = buyerView(lifecycle(), skippedPaid["status shipped"]())
    expect(deriveOrderHeaderStatus(vm)).toMatchObject({
      primaryLabel: "In progress",
      detailLabel: "Shipped",
    })
    expect(getOrderFilterPhase(vm)).toBe("in_progress")
  })

  it("a merchant invoice on the order can still be paid, and the header asks for it", () => {
    const messages = [
      orderMessage(),
      status("accepted"),
      merchantInvoice(invoiceFixture(71)),
      status("shipped"),
    ]
    const vm = buyerView(lifecycle(), messages)
    expect(isBuyerOrderPaid(vm)).toBe(false)
    expect(vm.merchantInvoiceAction?.status).toBe("payable")
    expect(deriveOrderHeaderStatus(vm)).toMatchObject({
      primaryLabel: "Action needed",
      detailLabel: "Pay with external wallet",
    })
  })
})

describe("the merchant app's own order of steps, paid then shipped, stays paid", () => {
  it("both sides show paid and the merchant is offered 'Mark delivered'", () => {
    const state = getMerchantConversationState(conversation(paidThenShipped()))
    expect(state.paid).toBe(true)
    expect(isMerchantOrderPaid(state)).toBe(true)
    const view = merchantView(paidThenShipped())
    expect(view.merchantPaid).toBe(true)
    expect(view.orderActions.map((action) => action.action)).toEqual([
      "complete",
    ])
    const vm = buyerView(lifecycle(), paidThenShipped())
    expect(vm.paymentStatus).toBe("paid")
    expect(isBuyerOrderPaid(vm)).toBe(true)
    expect(deriveOrderHeaderStatus(vm).detailLabel).toBe("Shipped")
  })

  it("a later 'complete' keeps it paid", () => {
    const messages = [...paidThenShipped(), status("complete")]
    expect(
      isMerchantOrderPaid(getMerchantConversationState(conversation(messages)))
    ).toBe(true)
    expect(isBuyerOrderPaid(buyerView(null, messages))).toBe(true)
  })
})
