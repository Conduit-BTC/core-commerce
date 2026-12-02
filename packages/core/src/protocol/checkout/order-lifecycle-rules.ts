// Buyer order payment lifecycle rules: guest-data retention, phase derivation, payment admission and replacement rules, lease constants, and the input and result shapes of the lifecycle store.

import type {
  OrderCheckoutMode,
  OrderLifecycle,
  OrderLifecyclePhase,
  OrderPaymentTarget,
  OrderPublicZapSigner,
} from "./model"
import type { SelectedProfileContext } from "../identity/profile-frontier"
import type { ParsedOrderMessage } from "../orders/order-message"
import { getEffectiveMerchantOrderStatus } from "../orders/order-status"
import { extractOrderSummary } from "../orders/order-summary"
import {
  ORDER_PAYMENT_CLAIM_LEASE_MS,
  ORDER_PROOF_DELIVERY_CLAIM_LEASE_MS,
} from "../limits"

export const GUEST_ORDER_LOCAL_RETENTION_MS = 24 * 60 * 60 * 1_000
export const MAX_PRIOR_EXPIRED_MANUAL_INVOICES = 32

export function isGuestOrderDataExpired(
  lifecycle: Pick<
    OrderLifecycle,
    "buyerIdentityKind" | "createdAt" | "guestSessionExpiresAt"
  >,
  nowMs = Date.now(),
  retentionMs = GUEST_ORDER_LOCAL_RETENTION_MS
): boolean {
  if (lifecycle.buyerIdentityKind !== "guest_ephemeral") return false
  const deadline = lifecycle.guestSessionExpiresAt
  if (
    deadline !== undefined &&
    (!Number.isSafeInteger(deadline) ||
      !Number.isSafeInteger(lifecycle.createdAt) ||
      deadline <= lifecycle.createdAt ||
      deadline > lifecycle.createdAt + GUEST_ORDER_LOCAL_RETENTION_MS)
  ) {
    return true
  }
  return (
    lifecycle.createdAt <= nowMs - retentionMs ||
    (deadline !== undefined && nowMs >= deadline)
  )
}

export function getOrderPublicZapSigner(
  mode: OrderCheckoutMode
): OrderPublicZapSigner | null {
  if (mode === "anonymous_public_zap") return "anon"
  if (mode === "public_zap_as_shopper" || mode === "public_zap") {
    return "shopper"
  }
  return null
}

/**
 * Derive the coarse list-filtering bucket from the granular status fields.
 *
 * `failed` only when the order could not progress and no funds moved; once
 * payment has moved we treat the order as in progress (a proof-delivery hiccup
 * is recoverable and the merchant can still reconcile via the zap receipt).
 */
export function deriveOrderLifecyclePhase(
  lifecycle: Pick<
    OrderLifecycle,
    | "orderDeliveryStatus"
    | "invoiceStatus"
    | "paymentStatus"
    | "proofDeliveryStatus"
  > & { phase?: OrderLifecyclePhase }
): OrderLifecyclePhase {
  // A merchant-driven cancellation is sticky once set explicitly.
  if (lifecycle.phase === "cancelled") return "cancelled"
  if (lifecycle.phase === "completed") return "completed"

  if (lifecycle.orderDeliveryStatus === "failed") return "failed"

  if (lifecycle.paymentStatus === "paid") return "in_progress"

  // A definite failure moved no funds, whether or not the order was delivered
  // (it read "in_progress" on a delivered order before).
  if (lifecycle.paymentStatus === "failed") return "failed"

  if (
    lifecycle.paymentStatus === "paying" ||
    lifecycle.invoiceStatus === "requesting" ||
    lifecycle.invoiceStatus === "received" ||
    lifecycle.orderDeliveryStatus === "sent"
  ) {
    return "in_progress"
  }

  return "pending"
}

export type OrderPaymentClaimInput = {
  orderId: string
  paymentClaimId: string
  buyerPubkey: string
  merchantPubkey: string
  merchantLightningAddress: string | null
  checkoutMode: OrderCheckoutMode
  zapContent: string
  totalSats: number
  totalMsats: number
  items: Array<{ productAddress: string; quantity: number }>
  paymentTarget: OrderPaymentTarget
}

export type OrderPaymentClaimResult =
  | {
      status: "claimed"
      lifecycle: OrderLifecycle
      /** Exact transaction snapshot to restore after a definite pre-submit veto. */
      preclaimLifecycle?: OrderLifecycle
    }
  | { status: "missing"; lifecycle: null }
  | { status: "invoice_history_limit"; lifecycle: OrderLifecycle }
  | {
      status: "snapshot_mismatch" | "unsafe_state"
      lifecycle: OrderLifecycle
    }

export type OrderPaymentPreparationFailureResult =
  | { status: "recorded"; lifecycle: OrderLifecycle }
  | Exclude<OrderPaymentClaimResult, { status: "claimed" }>

export type ClaimedOrderLifecyclePatchResult =
  | { status: "patched"; lifecycle: OrderLifecycle }
  | { status: "missing"; lifecycle: null }
  | { status: "claim_mismatch"; lifecycle: OrderLifecycle }

export type ObservedOrderPaymentReceiptResult =
  | {
      status: "recorded"
      lifecycle: OrderLifecycle
      proofDeliveryClaimed: boolean
    }
  | { status: "missing"; lifecycle: null }
  | {
      status: "request_mismatch" | "receipt_mismatch"
      lifecycle: OrderLifecycle
    }

export type OrderPaymentReceiptTimeoutResult =
  | { status: "recorded" | "preserved"; lifecycle: OrderLifecycle }
  | { status: "missing"; lifecycle: null }
  | { status: "request_mismatch"; lifecycle: OrderLifecycle }

export type OrderPaymentProofDeliveryResult =
  | { status: "recorded" | "preserved"; lifecycle: OrderLifecycle }
  | { status: "claim_mismatch"; lifecycle: OrderLifecycle }
  | { status: "missing"; lifecycle: null }

export type OrderPaymentProofDeliveryClaimResult =
  | { status: "claimed" | "preserved"; lifecycle: OrderLifecycle }
  | { status: "missing"; lifecycle: null }

export type OrderPaymentWalletSuccessRecoveryInput = {
  proofDeliveryStatus: "pending" | "retry_needed" | "sent"
  proofDeliveryClaimId?: string
  invoice: string
  paymentHash?: string
  preimage: string
  feeMsats?: number
  zapRequestId?: string
}

export type ExternalOrderPaymentProofClaimResult =
  | { status: "claimed" | "preserved"; lifecycle: OrderLifecycle }
  | { status: "missing"; lifecycle: null }

export type MerchantInvoicePaymentBindingResult =
  | { status: "bound" | "preserved"; lifecycle: OrderLifecycle }
  | { status: "missing"; lifecycle: null }

export type MerchantInvoiceReopenEvidence = {
  cancellationEventId: string
  messages: readonly ParsedOrderMessage[]
}

export type ProjectedMerchantInvoiceClaim = {
  buyerPubkey: string
  merchantPubkey: string
  totalMsats: number
  invoice: string
  paymentHash: string
  expiresAt: number
  reopenEvidence?: MerchantInvoiceReopenEvidence
}

export type ExternalOrderPaymentProofClaimOptions = {
  merchantInvoice?: ProjectedMerchantInvoiceClaim
  priorExpiredManualInvoice?: {
    invoice: string
    paymentHash: string
    expiresAt: number
  }
  nowMs?: number
  /** Recheck current action authority after reading storage, before claiming. */
  authorizeClaim?: (lifecycle: OrderLifecycle) => boolean
}

/** Recheck exact participant-bound correction evidence at a payment boundary. */
export function hasEffectiveMerchantInvoiceReopenEvidence(
  lifecycle: Pick<OrderLifecycle, "orderId" | "buyerPubkey" | "merchantPubkey">,
  evidence: MerchantInvoiceReopenEvidence | undefined
): boolean {
  if (!evidence || !/^[0-9a-f]{64}$/.test(evidence.cancellationEventId)) {
    return false
  }

  const exactOrderMessages = evidence.messages.filter(
    (message) => message.orderId === lifecycle.orderId
  )
  const participants = {
    buyerPubkey: lifecycle.buyerPubkey,
    merchantPubkey: lifecycle.merchantPubkey,
  }
  const projection = getEffectiveMerchantOrderStatus(
    exactOrderMessages,
    participants
  )
  const summary = extractOrderSummary(exactOrderMessages, participants)
  return (
    projection.reopenedCancellationId === evidence.cancellationEventId &&
    projection.knownStatus !== null &&
    projection.knownStatus !== "cancelled" &&
    projection.knownStatus !== "refund_requested" &&
    !summary.paymentConfirmed &&
    !summary.shippingUpdateReceived
  )
}

export type InterruptedOrderPaymentReconciliation =
  | { status: "recovered_before_payment"; lifecycle: OrderLifecycle }
  | { status: "restored_paid"; lifecycle: OrderLifecycle }
  | { status: "marked_ambiguous"; lifecycle: OrderLifecycle }
  | { status: "not_interrupted"; lifecycle: OrderLifecycle }
  | { status: "claim_mismatch"; lifecycle: OrderLifecycle }
  | { status: "claim_active"; lifecycle: OrderLifecycle }
  | { status: "missing"; lifecycle: null }

export type LegacyInterruptedOrderPaymentReconciliation =
  | { status: "recovered_before_payment"; lifecycle: OrderLifecycle }
  | { status: "restored_paid"; lifecycle: OrderLifecycle }
  | { status: "marked_ambiguous"; lifecycle: OrderLifecycle }
  | { status: "not_legacy_interrupted"; lifecycle: OrderLifecycle }
  | { status: "not_stale"; lifecycle: OrderLifecycle }
  | { status: "missing"; lifecycle: null }

export type InterruptedOrderProofDeliveryReconciliation =
  | { status: "recovered"; lifecycle: OrderLifecycle }
  | {
      status: "claim_active" | "claim_mismatch" | "not_interrupted"
      lifecycle: OrderLifecycle
    }
  | { status: "missing"; lifecycle: null }

export { ORDER_PAYMENT_CLAIM_LEASE_MS, ORDER_PROOF_DELIVERY_CLAIM_LEASE_MS }
export const LEGACY_ORDER_PAYMENT_RECOVERY_GRACE_MS = 5 * 60_000

/**
 * When a payment claim's lease ends. A claim saved without a lease (by older
 * code, or a write outside the claim helpers) lasts one lease from the
 * record's last write, rather than counting as already expired.
 */
export function getOrderPaymentClaimLeaseExpiresAt(
  lifecycle: Pick<OrderLifecycle, "paymentClaimLeaseExpiresAt" | "updatedAt">
): number {
  return typeof lifecycle.paymentClaimLeaseExpiresAt === "number"
    ? lifecycle.paymentClaimLeaseExpiresAt
    : lifecycle.updatedAt + ORDER_PAYMENT_CLAIM_LEASE_MS
}

export const ORDER_PAYMENT_INTERRUPTED_BEFORE_WALLET_ERROR =
  "Payment setup was interrupted before a wallet request was sent."
export const ORDER_PAYMENT_INTERRUPTED_AFTER_WALLET_ERROR =
  "Payment was interrupted after the invoice reached a wallet. Check that wallet before trying another payment path."

function canonicalPaymentItems(
  items: Array<{ productAddress: string; quantity: number }>
): string {
  return JSON.stringify(
    [...items].sort((left, right) =>
      left.productAddress === right.productAddress
        ? left.quantity - right.quantity
        : left.productAddress.localeCompare(right.productAddress)
    )
  )
}

function checkoutModesMatchForPayment(
  lifecycle: OrderLifecycle,
  requestedMode: OrderCheckoutMode
): boolean {
  const storedSigner =
    lifecycle.publicZapSigner ?? getOrderPublicZapSigner(lifecycle.checkoutMode)
  const requestedSigner = getOrderPublicZapSigner(requestedMode)
  if (storedSigner || requestedSigner) return storedSigner === requestedSigner
  return (
    requestedMode === "private_checkout" &&
    (lifecycle.checkoutMode === "private_checkout" ||
      lifecycle.checkoutMode === "external_wallet")
  )
}

export function paymentClaimMatchesLifecycle(
  lifecycle: OrderLifecycle,
  input: OrderPaymentClaimInput
): boolean {
  return (
    paymentClaimIdentityMatchesLifecycle(lifecycle, input) &&
    checkoutModesMatchForPayment(lifecycle, input.checkoutMode) &&
    (lifecycle.zapContent ?? "") === input.zapContent
  )
}

export function paymentClaimIdentityMatchesLifecycle(
  lifecycle: OrderLifecycle,
  input: OrderPaymentClaimInput
): boolean {
  return (
    lifecycle.orderId === input.orderId &&
    lifecycle.buyerPubkey === input.buyerPubkey &&
    lifecycle.merchantPubkey === input.merchantPubkey &&
    (lifecycle.merchantLightningAddress ?? null) ===
      input.merchantLightningAddress &&
    lifecycle.totalSats === input.totalSats &&
    lifecycle.totalMsats === input.totalMsats &&
    paymentTargetsEqual(lifecycle.paymentTarget, input.paymentTarget) &&
    canonicalPaymentItems(
      lifecycle.items.map((item) => ({
        productAddress: item.productId,
        quantity: item.quantity,
      }))
    ) === canonicalPaymentItems(input.items)
  )
}

export function paymentTargetsEqual(
  stored: OrderPaymentTarget | undefined,
  requested: OrderPaymentTarget
): boolean {
  if (!stored || stored.type !== requested.type) return false
  if (stored.type !== "wallet" || requested.type !== "wallet") return true
  return (
    stored.walletId === requested.walletId &&
    stored.providerId === requested.providerId
  )
}

function canStartOrReplaceOrderPayment(lifecycle: OrderLifecycle): boolean {
  if (
    lifecycle.orderDeliveryStatus !== "sent" ||
    lifecycle.phase === "completed" ||
    lifecycle.phase === "cancelled"
  ) {
    return false
  }
  return (
    (lifecycle.paymentStatus === "not_started" &&
      lifecycle.invoiceStatus === "not_requested") ||
    lifecycle.paymentStatus === "failed"
  )
}

export function getOrderLifecyclePaymentAdmission(
  lifecycle: OrderLifecycle | undefined,
  input: OrderPaymentClaimInput
): "admissible" | "missing" | "snapshot_mismatch" | "unsafe_state" {
  if (!lifecycle) return "missing"
  if (lifecycle.paymentClaimId) return "unsafe_state"
  if (!paymentClaimMatchesLifecycle(lifecycle, input)) {
    return "snapshot_mismatch"
  }
  return canStartOrReplaceOrderPayment(lifecycle)
    ? "admissible"
    : "unsafe_state"
}

export function getOrderPaymentAddressReplacementAdmission(
  lifecycle: OrderLifecycle | undefined
): "replaceable" | "missing" | "unsafe_state" {
  if (!lifecycle) return "missing"
  if (
    lifecycle.orderDeliveryStatus !== "sent" ||
    lifecycle.phase === "completed" ||
    lifecycle.phase === "cancelled" ||
    lifecycle.completedAt !== undefined ||
    lifecycle.checkoutMode === "pay_later" ||
    lifecycle.paymentStatus !== "failed" ||
    lifecycle.invoiceStatus !== "failed" ||
    lifecycle.proofDeliveryStatus !== "not_started" ||
    lifecycle.zapReceiptStatus !== "not_applicable" ||
    lifecycle.paymentClaimId ||
    lifecycle.proofDeliveryClaimId ||
    lifecycle.invoice ||
    lifecycle.paymentHash ||
    lifecycle.preimage ||
    lifecycle.feeMsats !== undefined ||
    lifecycle.zapReceiptId ||
    lifecycle.invoiceExpiresAt !== undefined ||
    lifecycle.zapReceiptObservationDeadline !== undefined
  ) {
    return "unsafe_state"
  }
  return "replaceable"
}

type OrderPaymentTargetReplacementAdmission =
  "replaceable" | "missing" | "unsafe_state"

export function getOrderPaymentTargetReplacementAdmission(
  lifecycle: OrderLifecycle | undefined
): OrderPaymentTargetReplacementAdmission {
  if (!lifecycle) return "missing"
  // A claim in another document may be paying with the current target and
  // its attempt token, whatever the status reads.
  if (lifecycle.paymentClaimId) return "unsafe_state"
  return canStartOrReplaceOrderPayment(lifecycle)
    ? "replaceable"
    : "unsafe_state"
}

export type ReplaceOrderPaymentTargetResult =
  | { status: "updated"; lifecycle: OrderLifecycle }
  | { status: "missing"; lifecycle: null }
  | { status: "unsafe_state"; lifecycle: OrderLifecycle }

export type ClaimedOrderLifecyclePaymentAuthorityFenceResult =
  | {
      status: "fenced"
      lifecycle: OrderLifecycle
      selectedProfileContext: SelectedProfileContext
    }
  | { status: "missing"; lifecycle: null }
  | { status: "claim_mismatch"; lifecycle: OrderLifecycle }

/**
 * Bounded migration for payment rows created before durable claim tokens were
 * introduced. Only stale states that the previous payment service could leave
 * mid-flight are eligible; current claimed rows use renewable leases above.
 */
export function isLegacyInterruptedOrderPayment(
  lifecycle: Pick<
    OrderLifecycle,
    | "paymentStatus"
    | "invoiceStatus"
    | "proofDeliveryStatus"
    | "proofDeliveryClaimId"
  >
): boolean {
  return (
    (lifecycle.paymentStatus === "paying" &&
      (lifecycle.invoiceStatus === "requesting" ||
        lifecycle.invoiceStatus === "received")) ||
    (lifecycle.paymentStatus === "paid" &&
      lifecycle.proofDeliveryStatus === "pending" &&
      !lifecycle.proofDeliveryClaimId)
  )
}
