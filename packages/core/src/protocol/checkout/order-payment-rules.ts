import {
  getOrderPublicZapSigner,
  isGuestOrderDataExpired,
} from "./order-lifecycle-rules"
import type { OrderLifecycle } from "./model"
import {
  decodeLightningInvoiceMetadata,
  isLightningPaymentPreimageForInvoice,
} from "./lightning-invoice"
import type { CheckoutPaymentStage } from "./checkout-payment"

/**
 * The buyer record's evidence for a wallet's value, recorded in the same
 * write as the value: a payment secret only when it hashes to the invoice's
 * payment hash, otherwise none.
 */
export function getPaymentSecretEvidence(
  invoice: string | undefined,
  preimage: string | undefined
): "payment_secret" | undefined {
  return invoice &&
    preimage &&
    isLightningPaymentPreimageForInvoice(invoice, preimage)
    ? "payment_secret"
    : undefined
}

/**
 * The value and evidence a recovery writes from a saved payment attempt. A
 * value that checks is recorded with `payment_secret`; otherwise a checked
 * value the record already holds for the same invoice is kept, so a
 * receipt-only or unchecked attempt never empties it.
 */
export function getRecoveredPaymentSecret(
  record: Pick<OrderLifecycle, "invoice" | "preimage" | "paymentEvidence">,
  invoice: string | undefined,
  preimage: string | undefined
): Pick<OrderLifecycle, "preimage" | "paymentEvidence"> {
  const paymentEvidence = getPaymentSecretEvidence(invoice, preimage)
  if (
    !paymentEvidence &&
    record.paymentEvidence === "payment_secret" &&
    record.invoice === invoice
  )
    return { preimage: record.preimage, paymentEvidence: "payment_secret" }
  return { preimage, paymentEvidence }
}

function getLifecyclePaymentProofAction(
  lifecycle: Pick<OrderLifecycle, "checkoutMode" | "publicZapSigner">
): "zap" | "private_checkout" {
  const publicZapSigner =
    lifecycle.publicZapSigner ?? getOrderPublicZapSigner(lifecycle.checkoutMode)
  return publicZapSigner ? "zap" : "private_checkout"
}

/**
 * Build a payment-proof content payload directly (matches the permissive
 * `paymentProofMessageSchema` the merchant parses). Used by the resend and
 * external-wallet paths, where a preimage may be absent and the verified
 * builder (which requires one) does not apply.
 */
export function buildProofContentJson(input: {
  orderId: string
  action: "zap" | "private_checkout" | "external_invoice"
  amountSats: number
  amountMsats: number
  invoice: string
  preimage?: string
  paymentHash?: string
  feeMsats?: number
  zapRequestId?: string
  zapReceiptId?: string
  source: string
  note: string
  verificationState?:
    "buyer_evidence_received" | "needs_merchant_verification" | "verified"
}): string {
  // A wallet can report success with a value that is not the invoice's
  // preimage. Only a value that hashes to the invoice's payment hash is sent
  // as proof; anything else is left out and the merchant is told to verify.
  const preimage =
    input.preimage &&
    isLightningPaymentPreimageForInvoice(input.invoice, input.preimage)
      ? input.preimage
      : undefined
  const verificationState =
    input.preimage && !preimage && input.verificationState !== "verified"
      ? "needs_merchant_verification"
      : (input.verificationState ?? "buyer_evidence_received")
  return JSON.stringify({
    version: 1,
    orderId: input.orderId,
    rail: "lightning",
    action: input.action,
    amount: input.amountSats,
    amountMsats: input.amountMsats,
    currency: "SATS",
    invoice: input.invoice,
    ...(preimage ? { preimage } : {}),
    ...(input.paymentHash ? { paymentHash: input.paymentHash } : {}),
    ...(typeof input.feeMsats === "number" ? { feeMsats: input.feeMsats } : {}),
    ...(input.zapRequestId ? { zapRequestId: input.zapRequestId } : {}),
    ...(input.zapReceiptId ? { zapReceiptId: input.zapReceiptId } : {}),
    source: input.source,
    proofDeliveryStatus: "pending",
    verification: {
      state: verificationState,
      checks: [],
    },
    note: input.note,
  })
}

export function buildLifecyclePaymentProofContentJson(
  lifecycle: Pick<
    OrderLifecycle,
    | "orderId"
    | "checkoutMode"
    | "publicZapSigner"
    | "totalSats"
    | "totalMsats"
    | "invoice"
    | "preimage"
    | "paymentHash"
    | "feeMsats"
    | "zapRequestId"
    | "zapReceiptId"
  >,
  input: {
    source: string
    note: string
    action?: "zap" | "private_checkout" | "external_invoice"
    verificationState?:
      "buyer_evidence_received" | "needs_merchant_verification" | "verified"
  }
): string {
  return buildProofContentJson({
    orderId: lifecycle.orderId,
    action: input.action ?? getLifecyclePaymentProofAction(lifecycle),
    amountSats: lifecycle.totalSats,
    amountMsats: lifecycle.totalMsats,
    invoice: lifecycle.invoice ?? "",
    preimage: lifecycle.preimage,
    paymentHash: lifecycle.paymentHash,
    feeMsats: lifecycle.feeMsats,
    zapRequestId: lifecycle.zapRequestId,
    zapReceiptId: lifecycle.zapReceiptId,
    source: input.source,
    note: input.note,
    verificationState: input.verificationState,
  })
}

export function buildLifecycleResendProofContentJson(
  lifecycle: Parameters<typeof buildLifecyclePaymentProofContentJson>[0]
): string {
  const isExternalWalletReport = lifecycle.checkoutMode === "external_wallet"
  const isReceiptLinkedZap = !!(
    lifecycle.zapRequestId && lifecycle.zapReceiptId
  )

  return buildLifecyclePaymentProofContentJson(lifecycle, {
    ...(isReceiptLinkedZap
      ? {
          action: "zap" as const,
          source: "external",
          verificationState: "verified" as const,
          note: `Public zap receipt observed for order ${lifecycle.orderId}`,
        }
      : isExternalWalletReport
        ? {
            action: "external_invoice" as const,
            source: "external",
            verificationState: "needs_merchant_verification" as const,
            note: `External wallet payment for order ${lifecycle.orderId}`,
          }
        : {
            source: "buyer",
            note: `Payment for order ${lifecycle.orderId}`,
          }),
  })
}

export interface OrderPaymentRuntimeState {
  orderId: string
  running: boolean
  stage: CheckoutPaymentStage | null
  error: string | null
  lifecycle: OrderLifecycle | null
}

export interface OrderReceiptObservationOptions {
  mode?: "observe_and_deliver" | "observe_only"
  proofDeliveryBarrier?: Promise<unknown>
}

/**
 * An unclear payment's own invoice: the buyer may report a payment made to
 * it, before or after it expires, as a manual invoice's report is accepted
 * (owner rulings 2026-11-24).
 */
export function hasUnclearInvoice(
  lifecycle: Pick<OrderLifecycle, "paymentStatus" | "invoice">
): boolean {
  return lifecycle.paymentStatus === "ambiguous" && !!lifecycle.invoice
}

/**
 * An unclear payment's own invoice, still unexpired: offered to the buyer
 * for external payment.
 */
export function hasUnexpiredUnclearInvoice(
  lifecycle: Pick<OrderLifecycle, "paymentStatus" | "invoice">,
  nowSeconds = Math.floor(Date.now() / 1_000)
): boolean {
  if (!hasUnclearInvoice(lifecycle)) return false
  const expiresAt = decodeLightningInvoiceMetadata(lifecycle.invoice!).expiresAt
  return expiresAt !== null && expiresAt > nowSeconds
}

export function canSubmitExternalPaymentReport(
  lifecycle: OrderLifecycle | null | undefined
): lifecycle is OrderLifecycle {
  return (
    !!lifecycle &&
    !!lifecycle.invoice &&
    lifecycle.phase !== "completed" &&
    (lifecycle.paymentStatus === "manual_required" ||
      hasUnclearInvoice(lifecycle)) &&
    lifecycle.proofDeliveryStatus === "not_started"
  )
}

export type MerchantInvoicePaymentAction = {
  orderId: string
  messageId: string
  createdAt: number
  senderPubkey: string
  recipientPubkey: string
  invoice: string
}

export type MerchantInvoicePaymentValidation =
  | {
      ok: true
      invoice: string
      paymentHash: string
      expiresAt: number
    }
  | { ok: false; reason: string }

export function hasPublicReceiptContext(
  lifecycle: OrderLifecycle
): lifecycle is OrderLifecycle & {
  invoice: string
  zapRequestId: string
  zapRequestCreatedAt: number
  zapLnurl: string
  zapReceiptPubkey: string
  zapReceiptRelayUrls: string[]
  zapReceiptObservationDeadline: number
} {
  const publicZapSigner =
    lifecycle.publicZapSigner ?? getOrderPublicZapSigner(lifecycle.checkoutMode)
  return (
    (publicZapSigner === "anon" || publicZapSigner === "shopper") &&
    !!lifecycle.invoice &&
    !!lifecycle.zapRequestId &&
    Number.isSafeInteger(lifecycle.zapRequestCreatedAt) &&
    lifecycle.zapRequestCreatedAt! > 0 &&
    !!lifecycle.zapLnurl &&
    !!lifecycle.zapReceiptPubkey &&
    Array.isArray(lifecycle.zapReceiptRelayUrls) &&
    lifecycle.zapReceiptRelayUrls.length > 0 &&
    Number.isSafeInteger(lifecycle.zapReceiptObservationDeadline) &&
    lifecycle.zapReceiptObservationDeadline! > 0
  )
}

export function canObserveOrderPublicZapReceipt(
  lifecycle: OrderLifecycle,
  nowMs = Date.now()
): boolean {
  if (!hasPublicReceiptContext(lifecycle)) return false
  if (isGuestOrderDataExpired(lifecycle, nowMs)) return false
  if (
    lifecycle.zapReceiptStatus === "observed" &&
    lifecycle.proofDeliveryStatus === "sent"
  ) {
    return false
  }
  return (
    lifecycle.zapReceiptStatus === "waiting" ||
    lifecycle.zapReceiptStatus === "receipt_not_observed" ||
    lifecycle.zapReceiptStatus === "observed"
  )
}
