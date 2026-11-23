import type { ListingAvailabilityEvaluation } from "./listing-availability"
import type { ProductSchema } from "./product-schema"

export type MerchantProduct = {
  eventId: string
  addressId: string
  dTag: string | null
  eventCreatedAt: number
  sourceRelayUrls: string[]
  product: ProductSchema
  availability: ListingAvailabilityEvaluation
}
