import {
  decodeLightningInvoiceAmount,
  decodeLightningInvoicePaymentHash,
  isValidLud16Address,
} from "../checkout/lightning-invoice"
import type { MerchantConversationSummary } from "./order-conversation-summary"
import {
  getMerchantConversationCommunication,
  getMerchantConversationQueue,
  getMerchantConversationState,
} from "./merchant-order-phase"
import type { OrderSchema } from "./order-schema"

export type MerchantNwcAddressStatus =
  "match" | "mismatch" | "unconfirmed" | "missing_profile"

export interface MerchantPaymentVerificationCandidate {
  orderId: string
  buyerPubkey: string
  evidenceMessageId: string
  invoice: string
  paymentHash?: string
  expectedAmountMsats: number
  orderCreatedAt: number
  delivery: "buyer_and_self" | "self_only"
  /** The buyer's order, which the check accepts first when it is not yet accepted. */
  order: OrderSchema
  /** The order is accepted (as Confirm payment reads it): paid is published alone. */
  accepted: boolean
}

/** A settled payment the check left for the seller: acceptance refused its order. */
export interface MerchantPaymentRefusal {
  orderId: string
  reason: string
  /** The check's inputs when it refused (the seller's rate); a change retries the order. */
  inputs: string
}

export type MerchantPaymentVerificationResult = {
  checked: number
  verified: number
  lookupFailures: number
  /** One per paid update that could not be sent; each is retried next pass. */
  publishErrors: unknown[]
  /** Orders left for the seller this pass, remembered or new. */
  refused: MerchantPaymentRefusal[]
}

/** The run's one sentence about settled payments left for the seller, or null. */
export function describeMerchantPaymentRefusals(
  refused: readonly MerchantPaymentRefusal[]
): string | null {
  const [first] = refused
  if (!first) return null
  if (refused.length > 1)
    return `${refused.length} settled payments were left for you to confirm in Orders: their orders could not be accepted.`
  const reason = first.reason.trim().replace(/\.?$/, ".")
  return `A settled payment was left for you to confirm in Orders: ${reason}`
}

/** A Lightning address trimmed and lower-cased, or null when it is not valid. */
export function normalizeLud16(
  value: string | null | undefined
): string | null {
  const normalized = value?.trim().toLowerCase() ?? ""
  return normalized && isValidLud16Address(normalized) ? normalized : null
}

export function getMerchantNwcAddressStatus({
  profileLud16,
  connectionLud16,
  walletLud16,
}: {
  profileLud16: string | null | undefined
  connectionLud16: string | null | undefined
  walletLud16: string | null | undefined
}): MerchantNwcAddressStatus {
  const profile = normalizeLud16(profileLud16)
  if (!profile) return "missing_profile"

  const reported = [connectionLud16, walletLud16]
    .map(normalizeLud16)
    .filter((value): value is string => !!value)
  if (reported.some((value) => value !== profile)) return "mismatch"
  return reported.length > 0 ? "match" : "unconfirmed"
}

function findCandidate(
  conversation: MerchantConversationSummary
): MerchantPaymentVerificationCandidate | null {
  if (
    !["verify_payment", "unpaid_review"].includes(
      getMerchantConversationQueue(conversation)
    )
  ) {
    return null
  }

  // Only this order's messages: a proof or invoice from another order must
  // never confirm this one.
  const messages = (conversation.messages ?? []).filter(
    (message) => message.orderId === conversation.orderId
  )
  const order = messages.find(
    (message) =>
      message.type === "order" &&
      message.payload.id === conversation.orderId &&
      message.senderPubkey === conversation.buyerPubkey &&
      message.recipientPubkey === conversation.merchantPubkey
  )
  if (order?.type !== "order") return null

  const evidence = [...messages]
    .reverse()
    .find(
      (message) =>
        message.type === "payment_proof" &&
        message.senderPubkey === conversation.buyerPubkey &&
        message.recipientPubkey === conversation.merchantPubkey &&
        !!message.payload.invoice &&
        message.payload.verification?.state !== "verification_failed" &&
        message.payload.verification?.state !== "disputed"
    )
  const merchantInvoice = [...messages]
    .reverse()
    .find(
      (message) =>
        message.type === "payment_request" &&
        message.senderPubkey === conversation.merchantPubkey &&
        message.recipientPubkey === conversation.buyerPubkey
    )
  const proofInvoice =
    evidence?.type === "payment_proof"
      ? evidence.payload.invoice?.trim()
      : undefined
  const matchingMerchantInvoice = proofInvoice
    ? [...messages]
        .reverse()
        .find(
          (message) =>
            message.type === "payment_request" &&
            message.senderPubkey === conversation.merchantPubkey &&
            message.recipientPubkey === conversation.buyerPubkey &&
            message.payload.invoice.trim().toLowerCase() ===
              proofInvoice.toLowerCase()
        )
    : merchantInvoice
  // A buyer report cannot replace a merchant-issued invoice or its destination.
  // An older exact request retains its original invoice after later edits.
  if (merchantInvoice && proofInvoice && !matchingMerchantInvoice) return null
  const invoice =
    matchingMerchantInvoice?.type === "payment_request"
      ? matchingMerchantInvoice.payload.invoice.trim()
      : (proofInvoice ?? "")
  if (!invoice) return null
  const decoded = decodeLightningInvoiceAmount(invoice)
  const paymentHash = decodeLightningInvoicePaymentHash(invoice)
  if (decoded.msats === null || decoded.msats <= 0 || !paymentHash) return null
  if (
    evidence?.type === "payment_proof" &&
    evidence.payload.paymentHash &&
    evidence.payload.paymentHash.trim().toLowerCase() !== paymentHash
  )
    return null
  const matchesMerchantInvoice =
    matchingMerchantInvoice?.type === "payment_request"
  const orderCurrency = order.payload.currency.trim().toUpperCase()
  const matchesSatsOrder =
    (orderCurrency === "SAT" || orderCurrency === "SATS") &&
    order.payload.subtotal * 1000 === decoded.msats

  // Fiat conversion is time-sensitive. Only automate it when the merchant
  // authored the exact invoice; otherwise leave the report for manual review.
  if (!matchesMerchantInvoice && !matchesSatsOrder) return null

  return {
    orderId: conversation.orderId,
    buyerPubkey: conversation.buyerPubkey,
    evidenceMessageId: evidence?.id ?? matchingMerchantInvoice!.id,
    invoice,
    paymentHash,
    expectedAmountMsats: decoded.msats,
    orderCreatedAt: order.payload.createdAt,
    delivery:
      getMerchantConversationCommunication(conversation) === "nostr_replyable"
        ? "buyer_and_self"
        : "self_only",
    order: order.payload,
    accepted: !!getMerchantConversationState(conversation).accepted,
  }
}

export function getMerchantPaymentVerificationCandidates(
  conversations: MerchantConversationSummary[]
): MerchantPaymentVerificationCandidate[] {
  const candidates = conversations.flatMap((conversation) => {
    const candidate = findCandidate(conversation)
    return candidate ? [candidate] : []
  })
  const invoiceOrders = new Map<string, Set<string>>()
  for (const conversation of conversations) {
    for (const message of conversation.messages ?? []) {
      if (
        (message.type !== "payment_proof" &&
          message.type !== "payment_request") ||
        !message.payload.invoice
      ) {
        continue
      }
      const invoice = message.payload.invoice.trim().toLowerCase()
      const orders = invoiceOrders.get(invoice) ?? new Set<string>()
      orders.add(conversation.id)
      invoiceOrders.set(invoice, orders)
    }
  }

  return candidates.filter(
    (candidate) =>
      invoiceOrders.get(candidate.invoice.toLowerCase())?.size === 1
  )
}
