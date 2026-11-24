import Dexie, { liveQuery, type DexieOptions, type EntityTable } from "dexie"
import type { WalletDescriptor } from "../../engine/wallet"
import type {
  InboxDeletionRow,
  InboxDeviceKey,
  InboxProjectionRow,
  InboxRangeRow,
  InboxDeliveryRow,
} from "../../protocol/messaging/inbox-store-model"
import type { InboxWrapperRow } from "./commerce-inbox-store"
import type {
  CachedProduct,
  CachedProductTombstone,
  ProductDeletionDeliveryJob,
  ProductListingDeliveryJob,
  LocalProductWriteIntent,
  LocalProductWriteFrontier,
  LocalProductStockCheckpoint,
  CachedProductSocialSummary,
  MerchantInventoryProduct,
} from "../../protocol/catalog"
import type {
  CachedShippingOptionFrontier,
  StoredMerchantShippingSettingsEvidence,
  LocalProductShippingJob,
} from "../../protocol/shipping"
import type {
  CachedProfile,
  CachedOwnContactListSnapshot,
  CachedNip05Verification,
  CachedShopperTrustSnapshot,
} from "../../protocol/identity"
import type { StoredMessage } from "../../protocol/messaging"
import type {
  CachedRelayList,
  OwnerRelayListEvidenceRecord,
  InboxDeclarationEvidenceRecord,
  AccountNetworkLocalState,
} from "../../protocol/network"
import type {
  CachedOrderMessage,
  MerchantInventoryAcceptedOrder,
  StoredOrder,
} from "../../protocol/orders"
import type {
  StoredPaymentAttempt,
  OrderLifecycle,
  StoredMerchantPendingInvoice,
  StoredWalletCredential,
} from "../../protocol/checkout"
import type { StoredShoppingCart } from "../../protocol/cart"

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

  constructor(databaseName = "conduit-commerce", options?: DexieOptions) {
    super(databaseName, options)

    // The schema restarted at version 1 for this repository. Data in the
    // earlier database (see retired-databases.ts) is not migrated. Later schema changes add
    // `version(2)` and upward as usual.
    this.version(1).stores({
      orders: "id, buyerPubkey, merchantPubkey, status, createdAt",
      messages: "id, senderPubkey, recipientPubkey, kind, createdAt, read",
      commerceInboxDeletions: "id, accountPubkey",
      commerceInboxKeys: "id",
      commerceInboxWrappers: "id, accountPubkey, state, observedAt",
      commerceInboxRecords: "id, accountPubkey, kind, createdAt, read",
      commerceInboxRanges: "id, accountPubkey",
      commerceInboxDeliveries: "id, accountPubkey, state, updatedAt",
      products: "id, pubkey, *tags, cachedAt",
      productTombstones: "id, pubkey, addressId, eventId, deletedAt, cachedAt",

      // Signed positive protocol evidence is retained independently from the
      // relay-scoped product cache and monotonic deletion tombstones.
      shippingOptionFrontiers:
        "coordinate, pubkey, dTag, strongestCreatedAt, cachedAt",

      profiles: "pubkey, cachedAt",
      orderMessages:
        "id, orderId, type, senderPubkey, recipientPubkey, createdAt",
      relayLists: "pubkey, cachedAt",

      // Owner kind-10002 frontiers are durable account evidence, not the
      // prunable arbitrary-author relay hint cache in `relayLists`.
      ownerRelayListEvidence: "pubkey, cachedAt",

      // Local policy only: exclusions, signer-free order, and capability
      // evidence. Signed account authority remains per kind.
      accountNetworkLocalState: "pubkey, updatedAt",

      productSocialSummaries: "key, cachedAt",
      nip05Verifications:
        "id, pubkey, normalizedIdentifier, status, expiresAt, cachedAt",
      shopperTrustSnapshots: "id, merchantPubkey, shopperPubkey, cachedAt",
      paymentAttempts:
        "id, orderId, buyerPubkey, merchantPubkey, proofDeliveryStatus, createdAt",
      merchantPendingInvoices:
        "id, merchantPubkey, orderId, deliveryState, invoiceExpiresAt, updatedAt",
      orderLifecycles:
        "orderId, buyerPubkey, merchantPubkey, phase, updatedAt, createdAt",
      productDeletionOutbox:
        "id, state, nextRetryAt, deliveryLeaseExpiresAt, updatedAt, createdAt",

      // Local write authority and delivery history are durable, not prunable cache.
      productListingOutbox:
        "id, merchantPubkey, state, nextRetryAt, updatedAt, createdAt",
      localProductWriteIntents: "id, merchantPubkey, listingJobId, committedAt",
      localProductWriteFrontiers: "id, merchantPubkey, intentId",
      localProductShippingOutbox: "id, merchantPubkey, createdAt",
      localProductStockCheckpoints:
        "id, merchantPubkey, orderId, productAddressId, state, committedAt",

      // Public signed declaration evidence is monotonic protocol state. It is
      // intentionally excluded from relay-scope clearing and cache pruning.
      inboxDeclarationEvidence: "pubkey, cachedAt",

      // Durable signed evidence, kept outside prunable commerce caches.
      merchantShippingSettingsEvidence: "pubkey",

      ownContactListSnapshots: "pubkey, state, cachedAt",
      wallets: "id",
      walletCredentials: "walletId",

      // Shared, signer-independent shopper state. Market owns the opaque
      // payload while Core supplies one serialized cross-tab transaction lane.
      shoppingCarts: "id, updatedAt",

      merchantInventoryProducts: "coordinate, merchantPubkey",
      merchantInventoryAcceptedOrders: "orderId, merchantPubkey, acceptedAt",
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
