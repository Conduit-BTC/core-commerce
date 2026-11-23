import type { Profile } from "../identity/model"
import { getShippingDestinationEligibility } from "../shipping/shipping-option"
import type { ProductCatalogSourceMode } from "./catalog-perspective-authors"
import type { Product } from "./model"
import type { FacetOption } from "./product-facets"
import type { PreparedProductFamily } from "./product-family"
import type { CommerceProductRecord } from "./product-selection"

export type MarketBrowseSortOption = "newest" | "price_asc" | "price_desc"

export interface MarketBrowseSearch {
  merchant?: string[]
  q?: string
  source?: ProductCatalogSourceMode
  sort?: MarketBrowseSortOption
  tag?: string[]
  authRequired?: boolean
}

export interface MerchantIdentityView {
  pubkey: string
  displayName: string
  /** Raw public name fields used only for local matching and ranking. */
  searchProfile?: Pick<Profile, "pubkey" | "name" | "displayName" | "nip05">
  picture?: string
  status: "resolved" | "pending" | "fallback"
  relayHints: string[]
}

export interface MarketProductCardView {
  product: Product
  family?: PreparedProductFamily<CommerceProductRecord>
  merchant: MerchantIdentityView
}

export type ProductShippingPresetEligibility =
  "eligible" | "unknown" | "ineligible"

export function getProductShippingPresetEligibility(
  product: Product,
  destination: { country: string; postalCode: string }
): ProductShippingPresetEligibility {
  if (product.format === "digital") return "eligible"
  const country = destination.country.trim().toUpperCase()
  const countryRules = product.shippingCountryRules ?? []
  const matchingRules = countryRules.filter(
    (rule) => rule.code.trim().toUpperCase() === country
  )
  const advertisedCountries = new Set(
    (product.shippingCountries ?? countryRules.map((rule) => rule.code)).map(
      (code) => code.trim().toUpperCase()
    )
  )
  if (advertisedCountries.size === 0) return "unknown"
  if (!advertisedCountries.has(country)) return "ineligible"
  if (matchingRules.length === 0) return "eligible"
  const result = getShippingDestinationEligibility(destination, [
    {
      eventId: product.id,
      id: product.id,
      pubkey: product.pubkey,
      dTag: product.id,
      title: product.title,
      currency: product.currency,
      price: product.price,
      countries: Array.from(advertisedCountries),
      countryRules,
      service: "standard",
      createdAt: product.createdAt,
      launchUnsupportedTags: [],
    },
  ])
  if (result.eligible === false) return "ineligible"
  if (result.eligible === null) return "unknown"
  return "eligible"
}

export function mergeProductSearchResults(
  catalogProducts: readonly Product[],
  searchProducts: readonly Product[]
): Product[] {
  const byId = new Map<string, Product>()
  for (const product of catalogProducts) byId.set(product.id, product)
  for (const product of searchProducts) byId.set(product.id, product)
  return Array.from(byId.values())
}

export function isPriceSort(sort: MarketBrowseSortOption | undefined): boolean {
  return sort === "price_asc" || sort === "price_desc"
}

export function getRecentPublisherIndexes(
  products: Product[]
): Map<string, number> {
  const indexes = new Map<string, number>()
  for (const product of products) {
    if (!indexes.has(product.pubkey)) {
      indexes.set(product.pubkey, indexes.size)
    }
  }
  return indexes
}

export function sortStoreFacetOptionsByRecentPublisher(
  options: FacetOption[],
  products: Product[]
): FacetOption[] {
  const recentPublisherIndexes = getRecentPublisherIndexes(products)

  return [...options].sort(
    (a, b) =>
      (recentPublisherIndexes.get(a.value) ?? Number.MAX_SAFE_INTEGER) -
      (recentPublisherIndexes.get(b.value) ?? Number.MAX_SAFE_INTEGER)
  )
}

export function getBrowseSearchKey(input: {
  q?: string
  source?: ProductCatalogSourceMode
  selectedTags: readonly string[]
  selectedMerchants: readonly string[]
  sort?: MarketBrowseSortOption
}): string {
  return `${input.q}-${input.source}-${input.selectedTags.slice().sort().join(",")}-${input.sort}-${input.selectedMerchants.slice().sort().join(",")}`
}
