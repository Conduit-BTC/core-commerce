import type {
  CachedProduct,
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
  ProductListingDeliveryJob,
} from "../protocol/catalog"
import type { LocalProductShippingJob } from "../protocol/shipping"
import type {
  CachedProfile,
  CachedOwnContactListSnapshot,
  CachedShopperTrustSignal,
  CachedShopperTrustSnapshot,
} from "../protocol/identity"
import type { StoredMessage } from "../protocol/messaging"
import type { CachedRelayList } from "../protocol/network"
import type {
  CachedOrderMessage,
  OrderRelayDeliveryStatus,
  MerchantInventoryAcceptedOrder,
} from "../protocol/orders"
import type { OrderLifecycle } from "../protocol/checkout"

// Record types owned by a protocol module live in that module's model.ts and
// are re-exported here so existing imports of "../db" keep working.
export type {
  CachedProduct,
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
  ProductListingDeliveryJob,
}
export type { LocalProductShippingJob }
export type {
  CachedProfile,
  CachedOwnContactListSnapshot,
  CachedShopperTrustSignal,
  CachedShopperTrustSnapshot,
}
export type { StoredMessage }
export type { CachedRelayList }
export type {
  CachedOrderMessage,
  OrderRelayDeliveryStatus,
  MerchantInventoryAcceptedOrder,
}
export type { OrderLifecycle }

export {
  ConduitDB,
  subscribeToWalletDescriptorChanges,
} from "../platform-web/storage-dexie/database"
