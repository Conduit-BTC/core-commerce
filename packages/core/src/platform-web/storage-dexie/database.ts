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

/** A shipping job as stored, with the field version 2 indexes. */
export type LocalProductShippingOutboxRow = LocalProductShippingJob & {
  pendingSince?: number
}

/**
 * The newest signed kind-0 seen for an account when its profile row was
 * pruned: its event id and `created_at`, enough to refuse an older profile a
 * relay returns later. Profile rows are display cache; these rows are never
 * pruned. A newer profile row stored since outranks this one.
 */
export interface ProfileFrontierRow {
  pubkey: string
  eventId: string
  eventCreatedAt: number
}

/** `pendingSince` of a shipping job every relay has acknowledged. */
const SHIPPING_JOB_FINISHED = -1

/**
 * The `pendingSince` index value of a shipping job: its `createdAt` while a
 * relay has not acknowledged it, so pending jobs list oldest first, and -1
 * once every relay has (a job with no relays has nothing to send). A
 * malformed row counts as pending, so the index never hides one.
 */
export function shippingJobPendingSince(job: LocalProductShippingJob): number {
  const { relayUrls, acknowledgedRelayUrls, createdAt } = job
  if (
    Array.isArray(relayUrls) &&
    Array.isArray(acknowledgedRelayUrls) &&
    relayUrls.every((relayUrl) => acknowledgedRelayUrls.includes(relayUrl))
  ) {
    return SHIPPING_JOB_FINISHED
  }
  return Number.isFinite(createdAt) && createdAt >= 0 ? createdAt : 0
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
  profileFrontiers!: EntityTable<ProfileFrontierRow, "pubkey">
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
  localProductShippingOutbox!: EntityTable<LocalProductShippingOutboxRow, "id">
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
    // earlier database (see retired-databases.ts) is not migrated. Each later
    // schema change adds the next version below and leaves this one as it is.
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

    // Version 2 (2026-12-01): two indexes, so the shipping outbox lists
    // pending jobs without reading finished ones and a shipping event's write
    // intent is found without reading every intent, and one table, which
    // keeps the newest signed profile of an account whose profile row was
    // pruned (it starts empty: no row has been pruned before version 2).
    // Every other table is unchanged; write intents already hold
    // `shippingEventIds`.
    this.version(2)
      .stores({
        localProductWriteIntents:
          "id, merchantPubkey, listingJobId, committedAt, *shippingEventIds",
        localProductShippingOutbox:
          "id, merchantPubkey, createdAt, pendingSince",
        profileFrontiers: "pubkey",
      })
      .upgrade((transaction) =>
        transaction
          .table<LocalProductShippingOutboxRow>("localProductShippingOutbox")
          .toCollection()
          .modify((job) => {
            job.pendingSince = shippingJobPendingSince(job)
          })
      )
  }
}

export type DatabaseConnectionState = "open" | "blocked" | "replaced"

/**
 * Handle a schema upgrade made by another tab. When another tab opens a
 * newer version, close this connection for good and report "replaced": code
 * built for this schema must not keep writing to the newer one, which is what
 * Dexie's default does (it closes, then reopens on the next call). The same
 * when this tab opens a database a newer build already upgraded: Dexie then
 * retries the open without a version and succeeds, and no `versionchange`
 * comes. While this tab's own upgrade waits for other tabs to close, report
 * "blocked"; report "open" each time the database opens.
 */
export function watchDatabaseConnection(
  database: Dexie,
  report: (state: DatabaseConnectionState) => void
): void {
  database.on("blocked", () => report("blocked"))
  database.on(
    "ready",
    () => {
      // Dexie stores version n as native version 10n (plus a few when it
      // patches a schema in place); `verno` stays the highest version this
      // build declares.
      const installed = Math.floor(database.backendDB().version / 10)
      if (installed > database.verno) {
        database.close({ disableAutoOpen: true })
        report("replaced")
        return
      }
      report("open")
    },
    true
  )
  database.on("versionchange", () => {
    database.close({ disableAutoOpen: true })
    report("replaced")
    // Skips Dexie's default handler, which would allow the reopen.
    return false
  })
}

export const db = new ConduitDB()

// The root API is frozen, so the page reads the connection state from this
// attribute on <html> (DatabaseUpdateNotice in @conduit-markets/ui shows the notice).
watchDatabaseConnection(db, (state) => {
  if (typeof document === "undefined") return
  document.documentElement.setAttribute("data-database-connection", state)
})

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
