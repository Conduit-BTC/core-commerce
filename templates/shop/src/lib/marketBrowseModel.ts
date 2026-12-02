import {
  diversifyMerchantProductOrder,
  formatNpub,
  getProductShippingPresetEligibility,
  getProfileName,
  isPriceSort,
  isProductDiscoveryReadIncomplete,
  normalizePublicMediaUrl,
  type CommerceProductRecord,
  type FollowListResult,
  type MarketBrowseSortOption,
  type MerchantIdentityView,
  type PreparedProductFamily,
  type PricingRateInput,
  type Product,
  type Profile,
} from "@conduit-markets/core"
import { compareCommercePrices, getComparablePriceValue } from "./pricing"

type ProductFamiliesById = Record<
  string,
  PreparedProductFamily<CommerceProductRecord>
>

function getBrowsePriceProduct(
  product: Product,
  familiesByProductId: ProductFamiliesById
): Product {
  return (
    familiesByProductId[product.id]?.priceSummary.minimum?.product ?? product
  )
}

/**
 * The shopper's follow list is not settled yet: the read found none and was
 * incomplete (a relay failed, timed out or capped it), so it is read again.
 * A complete read that found none is a shopper who follows nobody: settled.
 */
export function isFollowListUnconfirmed(
  result: FollowListResult | undefined
): boolean {
  return (
    !!result &&
    !result.meta.eventObserved &&
    isProductDiscoveryReadIncomplete(result.meta)
  )
}

/**
 * The catalog's sellers from follows are not settled: the follow-list read
 * was incomplete or found no list it could confirm, or a newer list retained
 * on this device supersedes what relays returned. The products page then
 * says the catalog may be incomplete instead of "No product listings".
 */
export function isFollowListDiscoveryStale(input: {
  enabled: boolean
  result: FollowListResult | undefined
  retainedSupersedesLive: boolean
}): boolean {
  if (!input.enabled) return false
  return (
    isProductDiscoveryReadIncomplete(input.result?.meta) ||
    isFollowListUnconfirmed(input.result) ||
    input.retainedSupersedesLive
  )
}

function getPendingMerchantName(pubkey: string): string {
  return `Merchant ${formatNpub(pubkey, 6)}`
}

export function getMerchantIdentityView(
  pubkey: string,
  profile: Profile | undefined,
  relayHints: readonly string[] | undefined,
  options: { lookupSettled?: boolean } = {}
): MerchantIdentityView {
  const profileName = getProfileName(profile)
  const fallbackName = getPendingMerchantName(pubkey)
  const picture = normalizePublicMediaUrl(profile?.picture)

  return {
    pubkey,
    displayName: profileName ?? fallbackName,
    searchProfile: profile
      ? {
          pubkey: profile.pubkey,
          name: profile.name,
          displayName: profile.displayName,
          nip05: profile.nip05,
        }
      : undefined,
    picture: picture || undefined,
    status: profileName
      ? "resolved"
      : options.lookupSettled
        ? "fallback"
        : "pending",
    relayHints: [...(relayHints ?? [])],
  }
}

export function getMerchantIdentityFromMap(
  pubkey: string,
  profiles: Record<string, Profile | undefined>,
  relayHintsByPubkey: Record<string, string[] | undefined>,
  lookupSettledByPubkey: Record<string, boolean | undefined> = {}
): MerchantIdentityView {
  return getMerchantIdentityView(
    pubkey,
    profiles[pubkey],
    relayHintsByPubkey[pubkey],
    { lookupSettled: lookupSettledByPubkey[pubkey] }
  )
}

export function sortBrowseProducts(
  products: Product[],
  sort: MarketBrowseSortOption | undefined,
  btcUsdRate: PricingRateInput,
  familiesByProductId: ProductFamiliesById = {},
  destination?: { country: string; postalCode: string } | null
): Product[] {
  switch (sort) {
    case "price_asc":
      return Array.from(products).sort(
        (a, b) =>
          compareCommercePrices(
            getBrowsePriceProduct(a, familiesByProductId),
            getBrowsePriceProduct(b, familiesByProductId),
            btcUsdRate,
            "asc"
          ) || b.createdAt - a.createdAt
      )
    case "price_desc":
      return Array.from(products).sort(
        (a, b) =>
          compareCommercePrices(
            getBrowsePriceProduct(a, familiesByProductId),
            getBrowsePriceProduct(b, familiesByProductId),
            btcUsdRate,
            "desc"
          ) || b.createdAt - a.createdAt
      )
    case "newest":
    default: {
      const newest = Array.from(products).sort(
        (a, b) => b.createdAt - a.createdAt
      )
      if (!destination) return diversifyMerchantProductOrder(newest)
      return (["eligible", "unknown", "ineligible"] as const).flatMap(
        (eligibility) =>
          diversifyMerchantProductOrder(
            newest.filter(
              (product) =>
                getProductShippingPresetEligibility(product, destination) ===
                eligibility
            )
          )
      )
    }
  }
}

export function hasUnavailablePriceForBrowseSort(
  products: Product[],
  sort: MarketBrowseSortOption | undefined,
  btcUsdRate: PricingRateInput,
  familiesByProductId: ProductFamiliesById = {}
): boolean {
  if (!isPriceSort(sort)) return false
  return products.some(
    (product) =>
      getComparablePriceValue(
        getBrowsePriceProduct(product, familiesByProductId),
        btcUsdRate
      ) === null
  )
}

export function getStoreTriggerLabel(selectedMerchants: readonly string[]) {
  if (selectedMerchants.length === 0) return "All merchants"
  if (selectedMerchants.length === 1) return "1 merchant"
  return `${selectedMerchants.length} merchants`
}

/**
 * What the products page says when a complete read found no listings. While
 * the curated seller list is empty it also says where to add sellers.
 */
export function getEmptyCatalogMessage({
  isSearching,
  isRemoteSearchEligible,
  curatedListEmpty,
}: {
  isSearching: boolean
  isRemoteSearchEligible: boolean
  curatedListEmpty: boolean
}): string {
  if (isSearching) {
    return isRemoteSearchEligible
      ? "No matching products found in this Market view."
      : "No cached products match this search."
  }
  return curatedListEmpty
    ? "No product listings found yet. Add sellers' keys to src/data/market-merchants.json to show their products."
    : "No product listings found yet."
}
