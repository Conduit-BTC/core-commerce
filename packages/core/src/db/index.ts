import type { ReceivingWalletBinding } from "../engine/wallet/receiving"
import type { ShippingPolicyQuote } from "../legacy/shipping-policy"
import type {
  OrderItemFulfillmentSchema,
  ProductShippingOptionReference,
  ProductZapMessagePolicy,
} from "../schemas"
import type { AccountNetworkRoutingPolicy } from "../protocol/network/account-network-routing-policy"
import type { RelayScanResult } from "../protocol/network"
import type { SignedPublicNostrEvent } from "../protocol/kernel"
import type { WalletProviderId } from "../engine/wallet"
import type {
  ProductSpecification,
  CachedProductTombstone,
  ProductDeletionRelayRole,
  ProductDeletionRelayDeliveryStatus,
  ProductDeletionDeliveryState,
  ProductDeletionRelayTarget,
  ProductDeletionRelayDelivery,
  ProductDeletionDeliveryJob,
  ProductListingRelayDeliveryStatus,
  ProductListingDeliveryState,
  ProductListingRelayTarget,
  ProductListingRelayDelivery,
  ProductListingDeliveryJob,
  LocalProductWriteIntent,
  LocalProductWriteFrontier,
  LocalProductStockCheckpoint,
  CachedProductSocialSummary,
  MerchantInventoryPublicationJob,
  MerchantInventoryProduct,
} from "../protocol/catalog"
import type {
  CachedShippingOptionFrontier,
  StoredMerchantShippingSettingsEvidence,
  LocalProductShippingJob,
} from "../protocol/shipping"
import type {
  CachedProfile,
  CachedOwnContactListSnapshot,
  CachedNip05Verification,
  CachedShopperTrustSignalState,
  CachedShopperTrustCoverage,
  CachedShopperTrustSignal,
  CachedShopperTrustSnapshot,
} from "../protocol/identity"
import type { StoredMessage } from "../protocol/messaging"
import type {
  CachedRelayList,
  NormalizedOwnerRelayListPubkey,
  OwnerRelayListEvidenceState,
  OwnerRelayListLookupCoverage,
  OwnerRelayListLookupEvidence,
  OwnerRelayListEventEvidence,
  NetworkPreferencePublishStatus,
  NetworkPreferenceReadbackStatus,
  NetworkPreferenceRelayOutcome,
  PendingOwnerRelayListDistribution,
  OwnerRelayListEvidenceRecord,
  NormalizedInboxDeclarationPubkey,
  InboxDeclarationEvidenceState,
  InboxDeclarationLookupCoverage,
  InboxDeclarationLookupEvidence,
  DeclaredInboxDeclarationEventEvidence,
  SignedEmptyInboxDeclarationEventEvidence,
  MalformedInboxDeclarationEventEvidence,
  InboxDeclarationEventEvidence,
  PendingInboxDeclarationDistribution,
  InboxDeclarationCutoverConfirmationAttempt,
  InboxDeclarationCutoverRecovery,
  InboxDeclarationEvidenceRecord,
  AccountNetworkFrontierReference,
  AccountNetworkRelayExclusion,
} from "../protocol/network"
import type {
  CachedOrderMessage,
  OrderBuyerIdentityKind,
  OrderGuestContact,
  OrderAddressValidity,
  OrderShippingZoneEligibility,
  OrderDeliveryStatus,
  OrderDeliveryRoute,
  OrderRelayDeliveryStatus,
  OrderRelayDelivery,
  OrderRelayRoutingAuthority,
  OrderRelayCompatibilityPlan,
  OrderRelayDeliveryRecord,
  MerchantInventoryAcceptedOrder,
} from "../protocol/orders"
import type {
  StoredPaymentAttempt,
  OrderCheckoutMode,
  OrderPublicZapSigner,
  OrderInvoiceStatus,
  OrderPaymentStatus,
  OrderProofDeliveryStatus,
  OrderZapReceiptStatus,
  OrderLifecyclePhase,
} from "../protocol/checkout"
import type { StoredShoppingCart } from "../protocol/cart"

// Record types owned by a protocol module live in that module's model.ts and
// are re-exported here so existing imports of "../db" keep working. The types
// still declared below reference zod-inferred, engine or legacy types and move
// when those do (restructure map, step 4).
export type {
  CachedProductTombstone,
  ProductDeletionRelayRole,
  ProductDeletionRelayDeliveryStatus,
  ProductDeletionDeliveryState,
  ProductDeletionRelayTarget,
  ProductDeletionRelayDelivery,
  ProductDeletionDeliveryJob,
  ProductListingRelayDeliveryStatus,
  ProductListingDeliveryState,
  ProductListingRelayTarget,
  ProductListingRelayDelivery,
  ProductListingDeliveryJob,
  LocalProductWriteIntent,
  LocalProductWriteFrontier,
  LocalProductStockCheckpoint,
  CachedProductSocialSummary,
  MerchantInventoryPublicationJob,
  MerchantInventoryProduct,
}
export type {
  CachedShippingOptionFrontier,
  StoredMerchantShippingSettingsEvidence,
  LocalProductShippingJob,
}
export type {
  CachedProfile,
  CachedOwnContactListSnapshot,
  CachedNip05Verification,
  CachedShopperTrustSignalState,
  CachedShopperTrustCoverage,
  CachedShopperTrustSignal,
  CachedShopperTrustSnapshot,
}
export type { StoredMessage }
export type {
  CachedRelayList,
  NormalizedOwnerRelayListPubkey,
  OwnerRelayListEvidenceState,
  OwnerRelayListLookupCoverage,
  OwnerRelayListLookupEvidence,
  OwnerRelayListEventEvidence,
  NetworkPreferencePublishStatus,
  NetworkPreferenceReadbackStatus,
  NetworkPreferenceRelayOutcome,
  PendingOwnerRelayListDistribution,
  OwnerRelayListEvidenceRecord,
  NormalizedInboxDeclarationPubkey,
  InboxDeclarationEvidenceState,
  InboxDeclarationLookupCoverage,
  InboxDeclarationLookupEvidence,
  DeclaredInboxDeclarationEventEvidence,
  SignedEmptyInboxDeclarationEventEvidence,
  MalformedInboxDeclarationEventEvidence,
  InboxDeclarationEventEvidence,
  PendingInboxDeclarationDistribution,
  InboxDeclarationCutoverConfirmationAttempt,
  InboxDeclarationCutoverRecovery,
  InboxDeclarationEvidenceRecord,
  AccountNetworkFrontierReference,
  AccountNetworkRelayExclusion,
}
export type {
  CachedOrderMessage,
  OrderBuyerIdentityKind,
  OrderGuestContact,
  OrderAddressValidity,
  OrderShippingZoneEligibility,
  OrderDeliveryStatus,
  OrderDeliveryRoute,
  OrderRelayDeliveryStatus,
  OrderRelayDelivery,
  OrderRelayRoutingAuthority,
  OrderRelayCompatibilityPlan,
  OrderRelayDeliveryRecord,
  MerchantInventoryAcceptedOrder,
}
export type {
  StoredPaymentAttempt,
  OrderCheckoutMode,
  OrderPublicZapSigner,
  OrderInvoiceStatus,
  OrderPaymentStatus,
  OrderProofDeliveryStatus,
  OrderZapReceiptStatus,
  OrderLifecyclePhase,
}
export type { StoredShoppingCart }

export interface StoredOrder {
  id: string
  buyerPubkey: string
  merchantPubkey: string
  items: Array<{
    productId: string
    familyProductId?: string
    selectedSpecifications?: ProductSpecification[]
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
    shippingCountries?: string[]
    shippingCountryRules?: Array<{
      code: string
      name: string
      restrictTo: string[]
      exclude: string[]
    }>
    sourcePrice?: {
      amount: number
      currency: string
      normalizedCurrency: string
    }
  }>
  status: string
  shippingAddress?: {
    name: string
    street: string
    city: string
    state?: string
    postalCode: string
    country: string
  }
  invoice?: string
  paidAt?: number
  createdAt: number
  updatedAt: number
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

/**
 * Compact local policy shared by every Conduit surface using this database.
 * It is not signed authority and contains no desired role representation.
 */
export interface AccountNetworkLocalState {
  pubkey: string
  version: number
  routingPolicy: AccountNetworkRoutingPolicy
  exclusions: AccountNetworkRelayExclusion[]
  preferredRelayOrder: string[]
  /** Existing capability vocabulary; observations are never signed authority. */
  relayScans: RelayScanResult[]
  updatedAt: number
}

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

export {
  ConduitDB,
  db,
  subscribeToWalletDescriptorChanges,
  subscribeToShoppingCartChanges,
  subscribeToProductCacheChanges,
} from "../platform-web/storage-dexie/database"
export {
  SHOPPER_TRUST_SNAPSHOT_RETENTION_MS,
  SHOPPER_TRUST_SNAPSHOT_MAX_ROWS,
  ensureCommerceCacheScope,
  shopperTrustSnapshotIsExpired,
  pruneShopperTrustSnapshots,
  pruneCommerceCaches,
} from "../platform-web/storage-dexie/cache-maintenance"
