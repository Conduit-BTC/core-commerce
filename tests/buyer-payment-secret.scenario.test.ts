/**
 * Triage 9: the buyer's payment secret (preimage), end to end, with a wallet
 * that returns one.
 *
 * The real payment service, the real payment rail, the real NWC provider and
 * the real Connected Wallet session run over a fake NWC client whose
 * pay_invoice returns the preimage of a real-format, signed invoice (its
 * payment hash is the sha256 of the preimage). The lifecycle repository is
 * real, over in-memory IndexedDB. The LNURL provider and the relay publish are
 * simulated through the service's dependency overrides. The captured proof is
 * read back as the merchant app reads it. No relay, browser or real wallet.
 *
 * The persisted-wallet eligibility check of the market's coordinator is not
 * run: the coordinator here has the same NWC provider and no eligibility hook.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import {
  buildOrderViewModel,
  getMerchantConversationQueue,
  getMerchantConversationState,
  getMerchantOrderActions,
  getPaymentEvidenceLabel,
  hasPaymentProofEvidence,
  isBuyerOrderPaid,
  isExternalPaymentReportMessage,
  isLightningPaymentPreimageForInvoice,
  isMerchantOrderPaid,
  isPaymentProofEvidenceMessage,
  parseOrderMessageRumorEvent,
  payCheckoutInvoice,
  runOrderPayment,
  type MerchantConversationSummary,
  type OrderPaymentDependencies,
  type ParsedOrderMessage,
  type PrivateMessageEvent,
} from "../packages/core/src/internal"
import { config } from "../packages/core/src/config"
import { getWalletNetworkFromLightningConfig } from "../packages/core/src/engine/wallet/index"
import {
  WalletPaymentCoordinator,
  marketWalletProviderRegistry,
} from "../packages/core/src/engine/wallet/wallet-payment-coordinator"
import {
  __buyerNwcSessionTestInternals as internals,
  closeBuyerNwcSession,
  getBuyerNwcSession,
} from "../packages/core/src/wallets/nwc/buyer-nwc-session"
import {
  PREIMAGE as WRONG_PREIMAGE,
  fixture,
  installOrderPaymentTestDb,
  invoiceFixture,
  realPreimages,
} from "./support/order-payment-fixture"

installOrderPaymentTestDb()

/** The fixture's saved-wallet target. */
const WALLET_ID = "wallet-1"

/** What the fake wallet answers to pay_invoice, by invoice. */
let walletAnswer: (invoice: string) => string = (invoice) =>
  realPreimages.get(invoice)!
const walletPaid: string[] = []

beforeAll(async () => {
  internals.__setClientFactory(
    () =>
      ({
        getInfo: async () => ({
          methods: ["pay_invoice", "get_balance"],
          network: getWalletNetworkFromLightningConfig(config.lightningNetwork),
        }),
        getBalance: async () => ({ balance: 1_000_000 }),
        payInvoice: async (request: { invoice: string }) => {
          walletPaid.push(request.invoice)
          return { preimage: walletAnswer(request.invoice) }
        },
        close() {},
      }) as never
  )
  const session = getBuyerNwcSession(WALLET_ID)
  session.setConnection({
    walletPubkey: "f".repeat(64),
    secret: "1".repeat(64),
    relays: ["wss://relay.wallet.example"],
  })
  await session.ensureWarm(30_000)
})

afterAll(() => {
  closeBuyerNwcSession(WALLET_ID)
  internals.__setClientFactory(null)
})

const coordinator = new WalletPaymentCoordinator(marketWalletProviderRegistry)

/** The buyer pays through the fake NWC wallet; returns what the merchant receives. */
async function buyerPays(answer: (invoice: string) => string) {
  walletAnswer = answer
  const f = await fixture()
  const dependencies: Partial<OrderPaymentDependencies> = {
    ...f.dependencies,
    payCheckoutInvoice: (input) =>
      payCheckoutInvoice(input, {
        walletPaymentCoordinator: coordinator,
        hasWebLN: () => false,
        weblnSendPayment: async () => {
          throw new Error("no browser wallet in this test")
        },
      }),
  }
  const result = await runOrderPayment(f.context, dependencies)
  expect(result.error).toBeNull()
  expect(f.calls.proofs).toHaveLength(1)

  const { orderId, buyerPubkey, merchantPubkey } = f.context
  const invoice = f.calls.invoicesRequested[0]!
  expect(walletPaid.at(-1)).toBe(invoice)
  const order = parseOrderMessageRumorEvent({
    id: "1".padStart(64, "0"),
    pubkey: buyerPubkey,
    created_at: 1_700_000_000,
    kind: 16,
    tags: [
      ["p", merchantPubkey],
      ["type", "order"],
      ["order", orderId],
    ],
    content: JSON.stringify({
      id: orderId,
      merchantPubkey,
      buyerPubkey,
      items: [
        {
          productId: `30402:${merchantPubkey}:widget`,
          quantity: 1,
          priceAtPurchase: 100,
          currency: "SATS",
        },
      ],
      subtotal: 100,
      currency: "SATS",
      createdAt: 1,
    }),
  } as never)
  // The rumor as the merchant unwraps it: the buyer's key, an event id.
  const proof = parseOrderMessageRumorEvent({
    ...(f.calls.proofs[0] as PrivateMessageEvent),
    id: "2".padStart(64, "0"),
    pubkey: buyerPubkey,
  } as never)
  const messages: ParsedOrderMessage[] = [order, proof]
  const conversation = {
    id: `conversation-${orderId}`,
    orderId,
    buyerPubkey,
    merchantPubkey,
    messages,
    status: null,
    latestAt: 0,
  } as unknown as MerchantConversationSummary
  const lifecycle = (await f.saved())!
  const buyerView = buildOrderViewModel({
    orderId,
    merchantPubkey,
    lifecycle,
    messages,
  })
  return { invoice, proof, conversation, lifecycle, buyerView }
}

describe("a wallet that returns the payment secret", () => {
  it("the buyer pays, the proof carries the secret, the merchant side verifies it, and the buyer's order is paid on it", async () => {
    const paid = await buyerPays((invoice) => realPreimages.get(invoice)!)

    // The proof the merchant receives carries the secret for that invoice.
    if (paid.proof.type !== "payment_proof") throw new Error("not a proof")
    const { invoice, preimage } = paid.proof.payload
    expect(invoice).toBe(paid.invoice)
    expect(preimage).toBe(realPreimages.get(paid.invoice))
    expect(isLightningPaymentPreimageForInvoice(invoice!, preimage!)).toBe(true)
    expect(isPaymentProofEvidenceMessage(paid.proof)).toBe(true)

    // The merchant side: payment evidence to confirm, not yet paid.
    const state = getMerchantConversationState(paid.conversation)
    expect(state.paymentObserved).toBe(true)
    expect(state.paymentReported).toBe(false)
    expect(isMerchantOrderPaid(state)).toBe(false)
    expect(getMerchantConversationQueue(paid.conversation)).toBe(
      "verify_payment"
    )
    expect(getMerchantOrderActions(state).map((a) => a.action)).toContain(
      "confirm_payment"
    )

    // The buyer's order is paid, and says the secret matches the invoice.
    expect(paid.lifecycle.paymentStatus).toBe("paid")
    expect(paid.lifecycle.paymentEvidence).toBe("payment_secret")
    expect(isBuyerOrderPaid(paid.buyerView)).toBe(true)
    expect(paid.buyerView.paymentEvidence).toBe("payment_secret")
    expect(getPaymentEvidenceLabel(paid.buyerView.paymentEvidence!)).toBe(
      "Paid: the payment secret matches the invoice"
    )
  })

  it("a wallet that returns a wrong value: no secret is sent, the merchant gets a report to check, and the buyer's paid names no evidence", async () => {
    const paid = await buyerPays(() => WRONG_PREIMAGE)

    if (paid.proof.type !== "payment_proof") throw new Error("not a proof")
    expect(paid.proof.payload.preimage).toBeUndefined()
    expect(paid.proof.payload.verification?.state).toBe(
      "needs_merchant_verification"
    )
    expect(isPaymentProofEvidenceMessage(paid.proof)).toBe(false)
    expect(isExternalPaymentReportMessage(paid.proof)).toBe(true)

    const state = getMerchantConversationState(paid.conversation)
    expect(state.paymentReported).toBe(true)
    expect(isMerchantOrderPaid(state)).toBe(false)

    expect(paid.lifecycle.paymentStatus).toBe("paid")
    expect(paid.lifecycle.paymentEvidence).toBeUndefined()
    expect(paid.buyerView.paymentEvidence).toBeUndefined()
  })
})

describe("the merchant side checks the secret against the invoice", () => {
  const proof = (invoice: string, preimage: string) => {
    const parsed = parseOrderMessageRumorEvent({
      id: "3".padStart(64, "0"),
      pubkey: "a".repeat(64),
      created_at: 1_700_000_000,
      kind: 16,
      tags: [
        ["p", "b".repeat(64)],
        ["type", "payment_proof"],
        ["order", "order-1"],
      ],
      content: JSON.stringify({
        invoice,
        preimage,
        verification: { state: "buyer_evidence_received", checks: [] },
      }),
    } as never)
    if (parsed.type !== "payment_proof") throw new Error("not a proof")
    return parsed.payload
  }
  const invoice = invoiceFixture(91)
  const otherInvoice = invoiceFixture(92)

  it("the invoice's own secret is evidence", () => {
    expect(
      hasPaymentProofEvidence(proof(invoice, realPreimages.get(invoice)!))
    ).toBe(true)
  })

  it("a wrong secret, another invoice's secret, or a value that is not a secret is not evidence", () => {
    for (const value of [
      WRONG_PREIMAGE,
      realPreimages.get(otherInvoice)!,
      "88e037df-c985-4870-8c06-218bd785de42",
      "anything",
    ]) {
      expect(hasPaymentProofEvidence(proof(invoice, value))).toBe(false)
    }
  })

  it("a secret with something that is not an invoice is not evidence", () => {
    expect(
      hasPaymentProofEvidence(
        proof("lnbc1invoice", realPreimages.get(invoice)!)
      )
    ).toBe(false)
  })
})
