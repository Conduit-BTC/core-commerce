import {
  diversifyMerchantProductOrder,
  formatNpub,
  getProductShippingPresetEligibility,
  getProfileName,
  isPriceSort,
  normalizePublicMediaUrl,
  type CommerceProductRecord,
  type MarketBrowseSortOption,
  type MerchantIdentityView,
  type PreparedProductFamily,
  type PricingRateInput,
  type Product,
  type Profile,
} from "@conduit/core"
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

export function getPendingMerchantName(pubkey: string): string {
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
