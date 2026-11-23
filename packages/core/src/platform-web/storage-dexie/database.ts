import Dexie, { liveQuery, type DexieOptions, type EntityTable } from "dexie"
import type {
  AccountNetworkLocalState,
  CachedProduct,
  OrderLifecycle,
  StoredMerchantPendingInvoice,
  StoredOrder,
  StoredWalletCredential,
} from "../../db"
import type { WalletDescriptor } from "../../engine/wallet"
import type {
  InboxDeletionRow,
  InboxDeviceKey,
  InboxWrapperRow,
  InboxProjectionRow,
  InboxRangeRow,
  InboxDeliveryRow,
} from "../../legacy/commerce-inbox-store"
import type {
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
} from "../../protocol/network"
import type {
  CachedOrderMessage,
  MerchantInventoryAcceptedOrder,
} from "../../protocol/orders"
import type { StoredPaymentAttempt } from "../../protocol/checkout"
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
