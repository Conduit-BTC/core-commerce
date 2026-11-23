import type { ProductImage, ProductSpecification } from "../protocol/catalog"
import type { Profile } from "../protocol/identity"
import type { EventId, Pubkey, Signature } from "../protocol/kernel"
import type { RelayConfig } from "../protocol/network"
import type { ShippingAddress, ShippingOption } from "../protocol/shipping"
import type { VerifiedNostrEvent } from "../protocol/kernel"
import type { ShippingPolicyQuote } from "../protocol/shipping/shipping-policy-quote"
import type {
  KnownOrderStatus,
  OrderItemFulfillmentSchema,
} from "../protocol/orders/order-schema"
import type {
  ProductShippingOptionReference,
  ProductZapMessagePolicy,
} from "../protocol/catalog/product-schema"

// Plain shared types live in the owning protocol module's model.ts and are
// re-exported here so existing imports of "../types" keep working. The types
// still declared below reference zod-inferred or legacy types and move when
// those do (restructure map, step 4).
export type {
  EventId,
  ProductImage,
  ProductSpecification,
  Profile,
  Pubkey,
  RelayConfig,
  ShippingAddress,
  ShippingOption,
  Signature,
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

// Order types
export type OrderStatus = KnownOrderStatus

export interface Order {
  id: string
  buyerPubkey: Pubkey
  merchantPubkey: Pubkey
  items: OrderItem[]
  status: OrderStatus
  shippingAddress?: ShippingAddress
  invoice?: string
  paidAt?: number
  createdAt: number
  updatedAt: number
}

export interface OrderItem {
  productId: string
  familyProductId?: string
  selectedSpecifications?: ProductSpecification[]
  format: "physical" | "digital"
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
}
