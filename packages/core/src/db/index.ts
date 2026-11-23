import type { ReceivingWalletBinding } from "../engine/wallet/receiving"
import Dexie, {
  liveQuery,
  type DexieOptions,
  type EntityTable,
  type Table,
} from "dexie"
import type { ShippingPolicyQuote } from "../legacy/shipping-policy"
import { config } from "../config"
import type {
  OrderItemFulfillmentSchema,
  ProductShippingOptionReference,
  ProductZapMessagePolicy,
} from "../schemas"
import type { AccountNetworkRoutingPolicy } from "../protocol/network/account-network-routing-policy"
import type { RelayScanResult } from "../protocol/network"
import type { SignedPublicNostrEvent } from "../protocol/kernel"
import type { WalletDescriptor, WalletProviderId } from "../engine/wallet"
import type {
  InboxDeletionRow,
  InboxDeviceKey,
  InboxWrapperRow,
  InboxProjectionRow,
  InboxRangeRow,
  InboxDeliveryRow,
} from "../legacy/commerce-inbox-store"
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

export class ConduitDB extends Dexie {
  orders!: EntityTable<StoredOrder, "id">
  messages!: EntityTable<StoredMessage, "id">
  commerceInboxDeletions!: EntityTable<InboxDeletionRow, "id">
  commerceInboxKeys!: EntityTable<InboxDeviceKey, "id">
  commerceInboxWrappers!: EntityTable<InboxWrapperRow, "id">
  commerceInboxRecords!: EntityTable<InboxProjectionRow, "id">
  commerceInboxRanges!: EntityTable<InboxRangeRow, "id">
  commerceInboxDeliveries!: EntityTable<InboxDeliveryRow, "id">
  products!: EntityTable<CachedProduct, "id">
  productTombstones!: EntityTable<CachedProductTombstone, "id">
  shippingOptionFrontiers!: EntityTable<
    CachedShippingOptionFrontier,
    "coordinate"
  >
  profiles!: EntityTable<CachedProfile, "pubkey">
  orderMessages!: EntityTable<CachedOrderMessage, "id">
  relayLists!: EntityTable<CachedRelayList, "pubkey">
  ownerRelayListEvidence!: EntityTable<OwnerRelayListEvidenceRecord, "pubkey">
  accountNetworkLocalState!: EntityTable<AccountNetworkLocalState, "pubkey">
  productSocialSummaries!: EntityTable<CachedProductSocialSummary, "key">
  nip05Verifications!: EntityTable<CachedNip05Verification, "id">
  shopperTrustSnapshots!: EntityTable<CachedShopperTrustSnapshot, "id">
  paymentAttempts!: EntityTable<StoredPaymentAttempt, "id">
  merchantPendingInvoices!: EntityTable<StoredMerchantPendingInvoice, "id">
  orderLifecycles!: EntityTable<OrderLifecycle, "orderId">
  productDeletionOutbox!: EntityTable<ProductDeletionDeliveryJob, "id">
  productListingOutbox!: EntityTable<ProductListingDeliveryJob, "id">
  localProductWriteIntents!: EntityTable<LocalProductWriteIntent, "id">
  localProductWriteFrontiers!: EntityTable<LocalProductWriteFrontier, "id">
  localProductShippingOutbox!: EntityTable<LocalProductShippingJob, "id">
  localProductStockCheckpoints!: EntityTable<LocalProductStockCheckpoint, "id">
  inboxDeclarationEvidence!: EntityTable<
    InboxDeclarationEvidenceRecord,
    "pubkey"
  >
  merchantShippingSettingsEvidence!: EntityTable<
    StoredMerchantShippingSettingsEvidence,
    "pubkey"
  >
  ownContactListSnapshots!: EntityTable<CachedOwnContactListSnapshot, "pubkey">
  wallets!: EntityTable<WalletDescriptor, "id">
  walletCredentials!: EntityTable<StoredWalletCredential, "walletId">
  shoppingCarts!: EntityTable<StoredShoppingCart, "id">
  merchantInventoryProducts!: EntityTable<
    MerchantInventoryProduct,
    "coordinate"
  >
  merchantInventoryAcceptedOrders!: EntityTable<
    MerchantInventoryAcceptedOrder,
    "orderId"
  >

  constructor(databaseName = "conduit", options?: DexieOptions) {
    super(databaseName, options)

    this.version(1).stores({
      orders: "id, buyerPubkey, merchantPubkey, status, createdAt",
      messages: "id, senderPubkey, recipientPubkey, kind, createdAt, read",
      products: "id, pubkey, *tags, cachedAt",
      profiles: "pubkey, cachedAt",
    })

    this.version(2).stores({
      orders: "id, buyerPubkey, merchantPubkey, status, createdAt",
      messages: "id, senderPubkey, recipientPubkey, kind, createdAt, read",
      products: "id, pubkey, *tags, cachedAt",
      profiles: "pubkey, cachedAt",
      orderMessages:
        "id, orderId, type, senderPubkey, recipientPubkey, createdAt",
    })

    this.version(3).stores({
      orders: "id, buyerPubkey, merchantPubkey, status, createdAt",
      messages: "id, senderPubkey, recipientPubkey, kind, createdAt, read",
      products: "id, pubkey, *tags, cachedAt",
      profiles: "pubkey, cachedAt",
      orderMessages:
        "id, orderId, type, senderPubkey, recipientPubkey, createdAt",
      relayLists: "pubkey, cachedAt",
    })

    this.version(4).stores({
      orders: "id, buyerPubkey, merchantPubkey, status, createdAt",
      messages: "id, senderPubkey, recipientPubkey, kind, createdAt, read",
      products: "id, pubkey, *tags, cachedAt",
      profiles: "pubkey, cachedAt",
      orderMessages:
        "id, orderId, type, senderPubkey, recipientPubkey, createdAt",
      relayLists: "pubkey, cachedAt",
      productSocialSummaries: "key, cachedAt",
    })

    this.version(5).stores({
      orders: "id, buyerPubkey, merchantPubkey, status, createdAt",
      messages: "id, senderPubkey, recipientPubkey, kind, createdAt, read",
      products: "id, pubkey, *tags, cachedAt",
      profiles: "pubkey, cachedAt",
      orderMessages:
        "id, orderId, type, senderPubkey, recipientPubkey, createdAt",
      relayLists: "pubkey, cachedAt",
      productSocialSummaries: "key, cachedAt",
      paymentAttempts:
        "id, orderId, buyerPubkey, merchantPubkey, proofDeliveryStatus, createdAt",
    })

    this.version(6).stores({
      orders: "id, buyerPubkey, merchantPubkey, status, createdAt",
      messages: "id, senderPubkey, recipientPubkey, kind, createdAt, read",
      products: "id, pubkey, *tags, cachedAt",
      profiles: "pubkey, cachedAt",
      orderMessages:
        "id, orderId, type, senderPubkey, recipientPubkey, createdAt",
      relayLists: "pubkey, cachedAt",
      productSocialSummaries: "key, cachedAt",
      nip05Verifications:
        "id, pubkey, normalizedIdentifier, status, expiresAt, cachedAt",
      paymentAttempts:
        "id, orderId, buyerPubkey, merchantPubkey, proofDeliveryStatus, createdAt",
    })

    this.version(7).stores({
      orders: "id, buyerPubkey, merchantPubkey, status, createdAt",
      messages: "id, senderPubkey, recipientPubkey, kind, createdAt, read",
      products: "id, pubkey, *tags, cachedAt",
      profiles: "pubkey, cachedAt",
      orderMessages:
        "id, orderId, type, senderPubkey, recipientPubkey, createdAt",
      relayLists: "pubkey, cachedAt",
      productSocialSummaries: "key, cachedAt",
      nip05Verifications:
        "id, pubkey, normalizedIdentifier, status, expiresAt, cachedAt",
      paymentAttempts:
        "id, orderId, buyerPubkey, merchantPubkey, proofDeliveryStatus, createdAt",
      orderLifecycles:
        "orderId, buyerPubkey, merchantPubkey, phase, updatedAt, createdAt",
    })

    this.version(8).stores({
      orders: "id, buyerPubkey, merchantPubkey, status, createdAt",
      messages: "id, senderPubkey, recipientPubkey, kind, createdAt, read",
      products: "id, pubkey, *tags, cachedAt",
      productTombstones: "id, pubkey, addressId, eventId, deletedAt, cachedAt",
      profiles: "pubkey, cachedAt",
      orderMessages:
        "id, orderId, type, senderPubkey, recipientPubkey, createdAt",
      relayLists: "pubkey, cachedAt",
      productSocialSummaries: "key, cachedAt",
      nip05Verifications:
        "id, pubkey, normalizedIdentifier, status, expiresAt, cachedAt",
      paymentAttempts:
        "id, orderId, buyerPubkey, merchantPubkey, proofDeliveryStatus, createdAt",
      orderLifecycles:
        "orderId, buyerPubkey, merchantPubkey, phase, updatedAt, createdAt",
    })

    this.version(9).stores({
      orders: "id, buyerPubkey, merchantPubkey, status, createdAt",
      messages: "id, senderPubkey, recipientPubkey, kind, createdAt, read",
      products: "id, pubkey, *tags, cachedAt",
      productTombstones: "id, pubkey, addressId, eventId, deletedAt, cachedAt",
      profiles: "pubkey, cachedAt",
      orderMessages:
        "id, orderId, type, senderPubkey, recipientPubkey, createdAt",
      relayLists: "pubkey, cachedAt",
      productSocialSummaries: "key, cachedAt",
      nip05Verifications:
        "id, pubkey, normalizedIdentifier, status, expiresAt, cachedAt",
      paymentAttempts:
        "id, orderId, buyerPubkey, merchantPubkey, proofDeliveryStatus, createdAt",
      orderLifecycles:
        "orderId, buyerPubkey, merchantPubkey, phase, updatedAt, createdAt",
      // Version 9 shipped independently on main and the shopper-trust preview.
      // Keep the union here so Dexie does not delete either lineage's store
      // before version 10 converges both schemas.
      shopperTrustSnapshots: "id, merchantPubkey, shopperPubkey, cachedAt",
      productDeletionOutbox:
        "id, state, nextRetryAt, deliveryLeaseExpiresAt, updatedAt, createdAt",
    })

    this.version(10).stores({
      shopperTrustSnapshots: "id, merchantPubkey, shopperPubkey, cachedAt",
      productDeletionOutbox:
        "id, state, nextRetryAt, deliveryLeaseExpiresAt, updatedAt, createdAt",
    })

    this.version(11).stores({
      // Public signed declaration evidence is monotonic protocol state. It is
      // intentionally excluded from relay-scope clearing and cache pruning.
      inboxDeclarationEvidence: "pubkey, cachedAt",
    })

    this.version(12).stores({
      ownContactListSnapshots: "pubkey, state, cachedAt",
    })

    this.version(13).stores({
      wallets: "id",
      walletCredentials: "walletId",
    })

    this.version(14).stores({
      // Signed positive protocol evidence is retained independently from the
      // relay-scoped product cache and monotonic deletion tombstones.
      shippingOptionFrontiers:
        "coordinate, pubkey, dTag, strongestCreatedAt, cachedAt",
    })

    this.version(15).stores({
      merchantPendingInvoices:
        "id, merchantPubkey, orderId, deliveryState, invoiceExpiresAt, updatedAt",
    })

    this.version(17).stores({
      // Owner kind-10002 frontiers are durable account evidence, not the
      // prunable arbitrary-author relay hint cache in `relayLists`.
      ownerRelayListEvidence: "pubkey, cachedAt",
    })

    this.version(18).stores({
      // Local policy only: exclusions, signer-free order, and capability
      // evidence. Signed account authority remains per kind.
      accountNetworkLocalState: "pubkey, updatedAt",
    })

    this.version(19).stores({
      // Shared, signer-independent shopper state. Market owns the opaque
      // payload while Core supplies one serialized cross-tab transaction lane.
      shoppingCarts: "id, updatedAt",
    })

    this.version(20).stores({
      // The local product-write preview used v20/v21 independently. Retain its
      // stores while upgrading either lineage; v24 also adds them to main.
      productListingOutbox:
        "id, merchantPubkey, state, nextRetryAt, updatedAt, createdAt",
    })

    this.version(21).stores({
      localProductWriteIntents: "id, merchantPubkey, listingJobId, committedAt",
      localProductWriteFrontiers: "id, merchantPubkey, intentId",
      localProductShippingOutbox: "id, merchantPubkey, createdAt",
      localProductStockCheckpoints:
        "id, merchantPubkey, orderId, productAddressId, state, committedAt",
    })

    this.version(23).stores({
      // Durable signed evidence, kept outside prunable commerce caches.
      merchantShippingSettingsEvidence: "pubkey",
    })

    this.version(24).stores({
      // Local write authority and delivery history are durable, not prunable cache.
      productListingOutbox:
        "id, merchantPubkey, state, nextRetryAt, updatedAt, createdAt",
      localProductWriteIntents: "id, merchantPubkey, listingJobId, committedAt",
      localProductWriteFrontiers: "id, merchantPubkey, intentId",
      localProductShippingOutbox: "id, merchantPubkey, createdAt",
      localProductStockCheckpoints:
        "id, merchantPubkey, orderId, productAddressId, state, committedAt",
    })
    // Both development histories introduced version 24 independently. Reapply
    // their union so an already-v24 database acquires every durable table/index.
    this.version(25).stores({
      productListingOutbox:
        "id, merchantPubkey, state, nextRetryAt, updatedAt, createdAt",
      localProductWriteIntents: "id, merchantPubkey, listingJobId, committedAt",
      localProductWriteFrontiers: "id, merchantPubkey, intentId",
      localProductShippingOutbox: "id, merchantPubkey, createdAt",
      localProductStockCheckpoints:
        "id, merchantPubkey, orderId, productAddressId, state, committedAt",
      commerceInboxDeletions: "id, accountPubkey",
      commerceInboxKeys: "id",
      commerceInboxWrappers: "id, accountPubkey, state, observedAt",
      commerceInboxRecords: "id, accountPubkey, kind, createdAt, read",
      commerceInboxRanges: "id, accountPubkey",
      commerceInboxDeliveries: "id, accountPubkey, state, updatedAt",
      // Dexie also replays the installed version's schema during upgrade.
      // Keep the concurrent v25 assignment preview's populated stores here;
      // adding them only at a later version would delete/recreate their rows.
      merchantInventoryProducts: "coordinate, merchantPubkey",
      merchantInventoryAcceptedOrders: "orderId, merchantPubkey, acceptedAt",
    })
    // Both preview lineages already opened v25. Add the complete union at a
    // fresh version so neither lineage loses durable authority or recovery.
    this.version(26).stores({
      productListingOutbox:
        "id, merchantPubkey, state, nextRetryAt, updatedAt, createdAt",
      localProductWriteIntents: "id, merchantPubkey, listingJobId, committedAt",
      localProductWriteFrontiers: "id, merchantPubkey, intentId",
      localProductShippingOutbox: "id, merchantPubkey, createdAt",
      localProductStockCheckpoints:
        "id, merchantPubkey, orderId, productAddressId, state, committedAt",
      commerceInboxDeletions: "id, accountPubkey",
      commerceInboxKeys: "id",
      commerceInboxWrappers: "id, accountPubkey, state, observedAt",
      commerceInboxRecords: "id, accountPubkey, kind, createdAt, read",
      commerceInboxRanges: "id, accountPubkey",
      commerceInboxDeliveries: "id, accountPubkey, state, updatedAt",
    })

    // Versions 27-31 only declared stores that are no longer part of the
    // schema. A fresh version lets installed databases drop them on upgrade,
    // together with wallet rows of the removed provider so they cannot remain
    // a selectable or default payment target.
    this.version(32)
      .stores({})
      .upgrade(async (transaction) => {
        const removed = (row: { providerId?: unknown }) =>
          row.providerId === "spark"
        await transaction.table("wallets").filter(removed).delete()
        await transaction.table("walletCredentials").filter(removed).delete()
      })
  }
}

export const db = new ConduitDB()

/**
 * Observe committed wallet descriptor mutations in this document and other
 * browser contexts. The listener reloads the complete wallet state so runtime
 * provider state remains owned by the Market wallet hook.
 */
export function subscribeToWalletDescriptorChanges(observer: {
  onChange(): void
  onError(error: unknown): void
}): () => void {
  const subscription = liveQuery(() => db.wallets.toArray()).subscribe({
    next: () => observer.onChange(),
    error: (error) => observer.onError(error),
  })
  return () => subscription.unsubscribe()
}

/** Observe committed cart mutations in this document and other tabs. */
export function subscribeToShoppingCartChanges(observer: {
  onChange(): void
  onError(error: unknown): void
}): () => void {
  const subscription = liveQuery(() => db.shoppingCarts.toArray()).subscribe({
    next: () => observer.onChange(),
    error: (error) => observer.onError(error),
  })
  return () => subscription.unsubscribe()
}

/** Observe local product-cache commits without loading product contents. */
export function subscribeToProductCacheChanges(observer: {
  onChange(): void
  onError(error: unknown): void
}): () => void {
  const subscription = liveQuery(() =>
    Promise.all([db.products.count(), db.productTombstones.count()])
  ).subscribe({
    next: () => observer.onChange(),
    error: (error) => observer.onError(error),
  })
  return () => subscription.unsubscribe()
}

const CACHE_SCOPE_KEY = "conduit:commerce-cache-scope:v1"
const FALLBACK_CACHE_PRUNE_HIGH_WATER_BYTES = 35 * 1024 * 1024
const FALLBACK_CACHE_PRUNE_TARGET_BYTES = 24 * 1024 * 1024
const CACHE_PRUNE_FRESH_MS = 24 * 60 * 60 * 1_000
const STORAGE_PRESSURE_HIGH_WATER_RATIO = 0.7
export const SHOPPER_TRUST_SNAPSHOT_RETENTION_MS = 30 * 24 * 60 * 60 * 1_000
export const SHOPPER_TRUST_SNAPSHOT_MAX_ROWS = 500

function getCommerceCacheScope(): string {
  return JSON.stringify({
    lightningNetwork: config.lightningNetwork,
    relayUrl: config.relayUrl,
    defaultRelays: config.defaultRelays,
    commerceRelayUrls: config.commerceRelayUrls,
    publicRelayUrls: config.publicRelayUrls,
    corePublicFallbackRelayUrls: config.corePublicFallbackRelayUrls,
    commerceDiscoveryRelayUrls: config.commerceDiscoveryRelayUrls,
    searchIndexRelayUrls: config.searchIndexRelayUrls,
    dmDeclarationDiscoveryRelayUrls: config.dmDeclarationDiscoveryRelayUrls,
    commerceDmFallbackRelayUrls: config.commerceDmFallbackRelayUrls,
    dmInboxDefaultRelayUrls: config.dmInboxDefaultRelayUrls,
    dmCompatibilityOrderRelayUrls: config.dmCompatibilityOrderRelayUrls,
    zapRelayUrls: config.zapRelayUrls,
  })
}

export async function ensureCommerceCacheScope(): Promise<void> {
  if (typeof window === "undefined") return

  const nextScope = getCommerceCacheScope()
  const currentScope = window.localStorage.getItem(CACHE_SCOPE_KEY)

  if (currentScope === nextScope) return

  await Promise.all([
    db.products.clear(),
    // Signed tombstones are monotonic protocol evidence, not a relay-scoped
    // cache. Keep them across relay/config scope changes so a later omission
    // cannot resurrect a product that was already observed as deleted.
    // Shipping option frontiers are likewise intentionally absent here: a
    // relay/config change cannot erase a previously observed stronger price.
    db.profiles.clear(),
    // Private histories are durable account evidence, never relay-scope cache.
    db.relayLists.clear(),
    db.productSocialSummaries.clear(),
    db.nip05Verifications.clear(),
    db.shopperTrustSnapshots.clear(),
  ])

  window.localStorage.setItem(CACHE_SCOPE_KEY, nextScope)
}

async function pruneTableByCachedAt(
  table: Table,
  options: {
    estimatedRowBytes: number
    highWaterBytes: number
    targetBytes: number
    freshMs: number
  }
): Promise<void> {
  const count = await table.count()
  const estimatedBytes = count * options.estimatedRowBytes
  if (estimatedBytes <= options.highWaterBytes) return

  const targetRowCount = Math.ceil(
    options.targetBytes / options.estimatedRowBytes
  )
  const deleteCount = Math.max(0, count - targetRowCount)
  if (deleteCount === 0) return

  const staleBefore = Date.now() - options.freshMs
  const staleRows = await table
    .orderBy("cachedAt")
    .filter((row) => {
      const cachedAt = (row as { cachedAt?: unknown }).cachedAt
      return typeof cachedAt === "number" && cachedAt < staleBefore
    })
    .limit(deleteCount)
    .primaryKeys()
  if (staleRows.length === 0) return
  await table.bulkDelete(staleRows)
}

export function shopperTrustSnapshotIsExpired(
  cachedAt: number,
  now = Date.now()
): boolean {
  return now - cachedAt > SHOPPER_TRUST_SNAPSHOT_RETENTION_MS
}

/**
 * Pairwise trust projections are privacy-sensitive convenience data. Enforce
 * a hard age and count bound independently of browser storage pressure.
 */
export async function pruneShopperTrustSnapshots(
  now = Date.now()
): Promise<void> {
  if (typeof window === "undefined") return

  const staleBefore = now - SHOPPER_TRUST_SNAPSHOT_RETENTION_MS
  await db.shopperTrustSnapshots.where("cachedAt").below(staleBefore).delete()

  const count = await db.shopperTrustSnapshots.count()
  const overflow = count - SHOPPER_TRUST_SNAPSHOT_MAX_ROWS
  if (overflow <= 0) return
  const oldestKeys = await db.shopperTrustSnapshots
    .orderBy("cachedAt")
    .limit(overflow)
    .primaryKeys()
  await db.shopperTrustSnapshots.bulkDelete(oldestKeys)
}

export async function pruneCommerceCaches(): Promise<void> {
  if (typeof window === "undefined") return

  await pruneShopperTrustSnapshots()

  const storageEstimate =
    typeof navigator !== "undefined" && navigator.storage?.estimate
      ? await navigator.storage.estimate()
      : undefined
  const storageUsage = storageEstimate?.usage
  const storageQuota = storageEstimate?.quota

  // Product cache pruning should protect the browser, not define catalog truth.
  // When the browser exposes quota telemetry, only prune under real storage
  // pressure; otherwise fall back to a conservative per-table byte estimate.
  if (
    typeof storageUsage === "number" &&
    typeof storageQuota === "number" &&
    storageQuota > 0 &&
    storageUsage / storageQuota < STORAGE_PRESSURE_HIGH_WATER_RATIO
  ) {
    return
  }

  await Promise.all([
    pruneTableByCachedAt(db.products, {
      estimatedRowBytes: 2_500,
      highWaterBytes: FALLBACK_CACHE_PRUNE_HIGH_WATER_BYTES,
      targetBytes: FALLBACK_CACHE_PRUNE_TARGET_BYTES,
      freshMs: CACHE_PRUNE_FRESH_MS,
    }),
    pruneTableByCachedAt(db.relayLists, {
      estimatedRowBytes: 900,
      highWaterBytes: FALLBACK_CACHE_PRUNE_HIGH_WATER_BYTES,
      targetBytes: FALLBACK_CACHE_PRUNE_TARGET_BYTES,
      freshMs: CACHE_PRUNE_FRESH_MS,
    }),
    pruneTableByCachedAt(db.productSocialSummaries, {
      estimatedRowBytes: 500,
      highWaterBytes: FALLBACK_CACHE_PRUNE_HIGH_WATER_BYTES,
      targetBytes: FALLBACK_CACHE_PRUNE_TARGET_BYTES,
      freshMs: CACHE_PRUNE_FRESH_MS,
    }),
    pruneTableByCachedAt(db.nip05Verifications, {
      estimatedRowBytes: 300,
      highWaterBytes: FALLBACK_CACHE_PRUNE_HIGH_WATER_BYTES,
      targetBytes: FALLBACK_CACHE_PRUNE_TARGET_BYTES,
      freshMs: CACHE_PRUNE_FRESH_MS,
    }),
  ])
}
