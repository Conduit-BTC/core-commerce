import { decodeLightningInvoicePaymentHash } from "../../protocol/checkout/lightning-invoice"
import type { NwcLookupInvoiceResult } from "../../wallets/nwc/nwc"
import type {
  MerchantPaymentVerificationCandidate,
  MerchantPaymentVerificationResult,
} from "../../protocol/orders/merchant-payment-verification"
import {
  publishMerchantOrderMessage,
  type PublishMerchantOrderMessageResult,
} from "./merchant-order-publish"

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

export async function verifyMerchantPaymentCandidates({
  candidates,
  confirmedEvidence,
  lookupInvoice,
  publishConfirmation,
}: {
  candidates: MerchantPaymentVerificationCandidate[]
  confirmedEvidence: Set<string>
  lookupInvoice: (
    candidate: MerchantPaymentVerificationCandidate
  ) => Promise<NwcLookupInvoiceResult>
  publishConfirmation: (
    candidate: MerchantPaymentVerificationCandidate
  ) => Promise<void>
}): Promise<MerchantPaymentVerificationResult> {
  const pendingCandidates = candidates.filter(
    (candidate) =>
      !confirmedEvidence.has(getMerchantPaymentEvidenceKey(candidate))
  )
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
  for (const match of matches) {
    if (paymentHashCounts.get(match.paymentHash) !== 1) continue
    try {
      await publishConfirmation(match.candidate)
    } catch (error) {
      // One order's failed publish must not hold back the others. It stays
      // out of confirmedEvidence, so the next pass tries it again.
      publishErrors.push(error)
      continue
    }
    confirmedEvidence.add(getMerchantPaymentEvidenceKey(match.candidate))
    verified += 1
  }

  return { checked, verified, lookupFailures, publishErrors }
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
