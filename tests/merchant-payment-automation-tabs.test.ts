/**
 * Money-path batch 37 (area 5): the automatic payment check across tabs.
 * `useMerchantPaymentAutomation` (react/useMerchantPaymentAutomation.tsx)
 * reads the seller's conversations, picks the orders whose invoice may be
 * paid, and drives `verifyMerchantPaymentCandidates`
 * (engine/merchant/merchant-payment-verification.ts) with a wallet lookup
 * and `publishMerchantWalletPaymentConfirmation`. Here that engine runs as
 * the hook runs it, for two seller tabs that share one database and one
 * relay network.
 *
 * Everything below the wallet is real: the buyer's order and the seller's
 * acceptance and invoice are published by the real publishers, each tab
 * reads its conversations with `getMerchantConversationList` (the hook's
 * query) through the real inbox, and paid is published through the real
 * publisher. The relays are the in-process network
 * (`support/order-publish-world.ts`); the wallet's lookup is a stand-in
 * that reports the invoice settled. A tab is a fresh sign-in of the same
 * seller: its own session, inbox owner, and confirmed/refused sets.
 *
 * Module memory is one per process here, not one per tab: the in-tab guard
 * in engine/merchant/merchant-order-action.ts (`runBackgroundOrderAction`,
 * `recordOrderPaid`) would be shared by both "tabs" and hide what a second
 * browser tab does. So the second tab's confirmation in the race is the
 * call its own pass makes once its own guard lets it through:
 * `publishMerchantWalletPaymentConfirmation`, the hook's
 * `publishConfirmation`.
 */
import { describe, expect, it } from "bun:test"
import { createHash } from "node:crypto"
import { getMerchantConversationList } from "../packages/core/src/engine/catalog/commerce"
import {
  publishMerchantWalletPaymentConfirmation,
  verifyMerchantPaymentCandidates,
} from "../packages/core/src/engine/merchant/merchant-payment-verification"
import { publishMerchantOrderMessage } from "../packages/core/src/engine/merchant/merchant-order-publish"
import { publishBuyerOrderMessage } from "../packages/core/src/engine/shop/order-publish"
import { serializeOrderRumorContent } from "../packages/core/src/protocol/orders/order-message"
import {
  getMerchantPaymentVerificationCandidates,
  type MerchantPaymentRefusal,
  type MerchantPaymentVerificationCandidate,
  type MerchantPaymentVerificationResult,
} from "../packages/core/src/protocol/orders/merchant-payment-verification"
import type { MerchantConversationSummary } from "../packages/core/src/protocol/orders/order-conversation-summary"
import type { PrivateMessageEvent } from "../packages/core/src/protocol/messaging/model"
import { invoiceFixture, realPreimages } from "./support/order-payment-fixture"
import {
  buyer,
  installOrderPublishWorld,
  merchant,
  openGiftWrap,
  signIn,
} from "./support/order-publish-world"

const world = installOrderPublishWorld()

/**
 * The buyer orders 100 sats (a digital item); the seller accepts it and
 * sends a 100 sat invoice. Returns the invoice.
 */
async function orderAcceptedAndInvoiced(orderId: string, fill: number) {
  const session = signIn(buyer)
  const createdAt = Date.now() - 60_000
  const item = {
    productId: `30402:${merchant.pubkey}:mug`,
    quantity: 1,
    priceAtPurchase: 100,
    currency: "SATS" as const,
    format: "digital" as const,
  }
  const order = {
    id: "",
    pubkey: buyer.pubkey,
    kind: 16,
    created_at: Math.floor(createdAt / 1000),
    tags: [
      ["p", merchant.pubkey],
      ["type", "order"],
      ["order", orderId],
      ["amount", "100"],
      ["currency", "SATS"],
    ],
    content: serializeOrderRumorContent({
      id: orderId,
      merchantPubkey: merchant.pubkey,
      buyerPubkey: buyer.pubkey,
      buyerIdentityKind: "signed_in",
      items: [item],
      subtotal: 100,
      currency: "SATS",
      createdAt,
    }),
  } as PrivateMessageEvent
  await publishBuyerOrderMessage(
    order,
    merchant.pubkey,
    { kind: "signed_in", pubkey: buyer.pubkey, signer: session },
    { accountPubkey: buyer.pubkey, authenticatedPubkey: buyer.pubkey }
  )

  signIn(merchant)
  const fromScreen = {
    merchantPubkey: merchant.pubkey,
    buyerPubkey: buyer.pubkey,
    orderId,
    delivery: "buyer_and_self" as const,
    signerInteraction: "external" as const,
    authenticatedPubkey: merchant.pubkey,
    shouldContinue: () => true,
  }
  await publishMerchantOrderMessage({
    ...fromScreen,
    type: "status_update",
    tags: [["status", "accepted"]],
    payload: { status: "accepted" },
  })
  const invoice = invoiceFixture(fill)
  await publishMerchantOrderMessage({
    ...fromScreen,
    type: "payment_request",
    tags: [
      ["amount", "100"],
      ["currency", "SATS"],
      ["payment_method", "lightning"],
    ],
    payload: { invoice, amount: 100, currency: "SATS" },
  })
  return invoice
}

/** What one tab's conversation query gives its pass. */
type TabRead = {
  readAt: number
  conversations: MerchantConversationSummary[]
  candidates: MerchantPaymentVerificationCandidate[]
}

/** One seller tab: a fresh sign-in, with the hook's per-tab memory. */
function openTab() {
  signIn(merchant)
  const tab = {
    confirmedEvidence: new Set<string>(),
    refusedEvidence: new Map<string, MerchantPaymentRefusal>(),
    published: 0,
    /** The hook's conversation query and candidate selection. */
    async read(): Promise<TabRead> {
      const conversations = await getMerchantConversationList({
        principalPubkey: merchant.pubkey,
      })
      return {
        readAt: Date.now(),
        conversations: conversations.data,
        candidates: getMerchantPaymentVerificationCandidates(
          conversations.data
        ),
      }
    },
    /** The hook's `publishConfirmation`. */
    async publishConfirmation(
      candidate: MerchantPaymentVerificationCandidate
    ): Promise<void> {
      tab.published += 1
      await publishMerchantWalletPaymentConfirmation({
        merchantPubkey: merchant.pubkey,
        candidate,
        authenticatedPubkey: merchant.pubkey,
        shouldContinue: () => true,
      })
    },
    /** One pass of the hook's `verifyCandidates`. */
    pass(read: TabRead): Promise<MerchantPaymentVerificationResult> {
      return verifyMerchantPaymentCandidates({
        merchantPubkey: merchant.pubkey,
        candidates: read.candidates,
        readAt: read.readAt,
        confirmedEvidence: tab.confirmedEvidence,
        refusedEvidence: tab.refusedEvidence,
        refusalInputs: "null",
        lookupInvoice: async (candidate) => settled(candidate),
        acceptOrder: async () => {
          throw new Error("The order is already accepted")
        },
        publishConfirmation: tab.publishConfirmation,
      })
    },
  }
  return tab
}

/** The seller's wallet: the invoice was paid a minute ago. */
function settled(candidate: MerchantPaymentVerificationCandidate) {
  const preimage = Buffer.from(realPreimages.get(candidate.invoice)!, "hex")
  return Promise.resolve({
    type: "incoming" as const,
    state: "settled" as const,
    invoice: candidate.invoice,
    paymentHash: createHash("sha256").update(preimage).digest("hex"),
    amountMsats: candidate.expectedAmountMsats,
    settledAt: Math.floor(Date.now() / 1000) - 60,
  })
}

/** The paid updates the buyer received, by rumor id. */
function paidUpdatesToBuyer() {
  const ids = new Set<string>()
  for (const { event } of world.net().writes) {
    if (event.kind !== 1059 || event.tags[0]?.[1] !== buyer.pubkey) continue
    const { rumor } = openGiftWrap(event, buyer)
    if (rumor.tags.some((tag) => tag[0] === "status" && tag[1] === "paid"))
      ids.add(rumor.id)
  }
  return [...ids]
}

const statuses = (read: TabRead) =>
  (read.conversations[0]?.messages ?? []).flatMap((message) =>
    message.type === "status_update" ? [message.payload.status] : []
  )

describe("the automatic payment check in two seller tabs", () => {
  it("one tab confirms the order paid; the other reads it paid from the shared inbox and confirms nothing", async () => {
    await orderAcceptedAndInvoiced("order-tabs", 96)

    const tabA = openTab()
    const readA = await tabA.read()
    expect(readA.candidates.map((candidate) => candidate.orderId)).toEqual([
      "order-tabs",
    ])
    expect(await tabA.pass(readA)).toMatchObject({
      checked: 1,
      verified: 1,
      publishErrors: [],
    })
    expect(tabA.published).toBe(1)
    expect(paidUpdatesToBuyer()).toHaveLength(1)

    const tabB = openTab()
    const readB = await tabB.read()
    expect(statuses(readB).sort()).toEqual(["accepted", "paid"])
    expect(readB.candidates).toEqual([])
    expect(await tabB.pass(readB)).toMatchObject({ checked: 0, verified: 0 })
    expect(tabB.published).toBe(0)
    expect(paidUpdatesToBuyer()).toHaveLength(1)
  })

  it("both tabs read the order unpaid and confirm at once: one paid update; the tab that loses counts it confirmed, with no error and no second send", async () => {
    await orderAcceptedAndInvoiced("order-race", 97)

    const tabA = openTab()
    const readA = await tabA.read()
    const tabB = openTab()
    const readB = await tabB.read()
    expect(readA.candidates).toHaveLength(1)
    expect(readB.candidates).toEqual(readA.candidates)

    // Tab A runs its pass while tab B, past its own in-tab guard, confirms
    // the same order from its stale read.
    const [passA, confirmB] = await Promise.all([
      tabA.pass(readA),
      tabB.publishConfirmation(readB.candidates[0]!).then(
        () => "sent",
        (error: Error) => error.message
      ),
    ])

    // The two confirmations are one message: the same rumor, the same time.
    expect(paidUpdatesToBuyer()).toHaveLength(1)

    // Owner decision C (2026-12-02): the tab that finds the other's send
    // already staged counts the order confirmed by the other tab, with no
    // error (was: "Private message is already staged; retry the saved
    // delivery", and the order left for its next pass). Either tab may win:
    // usually tab B, as tab A first asks the wallet; under load tab A. When
    // tab A wins, tab B's direct call to the publisher (not the automation
    // pass, which is where decision C applies) reports the staged send.
    expect([
      "sent",
      "Private message is already staged; retry the saved delivery",
    ]).toContain(confirmB)
    expect(passA).toMatchObject({
      checked: 1,
      verified: 1,
      publishErrors: [],
      refused: [],
    })
    expect(tabA.confirmedEvidence.size).toBe(1)
    expect(tabA.published).toBe(1)
    expect(paidUpdatesToBuyer()).toHaveLength(1)

    // Tab A's next pass reads the order paid and has nothing to confirm,
    // and so has a third tab.
    for (const tab of [tabA, openTab()]) {
      const next = await tab.read()
      expect(statuses(next).sort()).toEqual(["accepted", "paid"])
      expect(next.candidates).toEqual([])
    }
    expect(paidUpdatesToBuyer()).toHaveLength(1)
  })

  it("a tab whose read predates the other tab's confirmation sends the saved update again, not a new one", async () => {
    await orderAcceptedAndInvoiced("order-late", 98)

    const tabA = openTab()
    const readA = await tabA.read()
    const tabB = openTab()
    const readB = await tabB.read()

    await tabA.pass(readA)
    const [first] = paidUpdatesToBuyer()
    // Tab B's pass was already under way from its older read.
    await tabB.publishConfirmation(readB.candidates[0]!)
    expect(paidUpdatesToBuyer()).toEqual([first!])
  })
})
