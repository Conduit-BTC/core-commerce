import { decodeLightningInvoicePaymentHash } from "../../protocol/checkout/lightning-invoice"
import { PrivateDeliveryAlreadyStagedError } from "../../protocol/messaging/private-message-delivery"
import type { NwcLookupInvoiceResult } from "../../wallets/nwc/nwc"
import type {
  MerchantPaymentRefusal,
  MerchantPaymentVerificationCandidate,
  MerchantPaymentVerificationResult,
} from "../../protocol/orders/merchant-payment-verification"
import type { OrderSchema } from "../../protocol/orders/order-schema"
import { getOrderPolicyShipping } from "../../protocol/orders/order-price-binding"
import type { PricingRateInput } from "../../protocol/pricing"
import { getProductsByIds } from "../catalog/commerce"
import { publishMerchantAcceptedInventory } from "./fulfilment/acceptance-publication"
import {
  createMerchantStockDecisionStore,
  type MerchantFulfilmentDependencies,
  type MerchantFulfilmentStores,
} from "./fulfilment/scope"
import {
  acceptMerchantOrderOnDevice,
  type MerchantOrderAcceptanceSession,
} from "./merchant-order-acceptance"
import {
  recordOrderPaid,
  runBackgroundOrderAction,
} from "./merchant-order-action"
import {
  publishMerchantOrderMessage,
  type PublishMerchantOrderMessageResult,
} from "./merchant-order-publish"

/**
 * Before the automatic check publishes paid for an order not yet accepted,
 * it accepts the order as Confirm payment does: the price check at the
 * seller's current rate (never the buyer's price), stock set aside once, the
 * accepted listing published; no `accepted` message. A listing publish that
 * cannot finish stays saved for "Retry acceptance publication". An order
 * whose shipping the seller's shipping policy does not price is left for the
 * seller. Returns why acceptance refused the order, or null once it is
 * accepted. Throws when the session changed, which is not a refusal.
 */
export async function acceptMerchantOrderForWalletPayment(
  input: MerchantOrderAcceptanceSession & {
    order: OrderSchema
    pricingRate: PricingRateInput
    decisions?: MerchantFulfilmentStores["decisions"]
  },
  deps: Pick<
    MerchantFulfilmentDependencies,
    "getProductsByIds" | "resumeAcceptedOrderPublication"
  > = {}
): Promise<string | null> {
  const session: MerchantOrderAcceptanceSession = {
    merchantPubkey: input.merchantPubkey,
    authenticatedPubkey: input.authenticatedPubkey,
    shouldContinue: input.shouldContinue,
  }
  // The buyer's shipping figure is not a price the seller set.
  const shipping = getOrderPolicyShipping(input.order)
  if (shipping.status === "unpriced") return shipping.reason
  try {
    // Every listing of the order, read as the Orders screen reads them, so a
    // newer revision is seen here too; acceptance reads none again.
    const { data } = await (deps.getProductsByIds ?? getProductsByIds)(
      [...new Set(input.order.items.map((item) => item.productId))],
      {
        includeMarketHidden: true,
        accountPubkey: input.merchantPubkey,
        authenticatedPubkey: input.authenticatedPubkey,
        shouldContinue: input.shouldContinue,
      }
    )
    await acceptMerchantOrderOnDevice({
      ...session,
      order: input.order,
      orderProducts: data,
      pricingRate: input.pricingRate,
      decisions: input.decisions ?? createMerchantStockDecisionStore(),
      getProductsByIds: async () => ({ data: [] }),
    })
  } catch (error) {
    if (!input.shouldContinue()) throw error
    return (
      (error instanceof Error && error.message) ||
      "The order could not be accepted."
    )
  }
  await publishMerchantAcceptedInventory({
    ...session,
    orderId: input.order.id,
    resume: deps.resumeAcceptedOrderPublication,
  })
  return null
}

/**
 * The paid status the automatic check publishes once the merchant's own
 * wallet reports the merchant's invoice settled.
 */
export async function publishMerchantWalletPaymentConfirmation(
  input: {
    merchantPubkey: string
    candidate: MerchantPaymentVerificationCandidate
    authenticatedPubkey: string | null
    shouldContinue: () => boolean
  },
  publish: typeof publishMerchantOrderMessage = publishMerchantOrderMessage
): Promise<PublishMerchantOrderMessageResult> {
  const { candidate } = input
  return await publish({
    merchantPubkey: input.merchantPubkey,
    buyerPubkey: candidate.buyerPubkey,
    orderId: candidate.orderId,
    type: "status_update",
    tags: [["status", "paid"]],
    payload: { status: "paid", evidence: "merchant_wallet" },
    paidInvoiceConfirmation: {
      invoice: candidate.invoice,
      amountMsats: candidate.expectedAmountMsats,
    },
    delivery: candidate.delivery,
    signerInteraction: "background_external",
    authenticatedPubkey: input.authenticatedPubkey,
    shouldContinue: input.shouldContinue,
  })
}

function getMerchantPaymentEvidenceKey(
  candidate: MerchantPaymentVerificationCandidate
): string {
  // A later buyer proof is new evidence for the same invoice, not a new
  // settlement. Keep confirmation suppression scoped to that exact intent.
  return JSON.stringify([
    candidate.orderId,
    candidate.buyerPubkey,
    candidate.invoice.trim().toLowerCase(),
    candidate.expectedAmountMsats,
  ])
}

/**
 * One pass: look up each candidate's invoice in the seller's wallet; for
 * each settled one, accept the order first when it is not yet accepted,
 * then publish paid. A refused order is left for the seller and remembered.
 */
export async function verifyMerchantPaymentCandidates({
  merchantPubkey,
  candidates,
  readAt,
  confirmedEvidence,
  refusedEvidence,
  refusalInputs,
  lookupInvoice,
  acceptOrder,
  publishConfirmation,
}: {
  merchantPubkey: string
  candidates: MerchantPaymentVerificationCandidate[]
  /** When the candidates' conversations were read. */
  readAt: number
  confirmedEvidence: Set<string>
  /** Refusals by evidence key, kept between passes. */
  refusedEvidence: Map<string, MerchantPaymentRefusal>
  /**
   * What a refusal depends on besides the order (the seller's rate). A
   * refused order is not tried again until this changes or it is accepted.
   */
  refusalInputs: string
  lookupInvoice: (
    candidate: MerchantPaymentVerificationCandidate
  ) => Promise<NwcLookupInvoiceResult>
  /** Accept an order not yet accepted: null, or why acceptance refused it. */
  acceptOrder: (
    candidate: MerchantPaymentVerificationCandidate
  ) => Promise<string | null>
  publishConfirmation: (
    candidate: MerchantPaymentVerificationCandidate
  ) => Promise<void>
}): Promise<MerchantPaymentVerificationResult> {
  const refused: MerchantPaymentRefusal[] = []
  const pendingCandidates = candidates.filter((candidate) => {
    const key = getMerchantPaymentEvidenceKey(candidate)
    if (confirmedEvidence.has(key)) return false
    const refusal = refusedEvidence.get(key)
    if (refusal && !candidate.accepted && refusal.inputs === refusalInputs) {
      refused.push(refusal)
      return false
    }
    return true
  })
  let checked = 0
  let verified = 0
  let lookupFailures = 0
  const matches: Array<{
    candidate: MerchantPaymentVerificationCandidate
    paymentHash: string
  }> = []

  for (const candidate of pendingCandidates) {
    try {
      const settlement = await lookupInvoice(candidate)
      checked += 1
      if (isNwcSettlementMatch(candidate, settlement)) {
        matches.push({
          candidate,
          paymentHash: settlement.paymentHash.toLowerCase(),
        })
      }
    } catch {
      lookupFailures += 1
    }
  }

  const paymentHashCounts = new Map<string, number>()
  for (const match of matches) {
    paymentHashCounts.set(
      match.paymentHash,
      (paymentHashCounts.get(match.paymentHash) ?? 0) + 1
    )
  }

  const publishErrors: unknown[] = []
  for (const { candidate, paymentHash } of matches) {
    if (paymentHashCounts.get(paymentHash) !== 1) continue
    const key = getMerchantPaymentEvidenceKey(candidate)
    const order = { merchantPubkey, orderId: candidate.orderId }
    let outcome: { value: string | null } | null
    try {
      // Left alone while the seller acts on the order in this tab; the next
      // pass reads it again.
      outcome = await runBackgroundOrderAction(order, readAt, async () => {
        const refusal = candidate.accepted ? null : await acceptOrder(candidate)
        if (refusal !== null) return refusal
        try {
          await publishConfirmation(candidate)
        } catch (error) {
          // The same paid update is already staged: another tab confirmed
          // this order at the same moment and sends it (owner decision C,
          // 2026-12-02). Counted as confirmed, with no second send.
          if (!(error instanceof PrivateDeliveryAlreadyStagedError)) throw error
        }
        recordOrderPaid(order)
        return null
      })
    } catch (error) {
      // One order's failed publish must not hold back the others. It stays
      // out of confirmedEvidence, so the next pass tries it again.
      publishErrors.push(error)
      continue
    }
    if (!outcome) continue
    if (outcome.value !== null) {
      const refusal = {
        orderId: candidate.orderId,
        reason: outcome.value,
        inputs: refusalInputs,
      }
      refusedEvidence.set(key, refusal)
      refused.push(refusal)
      continue
    }
    refusedEvidence.delete(key)
    confirmedEvidence.add(key)
    verified += 1
  }

  return { checked, verified, lookupFailures, publishErrors, refused }
}

function isNwcSettlementMatch(
  candidate: MerchantPaymentVerificationCandidate,
  settlement: NwcLookupInvoiceResult,
  now = Date.now()
): boolean {
  if (settlement.type !== "incoming" || settlement.state !== "settled") {
    return false
  }
  if (
    settlement.invoice.trim().toLowerCase() !== candidate.invoice.toLowerCase()
  ) {
    return false
  }
  if (settlement.amountMsats !== candidate.expectedAmountMsats) return false
  const invoiceHash = decodeLightningInvoicePaymentHash(candidate.invoice)
  if (!invoiceHash || settlement.paymentHash.toLowerCase() !== invoiceHash)
    return false
  if (
    candidate.paymentHash &&
    settlement.paymentHash.toLowerCase() !== candidate.paymentHash.toLowerCase()
  ) {
    return false
  }
  if (!settlement.settledAt) return false
  const settledAtMs = settlement.settledAt * 1000
  const clockToleranceMs = 5 * 60_000
  return (
    settledAtMs >= candidate.orderCreatedAt - clockToleranceMs &&
    settledAtMs <= now + clockToleranceMs
  )
}
