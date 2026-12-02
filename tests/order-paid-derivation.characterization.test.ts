/**
 * Characterisation tests: what makes an order count as "paid" on each side.
 *
 * Buyer side: `buildOrderViewModel` / `isBuyerOrderPaid`
 * (`templates/shop/src/lib/order-view.ts`).
 * Merchant side: `getMerchantConversationState` / `getMerchantConversationQueue`
 * (`templates/sell/src/lib/order-phase.ts`).
 *
 * These pin what the code does today, ahead of the restructure (map step 0d).
 * They describe current behaviour; they do not judge it. Tests whose name
 * starts with "PINNED" record behaviour that looks surprising or risky.
 */
import { describe, expect, it } from "bun:test"
import {
  parseOrderMessageRumorEvent,
  type MerchantConversationSummary,
  type OrderLifecycle,
  type ParsedOrderMessage,
  buildOrderViewModel,
  getOrderFilterPhase,
  isBuyerOrderPaid,
  canMerchantIssueOrderInvoice,
  getMerchantConversationQueue,
  getMerchantConversationState,
  getMerchantOrderPhase,
} from "../packages/core/src/internal"
import { getMerchantSentInvoicePayableUntil } from "../packages/core/src/protocol/orders/merchant-order-phase"
import { invoiceFixture, realPreimages } from "./support/order-payment-fixture"
import { makeSignedBolt11Fixture } from "./support/signed-bolt11-fixture"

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
const invoice = () =>
  message(merchant, buyer, "payment_request", { invoice: "lnbc1invoice" })
const shipping = () =>
  message(merchant, buyer, "shipping_update", { carrier: "UPS" })
// A secret that hashes to the invoice: the merchant side checks it (triage 9).
const walletInvoice = invoiceFixture(31)
const walletProof = () =>
  message(buyer, merchant, "payment_proof", {
    invoice: walletInvoice,
    preimage: realPreimages.get(walletInvoice),
  })
const externalReport = () =>
  message(buyer, merchant, "payment_proof", {
    invoice: "lnbc1invoice",
    action: "external_invoice",
    source: "external",
  })

function lifecycle(overrides: Partial<OrderLifecycle> = {}): OrderLifecycle {
  return {
    orderId: "order-1",
    buyerPubkey: buyer,
    merchantPubkey: merchant,
    checkoutMode: "private_checkout",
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

describe("buyer side: when the Orders page shows an order as paid", () => {
  const view = (
    row: OrderLifecycle | null,
    messages: ParsedOrderMessage[] = []
  ) =>
    buildOrderViewModel({
      orderId: "order-1",
      merchantPubkey: merchant,
      lifecycle: row,
      messages,
      nowSeconds: 1_700_000_500,
    })
  const paid = (
    row: OrderLifecycle | null,
    messages: ParsedOrderMessage[] = []
  ) => isBuyerOrderPaid(view(row, messages))

  it("not paid: a delivered order with nothing else, or a failed or ambiguous local payment", () => {
    expect(paid(lifecycle(), [orderMessage()])).toBe(false)
    expect(paid(lifecycle({ paymentStatus: "failed" }))).toBe(false)
    expect(paid(lifecycle({ paymentStatus: "ambiguous" }))).toBe(false)
    expect(paid(lifecycle({ paymentStatus: "manual_required" }))).toBe(false)
  })

  it("paid: the local lifecycle says paid (wallet proof, or the buyer's own 'I paid' attestation: the view cannot tell them apart)", () => {
    expect(
      paid(lifecycle({ paymentStatus: "paid", preimage: "c".repeat(64) }))
    ).toBe(true)
    expect(paid(lifecycle({ paymentStatus: "paid" }))).toBe(true)
  })

  it("paid: the merchant confirmed it, even when the local record says the payment failed", () => {
    const vm = view(lifecycle({ paymentStatus: "failed" }), [
      orderMessage(),
      status("paid"),
    ])
    expect(vm.paymentStatus).toBe("paid")
    expect(isBuyerOrderPaid(vm)).toBe(true)
  })

  it("triage 7: a merchant shipping update, or a 'shipped'/'delivered'/'complete' status, with no payment anywhere is not paid (was PINNED: shown as paid)", () => {
    expect(paid(lifecycle(), [orderMessage(), shipping()])).toBe(false)
    for (const value of ["shipped", "delivered", "complete"]) {
      expect(paid(lifecycle(), [orderMessage(), status(value)])).toBe(false)
    }
  })

  it("money-path 36 (owner D2): with no local record, the buyer's own proof message in relay history is a proof sent, not paid (was PINNED: enough to show paid)", () => {
    const vm = view(null, [orderMessage(), walletProof()])
    expect(vm.paymentStatus).toBe("not_started")
    expect(vm.proofDeliveryStatus).toBe("sent")
    expect(isBuyerOrderPaid(vm)).toBe(false)
    // With a local record, the record wins over the message.
    expect(paid(lifecycle(), [orderMessage(), walletProof()])).toBe(false)
  })

  it("the buyer's external 'I paid' report message alone does not show paid without a local record", () => {
    expect(paid(null, [orderMessage(), externalReport()])).toBe(false)
  })

  it("merchant 'accepted' or an invoice does not make it paid; the list bucket moves to in_progress on acceptance", () => {
    const vm = view(lifecycle(), [
      orderMessage(),
      status("accepted"),
      invoice(),
    ])
    expect(isBuyerOrderPaid(vm)).toBe(false)
    expect(getOrderFilterPhase(vm)).toBe("in_progress")
  })

  it("a merchant cancellation after payment keeps the order paid but files it under cancelled", () => {
    const vm = view(lifecycle({ paymentStatus: "paid" }), [
      orderMessage(),
      status("cancelled"),
    ])
    expect(isBuyerOrderPaid(vm)).toBe(true)
    expect(vm.phase).toBe("cancelled")
    expect(getOrderFilterPhase(vm)).toBe("cancelled")
  })
})

describe("merchant side: when the dashboard treats an order as paid", () => {
  const conversation = (messages: ParsedOrderMessage[]) =>
    ({
      orderId: "order-1",
      buyerPubkey: buyer,
      merchantPubkey: merchant,
      messages,
      status: null,
    }) as unknown as MerchantConversationSummary
  const state = (messages: ParsedOrderMessage[]) =>
    getMerchantConversationState(conversation(messages))
  const queue = (messages: ParsedOrderMessage[]) =>
    getMerchantConversationQueue(conversation(messages))

  it("a new order is unpaid and waits for review", () => {
    const s = state([orderMessage()])
    expect(s).toEqual({
      status: null,
      cancellation: undefined,
      paid: false,
      paymentObserved: false,
      paymentReported: false,
      accepted: false,
      invoiceSent: false,
      shippingUpdated: false,
    })
    expect(queue([orderMessage()])).toBe("unpaid_review")
    expect(getMerchantOrderPhase(s)).toBe("pending")
  })

  it("the buyer's proof or external report is 'payment observed', not paid: the order goes to verify_payment", () => {
    const proof = state([orderMessage(), walletProof()])
    expect(proof.paid).toBe(false)
    expect(proof.paymentObserved).toBe(true)
    expect(proof.paymentReported).toBe(false)
    expect(queue([orderMessage(), walletProof()])).toBe("verify_payment")

    const report = state([orderMessage(), externalReport()])
    expect(report.paid).toBe(false)
    expect(report.paymentObserved).toBe(true)
    expect(report.paymentReported).toBe(true)
    expect(queue([orderMessage(), externalReport()])).toBe("verify_payment")
  })

  it("only the merchant's own 'paid' status moves the order to paid_fulfill", () => {
    const messages = [orderMessage(), walletProof(), status("paid")]
    expect(state(messages).paid).toBe(true)
    expect(queue(messages)).toBe("paid_fulfill")
  })

  it("PINNED: the merchant's 'paid' status alone, with no buyer evidence of any kind, is paid", () => {
    const messages = [orderMessage(), status("paid")]
    expect(state(messages)).toMatchObject({
      paid: true,
      paymentObserved: false,
    })
    expect(queue(messages)).toBe("paid_fulfill")
  })

  it("'paid' is remembered from any earlier status; a later 'accepted' leaves the order in paid_fulfill, and its status paid (money-path 36; was 'accepted')", () => {
    const messages = [orderMessage(), status("paid"), status("accepted")]
    const s = state(messages)
    expect(s.status).toBe("paid")
    expect(s.paid).toBe(true)
    expect(queue(messages)).toBe("paid_fulfill")
  })

  it("an invoice may be issued only for an accepted, unpaid order with no payment observed and a known buyer inbox", () => {
    const can = (messages: ParsedOrderMessage[], buyerInboxKnown = true) =>
      canMerchantIssueOrderInvoice({
        buyerInboxKnown,
        queue: queue(messages),
        state: state(messages),
        sentInvoicePayableUntil: null,
        nowMs: 0,
      })
    expect(can([orderMessage()])).toBe(false)
    expect(can([orderMessage(), status("accepted")])).toBe(true)
    expect(can([orderMessage(), status("accepted")], false)).toBe(false)
    expect(can([orderMessage(), status("accepted"), walletProof()])).toBe(false)
    expect(can([orderMessage(), status("accepted"), status("paid")])).toBe(
      false
    )
  })

  // Was PINNED: "an invoice already sent does not stop a second one from
  // being offered here". Owner decision D1 (2026-12-02).
  it("an invoice the history says was sent stops a new one until it expires", () => {
    const signed = makeSignedBolt11Fixture({
      hrp: "lnbc1000n",
      createdAt: 1_800_000_000,
    })
    const messages = [
      orderMessage(),
      status("accepted"),
      message(merchant, buyer, "payment_request", { invoice: signed }),
    ]
    const until = getMerchantSentInvoicePayableUntil(conversation(messages))
    // BOLT11's default expiry: an hour after the invoice was made.
    expect(until).toBe((1_800_000_000 + 3_600) * 1_000)
    const can = (nowMs: number) =>
      canMerchantIssueOrderInvoice({
        buyerInboxKnown: true,
        queue: queue(messages),
        state: state(messages),
        sentInvoicePayableUntil: until,
        nowMs,
      })
    expect(state(messages).invoiceSent).toBe(true)
    expect(can(until! - 1)).toBe(false)
    expect(can(until!)).toBe(true)

    // An invoice whose expiry can't be read (a mock invoice) counts for
    // BOLT11's default hour after it was sent.
    const mock = invoice()
    expect(
      getMerchantSentInvoicePayableUntil(
        conversation([orderMessage(), status("accepted"), mock])
      )
    ).toBe(mock.createdAt + 3_600_000)
    // An invoice in a message the merchant did not send does not count.
    expect(
      getMerchantSentInvoicePayableUntil(
        conversation([
          orderMessage(),
          message(buyer, merchant, "payment_request", { invoice: signed }),
        ])
      )
    ).toBeNull()
  })

  it("a shipping update moves the order to shipped; cancelled, complete and refund_requested are closed", () => {
    expect(queue([orderMessage(), status("paid"), shipping()])).toBe("shipped")
    expect(queue([orderMessage(), status("shipped")])).toBe("shipped")
    expect(queue([orderMessage(), status("paid"), status("cancelled")])).toBe(
      "closed"
    )
    expect(queue([orderMessage(), status("complete")])).toBe("closed")
    expect(queue([orderMessage(), status("refund_requested")])).toBe("closed")
  })
})

describe("an invoiced order is in progress in both apps (owner ruling of 2026-11-22)", () => {
  const buyerPhase = (
    row: OrderLifecycle | null,
    messages: ParsedOrderMessage[]
  ) =>
    getOrderFilterPhase(
      buildOrderViewModel({
        orderId: "order-1",
        merchantPubkey: merchant,
        lifecycle: row,
        messages,
        nowSeconds: 1_700_000_500,
      })
    )
  const merchantPhase = (messages: ParsedOrderMessage[]) =>
    getMerchantOrderPhase(
      getMerchantConversationState({
        orderId: "order-1",
        buyerPubkey: buyer,
        merchantPubkey: merchant,
        messages,
        status: null,
      } as unknown as MerchantConversationSummary)
    )

  it("before any invoice, payment or acceptance both apps say pending", () => {
    const messages = [orderMessage()]
    expect(buyerPhase(lifecycle({ checkoutMode: "pay_later" }), messages)).toBe(
      "pending"
    )
    expect(merchantPhase(messages)).toBe("pending")
  })

  it("an 'invoiced' status is in progress for the buyer too (the buyer said pending)", () => {
    const messages = [orderMessage(), status("invoiced")]
    expect(buyerPhase(lifecycle(), messages)).toBe("in_progress")
    expect(merchantPhase(messages)).toBe("in_progress")
  })

  it("a merchant invoice with no acceptance is in progress for the buyer too, with or without a local record (the buyer said pending)", () => {
    const messages = [orderMessage(), invoice()]
    expect(buyerPhase(lifecycle({ checkoutMode: "pay_later" }), messages)).toBe(
      "in_progress"
    )
    expect(
      buyerPhase(
        lifecycle({
          checkoutMode: "pay_later",
          invoiceStatus: "manual_required",
          paymentStatus: "failed",
          invoice: "lnbc1invoice",
        }),
        messages
      )
    ).toBe("in_progress")
    expect(buyerPhase(null, messages)).toBe("in_progress")
    expect(merchantPhase(messages)).toBe("in_progress")
  })

  it("an invoice the buyer fetched itself in a pay-now checkout is not a merchant invoice: still pending", () => {
    expect(
      buyerPhase(
        lifecycle({ invoiceStatus: "received", invoice: "lnbc1invoice" }),
        [orderMessage()]
      )
    ).toBe("pending")
  })

  it("a refund request is in progress in both apps (owner ruling of 2026-11-23; the buyer said pending)", () => {
    const messages = [orderMessage(), status("refund_requested")]
    expect(buyerPhase(lifecycle({ checkoutMode: "pay_later" }), messages)).toBe(
      "in_progress"
    )
    expect(buyerPhase(null, messages)).toBe("in_progress")
    expect(merchantPhase(messages)).toBe("in_progress")
  })
})
