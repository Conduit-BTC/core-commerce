import {
  normalizeProfileSearchText,
  scoreProfileSearchMatch,
  type ProfileSearchMatch,
} from "../identity/profile-search-ranking"
import type { MerchantIdentityView } from "./browse-model"
import type { ProductCatalogSourceMode } from "./catalog-perspective-authors"
import type { Product } from "./model"

export interface DiscoveredSeller {
  pubkey: string
  listingCount: number
  latestListingAt: number
}

export type SellerEligibilityState =
  "loading" | "ready" | "partial" | "unavailable"

export function getSellerEligibilityState(input: {
  authorPubkeys: readonly string[] | undefined
  source: ProductCatalogSourceMode
  followLookupStatus: "idle" | "loading" | "ready" | "error"
  discoveryStale: boolean
}): SellerEligibilityState {
  if (input.authorPubkeys === undefined) {
    return input.followLookupStatus === "error" ? "unavailable" : "loading"
  }
  if (input.source === "conduit") {
    return input.discoveryStale ? "partial" : "ready"
  }
  if (input.followLookupStatus === "error") {
    return input.authorPubkeys.length > 0 ? "partial" : "unavailable"
  }
  if (input.discoveryStale || input.followLookupStatus === "loading") {
    return "partial"
  }
  return "ready"
}

/** Groups discovered listings by author. Variations count toward the parent. */
export function groupDiscoveredSellers(
  products: readonly Product[]
): DiscoveredSeller[] {
  const sellers = new Map<string, DiscoveredSeller>()
  for (const product of products) {
    if (!product.pubkey) continue
    if (product.type === "variation") continue
    const current = sellers.get(product.pubkey)
    const createdAt = product.createdAt ?? 0
    if (!current) {
      sellers.set(product.pubkey, {
        pubkey: product.pubkey,
        listingCount: 1,
        latestListingAt: createdAt,
      })
      continue
    }
    current.listingCount += 1
    current.latestListingAt = Math.max(current.latestListingAt, createdAt)
  }
  return Array.from(sellers.values()).sort(
    (left, right) =>
      right.listingCount - left.listingCount ||
      right.latestListingAt - left.latestListingAt ||
      left.pubkey.localeCompare(right.pubkey)
  )
}

export function filterSellersByName(
  sellers: readonly DiscoveredSeller[],
  getIdentity: (pubkey: string) => MerchantIdentityView,
  query: string
): DiscoveredSeller[] {
  const normalizedQuery = normalizeProfileSearchText(query)
  if (!normalizedQuery) return [...sellers]
  return sellers
    .map((seller, catalogIndex) => {
      const identity = getIdentity(seller.pubkey)
      if (identity.status !== "resolved") return null
      const score = scoreProfileSearchMatch(
        identity.searchProfile ?? {
          pubkey: seller.pubkey,
          displayName: identity.displayName,
        },
        normalizedQuery
      )
      return Number.isFinite(score) ? { seller, score, catalogIndex } : null
    })
    .filter(
      (
        match
      ): match is {
        seller: DiscoveredSeller
        score: number
        catalogIndex: number
      } => match !== null
    )
    .sort(
      (left, right) =>
        left.score - right.score || left.catalogIndex - right.catalogIndex
    )
    .map((match) => match.seller)
}

/** Network account matches that are not already shown as discovered sellers. */
export function excludeDiscoveredSellers(
  matches: readonly ProfileSearchMatch[],
  sellers: readonly DiscoveredSeller[]
): ProfileSearchMatch[] {
  const known = new Set(sellers.map((seller) => seller.pubkey))
  return matches.filter((match) => !known.has(match.pubkey))
}
