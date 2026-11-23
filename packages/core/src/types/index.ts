import type {
  Product,
  ProductImage,
  ProductSpecification,
} from "../protocol/catalog"
import type { Profile } from "../protocol/identity"
import type { EventId, Pubkey, Signature } from "../protocol/kernel"
import type { RelayConfig } from "../protocol/network"
import type { Order, OrderItem, OrderStatus } from "../protocol/orders"
import type { ShippingAddress, ShippingOption } from "../protocol/shipping"

// Plain shared types live in the owning protocol module's model.ts and are
// re-exported here so existing imports of "../types" keep working.
export type {
  EventId,
  Order,
  OrderItem,
  OrderStatus,
  Product,
  ProductImage,
  ProductSpecification,
  Profile,
  Pubkey,
  RelayConfig,
  ShippingAddress,
  ShippingOption,
  Signature,
}
