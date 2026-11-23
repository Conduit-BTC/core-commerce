// Order types: cached order messages, order delivery state and merchant
// acceptance decisions. Types only; db/ stores the record shapes declared
// here.

import type { SignedPublicNostrEvent } from "../kernel"

export interface CachedOrderMessage {
  id: string
  orderId: string
  type: string
  senderPubkey: string
  recipientPubkey: string
  createdAt: number
  rawContent: string
  cachedAt: number
}

export type OrderBuyerIdentityKind = "signed_in" | "guest_ephemeral"

export interface OrderGuestContact {
  email?: string
  phone?: string
}

/**
 * Buyer-input address validity (CND-127). Distinct from
 * {@link OrderLifecycle.shippingZoneEligibility}, which is the merchant
 * fulfillment-coverage check.
 */
export type OrderAddressValidity =
  "not_required" | "valid" | "missing" | "inconsistent" | "unknown"

/** Merchant shipping-zone coverage for the destination. */
export type OrderShippingZoneEligibility =
  "not_required" | "eligible" | "ineligible" | "unknown"

export type OrderDeliveryStatus = "not_started" | "pending" | "sent" | "failed"

/**
 * Which write lane delivered the kind-16 order message (CND-208):
 * the recipient's declared NIP-17 inbox, or the temporary bounded
 * compatibility route used only while no usable declaration exists.
 */
export type OrderDeliveryRoute = "declared_inbox" | "compatibility_order"

export type OrderRelayDeliveryStatus =
  | "pending"
  | "acked"
  | "rejected"
  | "timed_out"
  | "auth_required"
  | "cancelled"
  | "policy_blocked"
  | "error"

export interface OrderRelayDelivery {
  relayUrl: string
  source: "declared" | "recipient_nip65" | "compatibility_registry"
  status: OrderRelayDeliveryStatus
  attemptCount: number
  /** Monotonic attempt fence for late relay outcomes. */
  attemptGeneration?: number
  lastAttemptAt?: number
  acknowledgedAt?: number
  rejectedAt?: number
  timedOutAt?: number
}

export interface OrderRelayRoutingAuthority {
  /** Validated merchant-authored kind:10050 event used for this plan. */
  eventId: string
  eventCreatedAt: number
  pubkey: string
  kind: 10_050
  /** Exact secure relay projection authorized by the signed declaration. */
  relayUrls: string[]
}

export interface OrderRelayCompatibilityPlan {
  /** Exact validated-order targets selected from the approved registry. */
  relayUrls: string[]
}

/**
 * Content-safe retry state for the exact signed recipient gift wrap. The
 * encrypted wrap may be replayed to failed targets without retaining rumor
 * plaintext, signer material, or relay failure strings.
 */
export interface OrderRelayDeliveryRecord {
  /** Stable id of the plaintext rumor before it was gift-wrapped. */
  rumorId?: string
  signedRecipientWrap: SignedPublicNostrEvent
  route: OrderDeliveryRoute
  /** Signed kind:10050 authority for declared-inbox retries. */
  routingAuthority?: OrderRelayRoutingAuthority
  /** Exact bounded compatibility plan; never expanded by retry discovery. */
  compatibilityPlan?: OrderRelayCompatibilityPlan
  relayDelivery: OrderRelayDelivery[]
  deliveryAttemptCount: number
  /** Monotonic batch fence for late timeout and rejection outcomes. */
  deliveryAttemptGeneration?: number
  retryCount: number
  nextRetryAt?: number
  deliveryLeaseOwner?: string
  deliveryLeaseExpiresAt?: number
  createdAt: number
  updatedAt: number
  expiresAt: number
}

export interface MerchantInventoryAcceptedOrder {
  orderId: string
  merchantPubkey: string
  identityBinding: string
  termsBinding: string
  /** Exact validated order snapshot encrypted by the account-owned device store. */
  evidence: string
  /** Absent only on legacy preview records awaiting account-owned repair. */
  evidenceFormat?: "device-encrypted-v1"
  evidenceBinding?: string
  items: Array<{
    productCoordinate: string
    method: "ordinary"
    quantity: number
    remainingStock?: number
  }>
  acceptedAt: number
}
