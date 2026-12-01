// Checkout types: payment attempts and the status vocabulary of the buyer
// payment lifecycle. Types only; db/ stores the record shapes declared here.

import type { CartPurchaseBatches } from "../cart/cart-repository-rules"
import type { ProductSpecification } from "../catalog/model"
import type {
  OrderAddressValidity,
  OrderBuyerIdentityKind,
  OrderDeliveryRoute,
  OrderDeliveryStatus,
  OrderGuestContact,
  OrderRelayDeliveryRecord,
  OrderShippingZoneEligibility,
  PaymentEvidenceKind,
} from "../orders/model"
import type { OrderItemFulfillmentSchema } from "../orders/order-schema"
import type { ShippingPolicyQuote } from "../shipping/shipping-policy-quote"
import type { ReceivingWalletBinding } from "./receiving-wallet-binding"
import type { WalletProviderId } from "./wallet-model"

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

/**
 * Device-local checkpoint for a merchant-created order invoice.
 *
 * The exact BOLT11 is saved before private delivery so a retry can reuse it
 * instead of minting another payable invoice. NWC credentials and global
 * relay-discovery state must never be persisted here.
 */
export interface StoredMerchantPendingInvoice {
  id: string
  merchantPubkey: string
  buyerPubkey: string
  orderId: string
  invoice: string
  amountMsats: number
  note?: string
  delivery: "buyer_and_self" | "self_only"
  source: "profile_lud16" | "webln" | "nwc" | "manual" | "mock" | "wallet"
  receivingWallet?: ReceivingWalletBinding
  invoiceExpiresAt: number
  deliveryState: "pending" | "sent"
  /** A semantic publish began; absent positive evidence, only exact-wrap recovery is safe. */
  deliveryAttempted?: boolean
  updatedAt: number
}

export interface StoredWalletCredential {
  walletId: string
  providerId: WalletProviderId
  credential: string
  createdAt: number
  updatedAt: number
}

/**
 * The buyer-selected local payment target for this order.
 *
 * This is an opaque device-local routing choice. It MUST NOT be included in the
 * merchant order, payment proof, logs, or telemetry.
 */
export type OrderPaymentTarget =
  | {
      type: "wallet"
      walletId: string
      providerId: WalletProviderId
    }
  | { type: "webln" }
  | { type: "manual" }

export interface OrderLifecycleItem {
  productId: string
  familyProductId?: string
  selectedSpecifications?: ProductSpecification[]
  /** Local product-title snapshot for buyer order display. Public listing data. */
  title?: string
  /** Fulfillment type at purchase time. Missing legacy values require shipping. */
  format?: "physical" | "digital"
  fulfillment?: OrderItemFulfillmentSchema
  quantity: number
  priceAtPurchase: number
  currency: string
  shippingPolicyQuote?: ShippingPolicyQuote
  shippingAllocatedCostSats?: number
  shippingCostSats?: number
  sourceShippingCost?: {
    amount: number
    currency: string
    normalizedCurrency: string
  }
  shippingOptionId?: string
  shippingOptionDTag?: string
  /** Signed listing shipping-rule snapshot used to guard payment retries. */
  shippingCountryRules?: Array<{
    code: string
    restrictTo: string[]
    exclude: string[]
  }>
  sourcePrice?: {
    amount: number
    currency: string
    normalizedCurrency: string
  }
}

/**
 * Durable buyer-side order lifecycle record (CND-122).
 *
 * Created at checkout *before* long async work so the Orders page can render an
 * active order immediately — before relay readback, before automatic payment
 * succeeds, and during manual/external-wallet payment. Relay-observed messages
 * enrich this record but are not required to display the order.
 *
 * Privacy: sensitive fields (invoice, preimage, shipping address, contact note)
 * stay local and MUST NOT be forwarded to telemetry.
 */
export interface OrderLifecycle {
  orderId: string
  /** Buyer-local source provenance; legacy field name. Never sent in order content or used for payment/payout. */
  claimedReferralSource?: {
    sourceDomain?: string
    sourceMethod?: "claimed" | "referrer" | "partner"
    partnerCode?: string
    linkMode: "buy" | "cart"
  }
  buyerPubkey: string
  buyerIdentityKind?: OrderBuyerIdentityKind
  /** Local-only guest signing deadline; never extend it when preparation is slow. */
  guestSessionExpiresAt?: number
  merchantPubkey: string
  checkoutMode: OrderCheckoutMode
  publicZapSigner?: OrderPublicZapSigner
  /** A public anon-zap attempt failed before invoice issuance and continued privately. */
  publicZapFallback?: boolean
  merchantLightningAddress?: string
  /** Local-only payment routing selection. Never forwarded off device. */
  paymentTarget?: OrderPaymentTarget
  /**
   * Stable opaque token for retries against the selected saved-wallet provider.
   *
   * This value is generated independently of `orderId`, stays device-local
   * except when passed to the selected provider as its idempotency key, and is
   * cleared when the buyer explicitly changes payment targets.
   */
  walletPaymentAttemptId?: string

  items: OrderLifecycleItem[]
  itemSubtotalSats: number
  shippingCostSats: number
  totalSats: number
  totalMsats: number
  currency: "SATS"
  pricingQuote?: {
    rate: number
    fetchedAt: number
    source: string
    fiatSource?: string
    fiatUsdRates?: Record<string, number>
  }

  /**
   * Zap-request comment captured at checkout, replayed verbatim when a
   * route-independent payment retry re-requests the invoice (CND-122). Public
   * zap metadata, not PII; stays local and is not forwarded to telemetry.
   */
  zapContent?: string

  /** Local-only address + contact snapshot. Never sent to telemetry. */
  shippingAddress?: {
    name: string
    street: string
    city: string
    state?: string
    postalCode: string
    country: string
  }
  contactNote?: string
  guestContact?: OrderGuestContact

  addressValidity: OrderAddressValidity
  shippingZoneEligibility: OrderShippingZoneEligibility

  orderDeliveryStatus: OrderDeliveryStatus
  /** Write-lane provenance for the delivered order message (CND-208). */
  orderDeliveryRoute?: OrderDeliveryRoute
  /** Exact encrypted wrap + per-relay ACK state for bounded retry. */
  orderRelayDelivery?: OrderRelayDeliveryRecord
  /** Checkout must recover this exact staged order before another submit. */
  checkoutRecoveryPending?: boolean
  /**
   * The cart batches checkout captured for this order, from the stored cart,
   * or, bought from an in-memory cart, the removal its cleanup applies to the
   * stored cart (once, by its id). Finishing the recovery in Orders consumes
   * exactly these; a record without them (saved before they were, or bought
   * from a cart never stored) matches the cart lines by content.
   */
  checkoutPurchase?: CartPurchaseBatches
  /**
   * Opaque owner token for the currently claimed payment flow. The token fences
   * pre-wallet lifecycle writes so a resumed stale flow cannot cross the wallet
   * handoff after another document has recovered the order.
   */
  paymentClaimId?: string
  /** Wall-clock start for bounded stale-claim and legacy recovery. */
  paymentClaimedAt?: number
  /** Renewed while the owning document is alive; stale claims may recover. */
  paymentClaimLeaseExpiresAt?: number
  /** Opaque owner token for the current payment-proof publication attempt. */
  proofDeliveryClaimId?: string
  /** Wall-clock start for bounded stale proof-delivery recovery. */
  proofDeliveryClaimedAt?: number
  /** Renewed while proof publication is active; stale claims may recover. */
  proofDeliveryClaimLeaseExpiresAt?: number
  invoiceStatus: OrderInvoiceStatus
  paymentStatus: OrderPaymentStatus
  /**
   * What the buyer's own "paid" rests on. Set to `payment_secret` in the same
   * write that records a preimage hashing to the invoice's payment hash;
   * unset when paid rests on the buyer's word or a public zap receipt.
   */
  paymentEvidence?: PaymentEvidenceKind
  proofDeliveryStatus: OrderProofDeliveryStatus
  zapReceiptStatus: OrderZapReceiptStatus

  invoice?: string
  paymentHash?: string
  /** Ordered local-only history of superseded manual invoices. */
  priorExpiredManualInvoices?: Array<{
    invoice: string
    paymentHash: string
    expiresAt: number
  }>
  preimage?: string
  feeMsats?: number
  zapRequestId?: string
  zapRequestCreatedAt?: number
  zapReceiptId?: string
  zapReceiptRelayUrls?: string[]
  zapLnurl?: string
  zapReceiptPubkey?: string
  invoiceExpiresAt?: number
  zapReceiptObservationDeadline?: number

  /** Coarse bucket derived from the status fields above for list filtering. */
  phase: OrderLifecyclePhase
  lastError?: string
  deliveryNotice?: string

  createdAt: number
  updatedAt: number
  completedAt?: number
}
