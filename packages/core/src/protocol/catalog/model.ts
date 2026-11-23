// Catalog types: product details shared across modules, product deletions,
// publication outboxes, local write state, social summaries and merchant
// inventory. Types only; db/ stores the record shapes declared here.

import type {
  EventId,
  Pubkey,
  SignedPublicNostrEvent,
  VerifiedNostrEvent,
} from "../kernel"
import type {
  ProductShippingOptionReference,
  ProductZapMessagePolicy,
} from "./product-schema"

export interface CachedProductTombstone {
  id: string
  pubkey: string
  addressId?: string
  eventId?: string
  deletedAt: number
  deletionEventId: string
  signedEvent?: SignedPublicNostrEvent
  sourceRelayUrls?: string[]
  observedLocally?: boolean
  cachedAt: number
}

export type ProductDeletionRelayRole = "author_write" | "source" | "conduit"

export type ProductDeletionRelayDeliveryStatus =
  | "pending"
  | "acked"
  | "rejected"
  | "timed_out"
  | "auth_required"
  | "cancelled"
  | "policy_blocked"
  | "error"

export type ProductDeletionDeliveryState =
  "pending" | "partial" | "delivered" | "superseded_unpublished"

export interface ProductDeletionRelayTarget {
  relayUrl: string
  roles: ProductDeletionRelayRole[]
  /** Persisted source provenance for live App-layer admission. */
  appRelay?: boolean
  /** Persisted source provenance for live Personal-layer admission. */
  personalRelay?: boolean
}

export interface ProductDeletionRelayDelivery {
  relayUrl: string
  status: ProductDeletionRelayDeliveryStatus
  attemptCount: number
  /** Durable streak used only to pace background retries of explicit OK false. */
  consecutiveRejections?: number
  lastAttemptAt?: number
  acknowledgedAt?: number
  rejectedAt?: number
  timedOutAt?: number
}

/**
 * Durable delivery state for one exact, already-signed NIP-09 deletion event.
 *
 * `relayPlan` is immutable after creation. Delivery attempts update only the
 * corresponding `relayDelivery` entry, allowing startup/background workers to
 * retry the same event without asking the signer to sign again.
 */
export interface ProductDeletionDeliveryJob {
  /** The signed deletion event id. */
  id: string
  signedEvent: SignedPublicNostrEvent
  relayPlan: ProductDeletionRelayTarget[]
  relayDelivery: ProductDeletionRelayDelivery[]
  state: ProductDeletionDeliveryState
  deliveryAttemptCount: number
  retryCount: number
  /** Mixed mutation gate; deletion waits for one relay to ACK the full listing family. */
  companionListingJobId?: string
  lastAttemptAt?: number
  nextRetryAt?: number
  /** Opaque local worker claim used to avoid duplicate cross-tab delivery. */
  deliveryLeaseOwner?: string
  /** Millisecond deadline after which another worker may recover the job. */
  deliveryLeaseExpiresAt?: number
  createdAt: number
  updatedAt: number
}

export type ProductListingRelayDeliveryStatus =
  "pending" | "acked" | "rejected" | "timed_out"

export type ProductListingDeliveryState =
  | "pending"
  | "partial"
  | "delivered"
  | "failed"
  /** Exact signed bytes remain durable, but this unattempted stage cannot publish. */
  | "superseded_unpublished"

export interface ProductListingRelayTarget {
  relayUrl: string
  /** True only when this target came from the merchant's own relay settings. */
  ownerSelected: boolean
  /** Immutable source provenance; retries still recheck the current layer policy. */
  appRelay?: boolean
  personalRelay?: boolean
  independentRelay?: boolean
}

export interface ProductListingRelayDelivery {
  eventId: string
  relayUrl: string
  status: ProductListingRelayDeliveryStatus
  attemptCount: number
  lastAttemptAt?: number
  acknowledgedAt?: number
  rejectedAt?: number
  timedOutAt?: number
}

/**
 * Durable delivery state for one exact, already-signed product-family revision.
 *
 * The signed events and relay targets are immutable. Delivery updates only the
 * corresponding event/relay outcome so a later tab can replay the same bytes
 * without asking the merchant to sign a mixed family revision.
 */
export interface ProductListingDeliveryJob {
  id: string
  merchantPubkey: string
  signedEvents: SignedPublicNostrEvent[]
  relayTargets: ProductListingRelayTarget[]
  relayDelivery: ProductListingRelayDelivery[]
  /** Exact NIP-09 job required by this mixed product mutation, when present. */
  companionDeletionJobId?: string
  /** Newly signed fixed-shipping events that must be ACKed before this listing can leave. */
  prerequisiteShippingEventIds?: string[]
  /** False while a mixed mutation is still staging its deletion and local cache. */
  readyForDelivery?: boolean
  /** Local-only provenance for an explicitly re-signed terminal rejection. */
  replacedByListingJobId?: string
  /** Durable successor-side recovery intent, persisted before readiness. */
  replacesRejectedListingJobId?: string
  /** Local replay authority only; historical signed bytes and ACKs stay immutable. */
  localReplaySupersededBy?: Record<string, string>
  state: ProductListingDeliveryState
  deliveryAttemptCount: number
  lastAttemptAt?: number
  nextRetryAt?: number
  createdAt: number
  updatedAt: number
}

/** One committed local product mutation. No worker may infer authority from an uncommitted row. */
export interface LocalProductWriteIntent {
  id: string
  merchantPubkey: string
  productAddressIds: string[]
  /** Exact signed baseline accepted by the atomic local commit. */
  sourceRevisions?: Array<{ addressId: string; eventId: string | null }>
  listingJobId?: string
  deletionJobId?: string
  shippingEventIds: string[]
  stockCheckpointId?: string
  committedAt: number
}

/** Device-local signed revision frontier for one merchant-owned coordinate. */
export interface LocalProductWriteFrontier {
  id: string
  merchantPubkey: string
  /** Last signed product revision, if any; a deletion does not invent a listing. */
  eventId: string | null
  eventCreatedAt: number | null
  /** Strongest local address deletion cutoff, kept across later writes. */
  deletionEventId?: string
  deletionCreatedAt?: number
  intentId: string
}

/** Order stock recovery evidence committed with its signed product revision. */
export interface LocalProductStockCheckpoint {
  id: string
  merchantPubkey: string
  orderId: string
  productAddressId: string
  sourceEventId: string
  signedEventId: string
  adjustment: {
    key: string
    addressId: string
    sourceEventId: string
    title: string
    quantity: number
    currentStock: number
    nextStock: number
    shortfall: number
    targetMode?: "custom"
  }
  state: "pending" | "applied" | "unpublished"
  committedAt: number
}

/**
 * Aggregate social signals for a product, keyed by the product's
 * coordinate (NIP-33 `kind:pubkey:d-tag`) or event id when available.
 *
 * This is a scaffold cache: counters are filled in by the social
 * hydrator over time and consumed by product card surfaces. UI must
 * treat any field as optional/stale until `cachedAt` is recent.
 */
export interface CachedProductSocialSummary {
  /** `kind:pubkey:d-tag` coordinate or event id. */
  key: string
  /** Number of distinct reaction (kind 7) events seen. */
  reactionCount?: number
  /** Number of distinct zap receipts (kind 9735) seen. */
  zapCount?: number
  /** Sum of zap receipts in millisats, when payable. */
  zapAmountMsats?: number
  /** Number of distinct comment (kind 1111) events seen. */
  commentCount?: number
  /** Number of distinct reviews (NIP-25 / merchant feedback) seen. */
  reviewCount?: number
  /** Local cache time in ms. */
  cachedAt: number
  /** Last verified-fresh timestamp in ms. */
  verifiedAt?: number
}

/** Durable merchant inventory, separate from the relay-scoped product cache. */
export interface MerchantInventoryPublicationJob {
  id: string
  state: "awaiting_signature" | "signed" | "delivered" | "superseded"
  /** Immutable accepted local revision; signing must follow this sequence. */
  revision: number
  createdAt: number
  productStock?: number
  draft?: {
    pubkey: string
    kind: number
    created_at: number
    tags: string[][]
    content: string
  }
  signedEvent?: SignedPublicNostrEvent
}

export interface MerchantInventoryProduct {
  coordinate: string
  merchantPubkey: string
  /** Undefined means genuinely untracked, never zero or infinity. */
  stock?: number
  revision: number
  sourceProductEvent: SignedPublicNostrEvent
  signedProductEvent: SignedPublicNostrEvent
  publicationJobs: MerchantInventoryPublicationJob[]
}

export interface ProductSpecification {
  key: string
  value: string
}

export interface ProductImage {
  url: string
  alt?: string
}

export interface CachedProduct {
  id: string
  signedProductEvent?: SignedPublicNostrEvent
  pubkey: string
  dTag?: string
  title: string
  summary?: string
  price: number
  currency: string
  priceSats?: number
  sourcePrice?: {
    amount: number
    currency: string
    normalizedCurrency: string
  }
  priceEvidenceMalformed?: true
  type?: "simple" | "variable" | "variation"
  parentProductId?: string
  specifications?: Array<{ key: string; value: string }>
  format?: "physical" | "digital"
  shippingWeightGrams?: number
  shippingWeightAllowanceGrams?: number
  shippingHandling?: {
    amount: number
    currency: string
    normalizedCurrency: string
  }
  shippingAdjustmentsMalformed?: true
  shippingDimensionsCm?: { length: number; width: number; height: number }
  shippingCostSats?: number
  sourceShippingCost?: {
    amount: number
    currency: string
    normalizedCurrency: string
  }
  shippingOptionId?: string
  shippingOptionDTag?: string
  /** Parsed evidence that the signed product used a launch-unsupported reference shape. */
  shippingOptionLaunchUnsupported?: boolean
  shippingOptionRefs?: ProductShippingOptionReference[]
  collectionRefs?: string[]
  shippingCountries?: string[]
  shippingCountryRules?: Array<{
    code: string
    name: string
    restrictTo: string[]
    exclude: string[]
  }>
  visibility?: "public" | "private"
  stock?: number
  images: Array<{ url: string; alt?: string }>
  tags: string[]
  publicZapEnabled?: boolean
  zapMessagePolicy?: ProductZapMessagePolicy
  publicZapPolicyKnown?: boolean
  location?: string
  geohash?: string
  eventId?: string
  eventCreatedAt?: number
  createdAt?: number
  updatedAt?: number
  sourceRelayUrls?: string[]
  cachedAt: number
}

// Product types

export interface Product {
  id: string
  /** Signed kind-30402 event id behind this exact product projection. */
  sourceEventId?: EventId
  signedProductEvent?: VerifiedNostrEvent
  pubkey: Pubkey
  title: string
  summary?: string
  price: number
  currency: string
  priceSats?: number
  sourcePrice?: {
    amount: number
    currency: string
    normalizedCurrency: string
  }
  /** Signed kind-30402 price-tag evidence was missing or malformed. */
  priceEvidenceMalformed?: true
  type: "simple" | "variable" | "variation"
  /** Full kind-30402 coordinate of this variation's variable parent. */
  parentProductId?: string
  /** Open Markets `spec` tags preserved in signed-event order. */
  specifications: ProductSpecification[]
  /** Whether the product requires physical shipping. Defaults to "physical". */
  format: "physical" | "digital"
  /** Per-item shipping cost in sats. Omitted means shipping is coordinated manually. */
  shippingWeightGrams?: number
  shippingWeightAllowanceGrams?: number
  shippingHandling?: {
    amount: number
    currency: string
    normalizedCurrency: string
  }
  shippingAdjustmentsMalformed?: true
  shippingDimensionsCm?: { length: number; width: number; height: number }
  shippingCostSats?: number
  sourceShippingCost?: {
    amount: number
    currency: string
    normalizedCurrency: string
  }
  /** Addressable kind-30406 shipping option reference attached by the merchant. */
  shippingOptionId?: string
  shippingOptionDTag?: string
  /** True when the product reference uses a launch-unsupported Gamma shape. */
  shippingOptionLaunchUnsupported?: boolean
  /** Repeated Gamma shipping_option references in signed tag order. */
  shippingOptionRefs?: ProductShippingOptionReference[]
  /** Repeated kind-30405 collection references in signed tag order. */
  collectionRefs?: string[]
  /** Read-side shipping details. Canonical checkout requires explicit resolution. */
  shippingCountries?: string[]
  shippingCountryRules?: Array<{
    code: string
    name: string
    restrictTo: string[]
    exclude: string[]
  }>
  /** True only after exact kind-30406 resolution prepared this product. */
  canonicalShippingResolved?: boolean
  /** Timestamp of the exact resolved kind-30406 revision. */
  shippingOptionCreatedAt?: number
  visibility: "public" | "private"
  stock?: number
  images: ProductImage[]
  tags: string[]
  publicZapEnabled: boolean
  zapMessagePolicy: ProductZapMessagePolicy
  publicZapPolicyKnown: boolean
  location?: string
  /** Signed listing-area geohash. Four characters for newly authored areas. */
  geohash?: string
  createdAt: number
  updatedAt: number
}
