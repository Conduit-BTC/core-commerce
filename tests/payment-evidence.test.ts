/**
 * Payment evidence: what an order's "paid" rests on, and where it is recorded.
 *
 * The owner's rulings (2026-11-22, 2026-11-23): an order counts as paid on a
 * payment secret that matches the invoice, the merchant's own wallet reporting
 * the invoice settled, or the merchant's confirmation by hand, and the order
 * records which.
 *
 * - The merchant's paid status message says which of its two kinds it is.
 * - The buyer's record says `payment_secret` when its own payment was recorded
 *   with a value that hashes to the invoice's payment hash.
 * - Both order views expose the kind; neither changes when an order is paid.
 *
 * Storage is the real Dexie schema over in-memory IndexedDB. Publishing goes
 * through the existing seams with a fake transport; no relay, wallet or browser.
 */
import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test"
import { indexedDB, IDBKeyRange } from "fake-indexeddb"
import { createHash } from "node:crypto"
import {
  LEGACY_ORDER_PAYMENT_RECOVERY_GRACE_MS,
  buildOrderViewModel,
  deriveOrderHeaderStatus,
  claimExternalOrderPaymentProof,
  claimOrderLifecyclePayment,
  confirmMerchantPayment,
  createSelectedProfileContext,
  getMerchantConversationQueue,
  getMerchantConversationState,
  getPaymentEvidenceLabel,
  isBuyerOrderPaid,
  isMerchantOrderPaid,
  parseOrderMessageRumorEvent,
  patchClaimedOrderLifecyclePayment,
  publishMerchantPaymentConfirmation,
  publishMerchantWalletPaymentConfirmation,
  reconcileInterruptedOrderPayment,
  reconcileLegacyInterruptedOrderPayment,
  recordObservedOrderPaymentReceipt,
  recordOrderPaymentWalletSuccessRecovery,
  runOrderPayment,
  statusUpdateMessageSchema,
  verifyMerchantPaymentCandidates,
  type MerchantConversationSummary,
  type MerchantPaymentVerificationCandidate,
  type OrderLifecycle,
  type OrderPaymentContext,
  type OrderPaymentDependencies,
  type ParsedOrderMessage,
  type PublishMerchantOrderMessageInput,
  type StoredPaymentAttempt,
} from "../packages/core/src/internal"
import { db } from "../packages/core/src/platform-web/storage-dexie/database"
import { ConduitDB } from "../packages/core/src/db"
import { getMerchantPaymentVerificationCandidates } from "../packages/core/src/protocol/orders/merchant-payment-verification"
import {
  bolt11PaymentHashField,
  bolt11PlainDescriptionField,
} from "./support/bolt11-fixture"
import {
  bolt11PaymentSecretField,
  makeSignedBolt11Fixture,
} from "./support/signed-bolt11-fixture"
import { makeZapReceiptFixture } from "./support/zap-receipt-fixture"

const testDb = new ConduitDB(`payment-evidence-${crypto.randomUUID()}`, {
  indexedDB,
  IDBKeyRange,
})
const swappedTables = [
  "orderLifecycles",
  "paymentAttempts",
  "profiles",
  "profileFrontiers",
] as const
const originalTables = Object.fromEntries(
  swappedTables.map((name) => [name, db[name]])
)
let restoreTransaction: () => void

beforeAll(async () => {
  await testDb.open()
  for (const name of swappedTables) {
    ;(db as unknown as Record<string, unknown>)[name] = testDb[name]
  }
  const transaction = spyOn(db, "transaction").mockImplementation(
    testDb.transaction.bind(testDb)
  )
  restoreTransaction = () => transaction.mockRestore()
})

afterAll(async () => {
  restoreTransaction()
  for (const name of swappedTables) {
    ;(db as unknown as Record<string, unknown>)[name] = originalTables[name]
  }
  await testDb.delete()
})

const buyer = "a".repeat(64)
const merchant = "b".repeat(64)

/** A 100-sat invoice whose payment hash is the hash of a known test value. */
function paidInvoice(fill: number) {
  const secret = new Uint8Array(32).fill(fill)
  const paymentHash = createHash("sha256").update(secret).digest()
  return {
    invoice: makeSignedBolt11Fixture({
      hrp: "lnbc1000n",
      createdAt: Math.floor(Date.now() / 1000),
      fields: [
        bolt11PaymentHashField(new Uint8Array(paymentHash)),
        bolt11PaymentSecretField(),
        bolt11PlainDescriptionField(),
      ],
    }),
    paymentHash: paymentHash.toString("hex"),
    preimage: Buffer.from(secret).toString("hex"),
  }
}

/** Well-formed, but not the value behind any test invoice. */
const WRONG_VALUE = "c".repeat(64)

// --- Order messages, as the parser builds them -------------------------------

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
const status = (value: string, extra: Record<string, unknown> = {}) =>
  message(merchant, buyer, "status_update", { status: value, ...extra }, [
    ["status", value],
    ...(typeof extra.reopens === "string" ? [["reopens", extra.reopens]] : []),
  ])
const paid = (evidence?: unknown) =>
  status("paid", evidence === undefined ? {} : { evidence })
const shipping = () =>
  message(merchant, buyer, "shipping_update", { carrier: "UPS" })
// A secret that hashes to the invoice: the merchant side checks it (triage 9).
const walletPaid = paidInvoice(30)
const walletProof = () =>
  message(buyer, merchant, "payment_proof", {
    invoice: walletPaid.invoice,
    preimage: walletPaid.preimage,
  })
// A public zap's proof: it names the zap request and receipt, no secret.
const zapProof = () =>
  message(buyer, merchant, "payment_proof", {
    zapRequestId: "d".repeat(64),
    zapReceiptId: "e".repeat(64),
  })

describe("the merchant's status message schema", () => {
  const statusOf = (content: Record<string, unknown>) => {
    const parsed = paidWith(content)
    if (parsed.type !== "status_update") throw new Error("not a status")
    return parsed.payload
  }
  const paidWith = (content: Record<string, unknown>) =>
    message(merchant, buyer, "status_update", content, [["status", "paid"]])

  it("an older paid message without the field still parses, with no evidence", () => {
    expect(statusUpdateMessageSchema.parse({ status: "paid" })).toEqual({
      status: "paid",
    })
    const payload = statusOf({ status: "paid" })
    expect(payload.status).toBe("paid")
    expect(payload.evidence).toBeUndefined()
  })

  it("keeps each kind a merchant may state", () => {
    for (const evidence of [
      "merchant_wallet",
      "merchant_confirmation",
    ] as const) {
      expect(
        statusUpdateMessageSchema.parse({ status: "paid", evidence }).evidence
      ).toBe(evidence)
      expect(statusOf({ status: "paid", evidence }).evidence).toBe(evidence)
    }
  })

  it("ignores a value it does not know, as it ignores no other part of the message: the paid status still parses", () => {
    // Unknown status values are kept for forward compatibility; an unknown
    // evidence value is dropped and the message reads as an older one.
    for (const evidence of [
      "payment_secret", // a merchant's message never claims a payment secret
      "bank_transfer",
      "",
      42,
      { kind: "merchant_wallet" },
    ]) {
      const payload = statusOf({ status: "paid", evidence })
      expect(payload.status).toBe("paid")
      expect(payload.evidence).toBeUndefined()
      expect(
        statusUpdateMessageSchema.parse({ status: "paid", evidence }).evidence
      ).toBeUndefined()
    }
  })
})

// --- Merchant publishing ------------------------------------------------------

function fakeTransport() {
  const published: PublishMerchantOrderMessageInput[] = []
  const publish = async (input: PublishMerchantOrderMessageInput) => {
    published.push(input)
    return { deliveryRoute: "declared_inbox" } as never
  }
  return { published, publish }
}

/**
 * The parts of a pass these cases do not exercise. Their orders are accepted
 * already, so the check publishes paid alone (acceptance first is covered in
 * tests/merchant-order-fulfilment.scenario.test.ts, T5b).
 */
const acceptedOrderPass = () => ({
  merchantPubkey: merchant,
  readAt: Date.now(),
  refusedEvidence: new Map(),
  refusalInputs: "null",
  acceptOrder: async () => {
    throw new Error("An accepted order is not accepted again")
  },
})
const acceptedOrder = (orderId: string) => {
  const order = orderMessage()
  if (order.type !== "order") throw new Error("not an order")
  return { order: { ...order.payload, id: orderId }, accepted: true }
}

describe("the merchant's automatic check publishes merchant_wallet", () => {
  it("a settled invoice in the merchant's own wallet publishes paid with evidence merchant_wallet; nothing else about the message changes", async () => {
    const { invoice, paymentHash } = paidInvoice(3)
    const orderId = `order-${crypto.randomUUID()}`
    const candidate: MerchantPaymentVerificationCandidate = {
      orderId,
      buyerPubkey: buyer,
      evidenceMessageId: "e".repeat(64),
      invoice,
      expectedAmountMsats: 100_000,
      orderCreatedAt: Date.now() - 60_000,
      delivery: "buyer_and_self",
      ...acceptedOrder(orderId),
    }
    const shouldContinue = () => true
    const transport = fakeTransport()
    const result = await verifyMerchantPaymentCandidates({
      ...acceptedOrderPass(),
      candidates: [candidate],
      confirmedEvidence: new Set(),
      lookupInvoice: async () => ({
        type: "incoming",
        state: "settled",
        invoice,
        paymentHash,
        amountMsats: 100_000,
        settledAt: Math.floor(Date.now() / 1000),
      }),
      publishConfirmation: async (match) => {
        await publishMerchantWalletPaymentConfirmation(
          {
            merchantPubkey: merchant,
            candidate: match,
            authenticatedPubkey: merchant,
            shouldContinue,
          },
          transport.publish
        )
      },
    })
    expect(result).toEqual({
      checked: 1,
      verified: 1,
      lookupFailures: 0,
      publishErrors: [],
      refused: [],
    })
    expect(transport.published).toEqual([
      {
        merchantPubkey: merchant,
        buyerPubkey: buyer,
        orderId,
        type: "status_update",
        tags: [["status", "paid"]],
        payload: { status: "paid", evidence: "merchant_wallet" },
        paidInvoiceConfirmation: { invoice, amountMsats: 100_000 },
        delivery: "buyer_and_self",
        signerInteraction: "background_external",
        authenticatedPubkey: merchant,
        shouldContinue,
      },
    ])
  })

  it("a failed publish for one order does not hold back the others, and that order is tried again on the next pass", async () => {
    const run = crypto.randomUUID()
    const orders = [5, 6, 7].map((fill, index) => {
      const { invoice, paymentHash } = paidInvoice(fill)
      const orderId = `order-${index + 1}-${run}`
      const candidate: MerchantPaymentVerificationCandidate = {
        orderId,
        buyerPubkey: buyer,
        evidenceMessageId: "e".repeat(64),
        invoice,
        expectedAmountMsats: 100_000,
        orderCreatedAt: Date.now() - 60_000,
        delivery: "buyer_and_self",
        ...acceptedOrder(orderId),
      }
      return { candidate, paymentHash }
    })
    const settled = new Map(
      orders.map(({ candidate, paymentHash }) => [
        candidate.invoice,
        {
          type: "incoming" as const,
          state: "settled" as const,
          invoice: candidate.invoice,
          paymentHash,
          amountMsats: 100_000,
          settledAt: Math.floor(Date.now() / 1000),
        },
      ])
    )
    const confirmedEvidence = new Set<string>()
    const published: string[] = []
    const relayDown = new Error("relay refused the paid update")
    let failOrder: string | null = `order-1-${run}`
    const pass = () =>
      verifyMerchantPaymentCandidates({
        ...acceptedOrderPass(),
        candidates: orders.map(({ candidate }) => candidate),
        confirmedEvidence,
        lookupInvoice: async (candidate) => settled.get(candidate.invoice)!,
        publishConfirmation: async (candidate) => {
          if (candidate.orderId === failOrder) throw relayDown
          published.push(candidate.orderId.slice(0, 7))
        },
      })

    expect(await pass()).toEqual({
      checked: 3,
      verified: 2,
      lookupFailures: 0,
      publishErrors: [relayDown],
      refused: [],
    })
    expect(published).toEqual(["order-2", "order-3"])

    failOrder = null
    expect(await pass()).toEqual({
      checked: 1,
      verified: 1,
      lookupFailures: 0,
      publishErrors: [],
      refused: [],
    })
    expect(published).toEqual(["order-2", "order-3", "order-1"])
  })

  it("an unsettled invoice publishes nothing", async () => {
    const { invoice, paymentHash } = paidInvoice(4)
    const transport = fakeTransport()
    await verifyMerchantPaymentCandidates({
      ...acceptedOrderPass(),
      candidates: [
        {
          orderId: "order-1",
          buyerPubkey: buyer,
          evidenceMessageId: "e".repeat(64),
          invoice,
          expectedAmountMsats: 100_000,
          orderCreatedAt: Date.now() - 60_000,
          delivery: "buyer_and_self",
          ...acceptedOrder("order-1"),
        },
      ],
      confirmedEvidence: new Set(),
      lookupInvoice: async () => ({
        type: "incoming",
        state: "pending",
        invoice,
        paymentHash,
        amountMsats: 100_000,
      }),
      publishConfirmation: async (match) => {
        await publishMerchantWalletPaymentConfirmation(
          {
            merchantPubkey: merchant,
            candidate: match,
            authenticatedPubkey: merchant,
            shouldContinue: () => true,
          },
          transport.publish
        )
      },
    })
    expect(transport.published).toEqual([])
  })
})

describe("the automatic check only takes this order's messages", () => {
  const candidates = (messages: ParsedOrderMessage[]) =>
    getMerchantPaymentVerificationCandidates([
      {
        id: "conversation-1",
        orderId: "order-1",
        buyerPubkey: buyer,
        merchantPubkey: merchant,
        messages,
        status: null,
      } as unknown as MerchantConversationSummary,
    ])
  const fromOrder = (orderId: string, parsed: ParsedOrderMessage) =>
    ({ ...parsed, orderId }) as ParsedOrderMessage

  it("this order with the buyer's proof of its invoice is checked", () => {
    expect(candidates([orderMessage(), walletProof()])).toMatchObject([
      { orderId: "order-1", invoice: walletPaid.invoice },
    ])
  })

  it("an order message whose signed order id is another order's is not this order", () => {
    const order = orderMessage()
    if (order.type !== "order") throw new Error("not an order")
    const other = { ...order, payload: { ...order.payload, id: "order-2" } }
    expect(candidates([other, walletProof()])).toEqual([])
  })

  it("another order's proof does not confirm this order", () => {
    expect(
      candidates([orderMessage(), fromOrder("order-2", walletProof())])
    ).toEqual([])
  })

  it("another order's invoice does not confirm this order", () => {
    const invoice = message(merchant, buyer, "payment_request", {
      invoice: walletPaid.invoice,
    })
    expect(candidates([orderMessage(), invoice])).toMatchObject([
      { orderId: "order-1" },
    ])
    expect(candidates([orderMessage(), fromOrder("order-2", invoice)])).toEqual(
      []
    )
  })
})

describe("the merchant's confirmation by hand publishes merchant_confirmation", () => {
  it("publishes paid with evidence merchant_confirmation; nothing else about the message changes", async () => {
    const shouldContinue = () => true
    const transport = fakeTransport()
    const result = await confirmMerchantPayment(
      {
        merchantPubkey: merchant,
        buyerPubkey: buyer,
        orderId: "order-1",
        delivery: "self_only",
        order: null,
        authenticatedPubkey: merchant,
        shouldContinue,
      },
      {
        publishPaid: (input) =>
          publishMerchantPaymentConfirmation(input, transport.publish),
      }
    )
    expect(result.payment).toBe("confirmed")
    expect(transport.published).toEqual([
      {
        merchantPubkey: merchant,
        buyerPubkey: buyer,
        orderId: "order-1",
        type: "status_update",
        tags: [["status", "paid"]],
        payload: { status: "paid", evidence: "merchant_confirmation" },
        delivery: "self_only",
        signerInteraction: "external",
        authenticatedPubkey: merchant,
        shouldContinue,
      },
    ])
    expect(transport.published[0]).not.toHaveProperty("paidInvoiceConfirmation")
  })
})

// --- Views --------------------------------------------------------------------

describe("the merchant's order state exposes its own latest paid message's evidence", () => {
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

  it("each kind the merchant states", () => {
    expect(state([orderMessage(), paid("merchant_wallet")])).toMatchObject({
      paid: true,
      paymentEvidence: "merchant_wallet",
    })
    expect(
      state([orderMessage(), paid("merchant_confirmation")])
    ).toMatchObject({ paid: true, paymentEvidence: "merchant_confirmation" })
  })

  it("known issues 29: an older paid message without the field, or with a value this client does not know, is the merchant's word with no evidence named, told apart from a confirmation by hand (was: both merchant_confirmation)", () => {
    expect(state([orderMessage(), paid()]).paymentEvidence).toBe(
      "merchant_unstated"
    )
    expect(state([orderMessage(), paid("bank_transfer")]).paymentEvidence).toBe(
      "merchant_unstated"
    )
    expect(
      state([orderMessage(), paid("merchant_confirmation")]).paymentEvidence
    ).toBe("merchant_confirmation")
    // Still paid, and still accepted, either way.
    expect(isMerchantOrderPaid(state([orderMessage(), paid()]))).toBe(true)
  })

  it("the latest paid message wins", () => {
    expect(
      state([orderMessage(), paid("merchant_wallet"), paid()]).paymentEvidence
    ).toBe("merchant_unstated")
    expect(
      state([orderMessage(), paid(), paid("merchant_wallet")]).paymentEvidence
    ).toBe("merchant_wallet")
  })

  it("a correction that reopens a cancellation is not a new confirmation", () => {
    const confirmed = paid("merchant_wallet")
    const cancelled = status("cancelled")
    const reopened = status("paid", { reopens: cancelled.id })
    const s = state([orderMessage(), confirmed, cancelled, reopened])
    expect(s.status).toBe("paid")
    expect(s.paymentEvidence).toBe("merchant_wallet")
  })

  it("no evidence without a paid message: unpaid, the buyer's proof alone, or a shipping update (triage 7: no longer paid)", () => {
    expect(state([orderMessage()]).paymentEvidence).toBeUndefined()
    const proof = state([orderMessage(), walletProof()])
    expect(proof.paid).toBe(false)
    expect(proof.paymentEvidence).toBeUndefined()
    const shipped = state([orderMessage(), shipping()])
    expect(isMerchantOrderPaid(shipped)).toBe(false)
    expect(shipped.paymentEvidence).toBeUndefined()
    const statusShipped = state([orderMessage(), status("shipped")])
    expect(isMerchantOrderPaid(statusShipped)).toBe(false)
    expect(statusShipped.paymentEvidence).toBeUndefined()
  })

  it("only the merchant's own message counts", () => {
    const fromBuyer = message(
      buyer,
      merchant,
      "status_update",
      { status: "paid", evidence: "merchant_wallet" },
      [["status", "paid"]]
    )
    expect(state([orderMessage(), fromBuyer]).paymentEvidence).toBeUndefined()
  })

  it("paid and the queue are unchanged by the evidence", () => {
    for (const evidence of [undefined, "merchant_wallet"]) {
      const messages = [orderMessage(), paid(evidence)]
      expect(isMerchantOrderPaid(state(messages))).toBe(true)
      expect(getMerchantConversationQueue(conversation(messages))).toBe(
        "paid_fulfill"
      )
    }
  })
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

describe("the buyer's view model exposes the evidence", () => {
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

  it("payment_secret when its own record has it, over the merchant's message", () => {
    const row = lifecycle({
      paymentStatus: "paid",
      paymentEvidence: "payment_secret",
    })
    expect(view(row).paymentEvidence).toBe("payment_secret")
    expect(
      view(row, [orderMessage(), paid("merchant_wallet")]).paymentEvidence
    ).toBe("payment_secret")
  })

  it("otherwise the merchant's latest paid message; one without the field is the merchant's word with no evidence named (known issues 29)", () => {
    expect(
      view(lifecycle(), [orderMessage(), paid("merchant_wallet")])
        .paymentEvidence
    ).toBe("merchant_wallet")
    expect(view(lifecycle(), [orderMessage(), paid()]).paymentEvidence).toBe(
      "merchant_unstated"
    )
    expect(
      view(lifecycle({ paymentStatus: "failed" }), [
        orderMessage(),
        paid("merchant_confirmation"),
      ]).paymentEvidence
    ).toBe("merchant_confirmation")
    expect(view(null, [orderMessage(), paid()]).paymentEvidence).toBe(
      "merchant_unstated"
    )
  })

  it("money-path 36 (owner D2): with no record here, the buyer's own proof whose secret matches its invoice is a proof sent, not paid (was: paid); the merchant's paid message still makes it paid", () => {
    const relayOnly = view(null, [orderMessage(), walletProof()])
    expect(isBuyerOrderPaid(relayOnly)).toBe(false)
    expect(relayOnly.paymentStatus).toBe("not_started")
    expect(relayOnly.proofDeliveryStatus).toBe("sent")
    expect(relayOnly.paymentEvidence).toBe("buyer_proof")
    expect(getPaymentEvidenceLabel(relayOnly.paymentEvidence!)).toBe(
      "Payment proof sent: your payment secret matches the invoice. The seller has not confirmed payment yet."
    )
    // No pay action without a record, so nothing offers a second payment.
    expect(relayOnly.merchantInvoiceAction).toBeNull()
    expect(relayOnly.actionNeeded).toBe(false)
    expect(deriveOrderHeaderStatus(relayOnly)).toEqual({
      tone: "info",
      primaryLabel: "Payment proof sent",
      detailLabel: "Waiting for merchant",
      actionNeeded: false,
      showSpinner: true,
    })

    const confirmed = view(null, [
      orderMessage(),
      walletProof(),
      paid("merchant_wallet"),
    ])
    expect(confirmed.paymentEvidence).toBe("merchant_wallet")
    expect(isBuyerOrderPaid(confirmed)).toBe(true)
    expect(confirmed.paymentStatus).toBe("paid")
  })

  it("none when paid rests on something else: the buyer's own record without a checked secret (still paid), or with no record a proof that only names a zap receipt (money-path 36: not paid; was paid); a shipping update is not paid (triage 7)", () => {
    const own = view(lifecycle({ paymentStatus: "paid" }), [orderMessage()])
    expect(isBuyerOrderPaid(own)).toBe(true)
    expect(own.paymentEvidence).toBeUndefined()
    // A record that holds no checked secret: the proof message does not add one.
    const ownWithProof = view(lifecycle({ paymentStatus: "paid" }), [
      orderMessage(),
      walletProof(),
    ])
    expect(ownWithProof.paymentEvidence).toBeUndefined()

    const zapOnly = view(null, [orderMessage(), zapProof()])
    expect(isBuyerOrderPaid(zapOnly)).toBe(false)
    expect(zapOnly.proofDeliveryStatus).toBe("sent")
    expect(zapOnly.paymentEvidence).toBeUndefined()

    const shipped = view(lifecycle(), [orderMessage(), shipping()])
    expect(isBuyerOrderPaid(shipped)).toBe(false)
    expect(shipped.paymentEvidence).toBeUndefined()

    const unpaid = view(lifecycle(), [orderMessage()])
    expect(isBuyerOrderPaid(unpaid)).toBe(false)
    expect(unpaid.paymentEvidence).toBeUndefined()
  })

  it("a record that is no longer paid does not show its old secret", () => {
    const row = lifecycle({
      paymentStatus: "failed",
      paymentEvidence: "payment_secret",
    })
    expect(view(row).paymentEvidence).toBeUndefined()
  })
})

describe("the line both orders screens show", () => {
  it("one short line per kind", () => {
    expect(getPaymentEvidenceLabel("payment_secret")).toBe(
      "Paid: the payment secret matches the invoice"
    )
    expect(getPaymentEvidenceLabel("merchant_wallet")).toBe(
      "Paid: confirmed by the merchant's wallet"
    )
    expect(getPaymentEvidenceLabel("merchant_confirmation")).toBe(
      "Paid: confirmed by the merchant"
    )
    // Known issues 29: the two grounds no record names.
    expect(getPaymentEvidenceLabel("merchant_unstated")).toBe(
      "Paid: marked paid by the merchant, in an older message that does not say how"
    )
    expect(getPaymentEvidenceLabel("buyer_proof")).toBe(
      "Payment proof sent: your payment secret matches the invoice. The seller has not confirmed payment yet."
    )
  })
})

describe("money-path 36: the buyer's view with no record takes the roles from the conversation, not the first order message", () => {
  it("an earlier order message the merchant sent the buyer does not swap the roles", () => {
    const real = orderMessage()
    // Well formed for its own author and recipient, so the parser keeps it.
    const forged = message(merchant, buyer, "order", {
      id: "order-1",
      merchantPubkey: buyer,
      buyerPubkey: merchant,
      items: [
        {
          productId: `30402:${buyer}:other`,
          quantity: 9,
          priceAtPurchase: 1,
          currency: "SATS",
        },
      ],
      subtotal: 9,
      currency: "SATS",
      createdAt: 1,
    })
    const vm = buildOrderViewModel({
      orderId: "order-1",
      merchantPubkey: merchant,
      lifecycle: null,
      messages: [forged, real, paid("merchant_wallet")],
      nowSeconds: 1_700_000_500,
    })
    expect(vm.items.map((item) => [item.productId, item.quantity])).toEqual([
      [`30402:${merchant}:widget`, 1],
    ])
    expect(vm.totalSats).toBe(100)
    expect(vm.merchantPaymentConfirmed).toBe(true)
    expect(vm.merchantStatus).toBe("paid")
    expect(isBuyerOrderPaid(vm)).toBe(true)
  })
})

// --- The buyer's record -------------------------------------------------------

async function seed(
  overrides: Partial<OrderLifecycle> = {}
): Promise<OrderLifecycle> {
  const record = lifecycle({
    orderId: crypto.randomUUID(),
    merchantLightningAddress: "merchant@wallet.example",
    zapContent: "",
    paymentTarget: { type: "manual" },
    items: [
      {
        productId: `30402:${merchant}:widget`,
        quantity: 1,
        priceAtPurchase: 100,
        currency: "SATS",
      },
    ],
    ...overrides,
  })
  await testDb.orderLifecycles.put(record)
  return record
}

const stored = (orderId: string) => testDb.orderLifecycles.get(orderId)

async function claimedWithInvoice(invoice: string): Promise<OrderLifecycle> {
  const record = await seed()
  await claimOrderLifecyclePayment({
    orderId: record.orderId,
    paymentClaimId: "claim-1",
    buyerPubkey: record.buyerPubkey,
    merchantPubkey: record.merchantPubkey,
    merchantLightningAddress: record.merchantLightningAddress ?? null,
    checkoutMode: "private_checkout",
    zapContent: "",
    totalSats: record.totalSats,
    totalMsats: record.totalMsats,
    items: record.items.map((item) => ({
      productAddress: item.productId,
      quantity: item.quantity,
    })),
    paymentTarget: { type: "manual" },
  })
  await patchClaimedOrderLifecyclePayment(record.orderId, "claim-1", {
    invoiceStatus: "received",
    paymentStatus: "paying",
    invoice,
  })
  await testDb.orderLifecycles.update(record.orderId, {
    paymentClaimLeaseExpiresAt: Date.now() - 1,
  })
  return record
}

function attemptFor(
  record: OrderLifecycle,
  overrides: Partial<StoredPaymentAttempt>
): StoredPaymentAttempt {
  return {
    id: record.orderId,
    orderId: record.orderId,
    buyerPubkey: record.buyerPubkey,
    merchantPubkey: record.merchantPubkey,
    amountMsats: record.totalMsats,
    currency: "SATS",
    proofDeliveryStatus: "pending",
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

type PayResult = Awaited<
  ReturnType<OrderPaymentDependencies["payCheckoutInvoice"]>
>

async function paymentFixture(pay: (secretFor: string) => PayResult) {
  const record = await seed({
    items: [],
    paymentTarget: { type: "wallet", walletId: "wallet-1", providerId: "nwc" },
  })
  const secrets = new Map<string, string>()
  const context: OrderPaymentContext = {
    orderId: record.orderId,
    buyerPubkey: buyer,
    merchantPubkey: merchant,
    merchantLud16: "merchant@wallet.example",
    zapMode: "private_checkout",
    zapContent: "",
    totalSats: 100,
    totalMsats: 100_000,
    items: [],
    paymentTarget: record.paymentTarget!,
    shouldContinueBeforePaymentClaim: () => true,
  }
  const dependencies: Partial<OrderPaymentDependencies> = {
    rememberOrderPaymentClaim: () => true,
    clearOrderPaymentClaim: () => true,
    checkOrderPaymentAddressUpdate: async () => ({ status: "unchanged" }),
    loadSelectedProfileContext: async (pubkey) =>
      createSelectedProfileContext({ pubkey }),
    fetchLnurlPayMetadata: async () => ({
      payRequestUrl: "https://wallet.example/.well-known/lnurlp/merchant",
      lnurl: "lnurl1test",
      callback: "https://wallet.example/callback",
      tag: "payRequest",
      minSendable: 1000,
      maxSendable: 1_000_000,
      metadata: "[]",
      allowsNostr: false,
    }),
    requestCheckoutLnurlInvoice: async () => {
      const { invoice, preimage } = paidInvoice(secrets.size + 11)
      secrets.set(invoice, preimage)
      return { invoice, zapRelayUrls: [], shouldWaitForZapReceipt: false }
    },
    payCheckoutInvoice: async (params) => pay(secrets.get(params.invoice)!),
    publishBuyerOrderMessage: (async () => ({
      buyerSelfCopyError: null,
      localCacheError: null,
      deliveryRoute: "declared_inbox",
      companionNotification: Promise.resolve("not_required"),
    })) as unknown as OrderPaymentDependencies["publishBuyerOrderMessage"],
  }
  return { context, dependencies, saved: () => stored(record.orderId) }
}

describe("the buyer's record: payment_secret where its own payment is recorded with a checked value", () => {
  it("the wallet path: a value that hashes to the invoice's payment hash records payment_secret", async () => {
    const f = await paymentFixture((secret) => ({
      status: "paid",
      rail: "wallet",
      preimage: secret,
    }))
    await runOrderPayment(f.context, f.dependencies)
    const saved = await f.saved()
    expect(saved?.paymentStatus).toBe("paid")
    expect(saved?.paymentEvidence).toBe("payment_secret")
  })

  it("the wallet path: any other value leaves the order paid with no evidence (unchanged)", async () => {
    for (const value of [WRONG_VALUE, "88e037df-c985-4870-8c06-218bd785de42"]) {
      const f = await paymentFixture(() => ({
        status: "paid",
        rail: "wallet",
        preimage: value,
      }))
      await runOrderPayment(f.context, f.dependencies)
      const saved = await f.saved()
      expect(saved?.paymentStatus).toBe("paid")
      expect(saved?.preimage).toBe(value)
      expect(saved?.paymentEvidence).toBeUndefined()
    }
  })

  it("recovery after the wallet reported success: the same check", async () => {
    const { invoice, paymentHash, preimage } = paidInvoice(21)
    // The record holds the invoice handed to the wallet (money-path batch 35).
    const handedOff = {
      invoiceStatus: "received",
      paymentStatus: "paying",
      invoice,
    } as const
    const good = await seed(handedOff)
    await recordOrderPaymentWalletSuccessRecovery(good.orderId, {
      proofDeliveryStatus: "pending",
      invoice,
      paymentHash,
      preimage,
    })
    expect((await stored(good.orderId))?.paymentStatus).toBe("paid")
    expect((await stored(good.orderId))?.paymentEvidence).toBe("payment_secret")

    const wrong = await seed(handedOff)
    await recordOrderPaymentWalletSuccessRecovery(wrong.orderId, {
      proofDeliveryStatus: "pending",
      invoice,
      paymentHash,
      preimage: WRONG_VALUE,
    })
    expect((await stored(wrong.orderId))?.paymentStatus).toBe("paid")
    expect((await stored(wrong.orderId))?.paymentEvidence).toBeUndefined()
  })

  it("reconciling an interrupted payment from its saved attempt: the same check", async () => {
    const { invoice, paymentHash, preimage } = paidInvoice(22)
    const good = await claimedWithInvoice(invoice)
    await testDb.paymentAttempts.put(
      attemptFor(good, { invoice, paymentHash, preimage })
    )
    expect(
      (await reconcileInterruptedOrderPayment(good.orderId, "claim-1")).status
    ).toBe("restored_paid")
    expect((await stored(good.orderId))?.paymentEvidence).toBe("payment_secret")

    const wrong = await claimedWithInvoice(invoice)
    await testDb.paymentAttempts.put(
      attemptFor(wrong, { invoice, paymentHash, preimage: WRONG_VALUE })
    )
    expect(
      (await reconcileInterruptedOrderPayment(wrong.orderId, "claim-1")).status
    ).toBe("restored_paid")
    expect((await stored(wrong.orderId))?.paymentEvidence).toBeUndefined()
  })

  it("reconciling a legacy interrupted payment from its saved attempt: the same check", async () => {
    const { invoice, paymentHash, preimage } = paidInvoice(23)
    const stale = Date.now() - LEGACY_ORDER_PAYMENT_RECOVERY_GRACE_MS - 1
    for (const [value, expected] of [
      [preimage, "payment_secret"],
      [WRONG_VALUE, undefined],
    ] as const) {
      const record = await seed({
        paymentStatus: "paying",
        invoiceStatus: "received",
        invoice,
        updatedAt: stale,
      })
      await testDb.paymentAttempts.put(
        attemptFor(record, { invoice, paymentHash, preimage: value })
      )
      expect(
        (await reconcileLegacyInterruptedOrderPayment(record.orderId)).status
      ).toBe("restored_paid")
      expect((await stored(record.orderId))?.paymentStatus).toBe("paid")
      expect((await stored(record.orderId))?.paymentEvidence).toBe(expected)
    }
  })

  it("left unset where paid rests on the buyer's word or a public zap receipt", async () => {
    const { invoice } = paidInvoice(24)
    const reported = await seed({
      invoiceStatus: "manual_required",
      paymentStatus: "manual_required",
      invoice,
    })
    expect(
      (await claimExternalOrderPaymentProof(reported.orderId, "proof-1")).status
    ).toBe("claimed")
    expect((await stored(reported.orderId))?.paymentStatus).toBe("paid")
    expect((await stored(reported.orderId))?.paymentEvidence).toBeUndefined()

    const zap = makeZapReceiptFixture(merchant)
    const zapped = await seed({
      checkoutMode: "public_zap",
      publicZapSigner: "shopper",
      invoiceStatus: "received",
      paymentStatus: "paying",
      zapReceiptStatus: "waiting",
      ...zap.record,
    })
    expect(
      (
        await recordObservedOrderPaymentReceipt(zapped.orderId, {
          zapRequestId: zap.record.zapRequestId,
          zapReceipt: zap.receipt,
          proofDeliveryStatus: "sent",
        })
      ).status
    ).toBe("recorded")
    expect((await stored(zapped.orderId))?.paymentStatus).toBe("paid")
    expect((await stored(zapped.orderId))?.paymentEvidence).toBeUndefined()
  })

  it("known issues 15: a recovery from a saved attempt with no checked value keeps a payment_secret already recorded for the invoice, and its value (was: both emptied); still paid either way", async () => {
    const { invoice, paymentHash, preimage } = paidInvoice(25)
    const zapRequestId = "f".repeat(64)
    const recorded = {
      preimage,
      paymentEvidence: "payment_secret",
      zapRequestId,
    } as const
    // Receipt-only: the exact zap receipt and no value; or a value that does not check.
    const attempts = [
      { invoice, paymentHash, zapRequestId, zapReceiptId: "d".repeat(64) },
      { invoice, paymentHash, preimage: WRONG_VALUE },
    ]
    for (const saved of attempts) {
      const interrupted = await claimedWithInvoice(invoice)
      await testDb.orderLifecycles.update(interrupted.orderId, recorded)
      await testDb.paymentAttempts.put(attemptFor(interrupted, saved))
      expect(
        (await reconcileInterruptedOrderPayment(interrupted.orderId, "claim-1"))
          .status
      ).toBe("restored_paid")

      const legacy = await seed({
        paymentStatus: "paying",
        invoiceStatus: "received",
        invoice,
        ...recorded,
        updatedAt: Date.now() - LEGACY_ORDER_PAYMENT_RECOVERY_GRACE_MS - 1,
      })
      await testDb.paymentAttempts.put(attemptFor(legacy, saved))
      expect(
        (await reconcileLegacyInterruptedOrderPayment(legacy.orderId)).status
      ).toBe("restored_paid")

      for (const orderId of [interrupted.orderId, legacy.orderId]) {
        expect(await stored(orderId)).toMatchObject({
          paymentStatus: "paid",
          preimage,
          paymentEvidence: "payment_secret",
        })
      }
    }
  })
})
