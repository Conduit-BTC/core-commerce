// Checkout types: payment attempts and the status vocabulary of the buyer
// payment lifecycle. Types only; db/ stores the record shapes declared here.

export interface StoredPaymentAttempt {
  id: string
  orderId: string
  buyerPubkey: string
  merchantPubkey: string
  amountMsats: number
  currency: "SATS"
  invoice?: string
  paymentHash?: string
  preimage?: string
  feeMsats?: number
  zapRequestId?: string
  zapReceiptId?: string
  proofDeliveryStatus: "pending" | "sent" | "retry_needed"
  createdAt: number
  updatedAt: number
}

/** How the buyer initiated payment for this order. */
export type OrderCheckoutMode =
  | "anonymous_public_zap"
  | "public_zap_as_shopper"
  | "public_zap"
  | "private_checkout"
  | "pay_later"
  | "external_wallet"

export type OrderPublicZapSigner = "anon" | "shopper"

export type OrderInvoiceStatus =
  "not_requested" | "requesting" | "received" | "manual_required" | "failed"

export type OrderPaymentStatus =
  "not_started" | "paying" | "paid" | "manual_required" | "failed" | "ambiguous"

export type OrderProofDeliveryStatus =
  "not_started" | "pending" | "sent" | "retry_needed" | "failed"

export type OrderZapReceiptStatus =
  | "not_applicable"
  | "waiting"
  | "observed"
  | "receipt_not_observed"
  | "timed_out"

/** Coarse bucket used for Orders list filtering (All/Pending/In progress/...). */
export type OrderLifecyclePhase =
  "pending" | "in_progress" | "completed" | "failed" | "cancelled"
