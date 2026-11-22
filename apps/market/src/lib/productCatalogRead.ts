import {
  getPublicFeedReadScopeKey,
  isCommerceReadIncomplete,
  selectLatestFollowListEvent,
  type CommerceQueryMeta,
  type SignedPublicNostrEvent,
  type PublicReadScope,
} from "@conduit/core"

export type ProductCatalogScope = "marketplace" | "storefront"
export type ProductCatalogSourceMode = "following" | "conduit" | "combined"
export const DEFAULT_MARKET_CATALOG_SOURCE: ProductCatalogSourceMode =
  "combined"

export interface ProductCatalogReadInput {
  readScope?: PublicReadScope
  scope: ProductCatalogScope
  catalogSource?: ProductCatalogSourceMode
  merchantPubkey?: string
  perspectivePubkey?: string | null
  seedAuthorPubkeys?: string[]
  textQuery?: string
  tags?: string[]
  tag?: string
  sort?: string
  limit?: number
}

export type PerspectiveAuthorSource =
  "refreshed" | "seed" | "cached" | "fallback" | "combined" | "none"

export interface PerspectiveAuthorResolution {
  authorPubkeys: string[] | undefined
  source: PerspectiveAuthorSource
}

export interface PendingProgressiveRefresh {
  fromDiscoveryKey: string
  resolve: () => void
}

/** A refresh waits for the pass after its starting key, unless canceled. */
export function settlePendingProgressiveRefreshes(
  pending: readonly PendingProgressiveRefresh[],
  settledDiscoveryKey?: string
): PendingProgressiveRefresh[] {
  const remaining: PendingProgressiveRefresh[] = []
  for (const refresh of pending) {
    if (refresh.fromDiscoveryKey === settledDiscoveryKey) {
      remaining.push(refresh)
    } else {
      refresh.resolve()
    }
  }
  return remaining
}

export function retainedFollowSnapshotSupersedesLive(
  live: Pick<SignedPublicNostrEvent, "id" | "created_at"> | null | undefined,
  retained: Pick<SignedPublicNostrEvent, "id" | "created_at"> | null | undefined
): boolean {
  if (!retained) return false
  if (!live) return true
  if (live.id === retained.id) return false
  return selectLatestFollowListEvent([live, retained])?.id === retained.id
}

export async function refreshProductCatalogSources(input: {
  queryEnabled: boolean
  networkEnabled: boolean
  catalogReady: boolean
  streamsNetwork: boolean
  usesPerspectiveGraph: boolean
  catalogSource: ProductCatalogSourceMode
  refreshPerspectiveAuthors: () => boolean | Promise<boolean>
  restartNetworkStream: () => unknown
  refreshNetwork: () => unknown
  refreshCache: () => unknown
}): Promise<void> {
  if (!input.queryEnabled) return

  if (input.usesPerspectiveGraph && input.catalogSource !== "conduit") {
    const authorSetChanged = await input.refreshPerspectiveAuthors()
    if (authorSetChanged) return
  }

  if (!input.catalogReady) return
  const networkRefresh = !input.networkEnabled
    ? undefined
    : input.streamsNetwork
      ? input.restartNetworkStream()
      : input.refreshNetwork()
  await Promise.all([
    Promise.resolve(networkRefresh),
    Promise.resolve(input.refreshCache()),
  ])
}

export function isProductDiscoveryReadIncomplete(
  meta: Pick<CommerceQueryMeta, "stale" | "degraded" | "capped"> | undefined
): boolean {
  return isCommerceReadIncomplete(meta)
}

export function isPerspectiveMarketplaceRead(
  input: Pick<ProductCatalogReadInput, "scope" | "merchantPubkey">
): boolean {
  return input.scope === "marketplace" && !input.merchantPubkey
}

export function resolvePerspectiveAuthorPubkeys(input: {
  usesPerspectiveGraph: boolean
  sourceMode?: ProductCatalogSourceMode
  perspectivePubkey?: string | null
  refreshedAuthorPubkeys?: readonly string[]
  seedAuthorPubkeys?: readonly string[]
  cachedAuthorPubkeys?: readonly string[]
  fallbackAuthorPubkeys?: readonly string[]
  followLookupSettled?: boolean
}): PerspectiveAuthorResolution {
  const refreshed = uniquePerspectiveAuthors(
    input.refreshedAuthorPubkeys,
    input.perspectivePubkey
  )
  const cached = uniquePerspectiveAuthors(
    input.cachedAuthorPubkeys,
    input.perspectivePubkey
  )
  const fallback = uniquePerspectiveAuthors(
    input.fallbackAuthorPubkeys,
    input.perspectivePubkey
  )
  const sourceMode = input.sourceMode ?? "following"
  const hasRefreshedAuthors = input.refreshedAuthorPubkeys !== undefined
  const hasCachedAuthors = input.cachedAuthorPubkeys !== undefined

  if (input.usesPerspectiveGraph && sourceMode === "conduit") {
    const seeded = uniquePerspectiveAuthors(
      input.seedAuthorPubkeys,
      input.perspectivePubkey
    )
    if (seeded.length > 0) return { authorPubkeys: seeded, source: "seed" }
    if (fallback.length > 0) {
      return { authorPubkeys: fallback, source: "fallback" }
    }
    return { authorPubkeys: undefined, source: "none" }
  }

  if (input.usesPerspectiveGraph && sourceMode === "combined") {
    if (hasRefreshedAuthors) {
      if (refreshed.length > 0) {
        return {
          authorPubkeys: includePerspectiveAuthor(
            uniquePerspectiveAuthors(
              [...refreshed, ...fallback],
              input.perspectivePubkey
            ),
            input.perspectivePubkey
          ),
          source: fallback.length > 0 ? "combined" : "refreshed",
        }
      }
    } else {
      const seeded = uniquePerspectiveAuthors(
        input.seedAuthorPubkeys,
        input.perspectivePubkey
      )
      if (seeded.length > 0) {
        return {
          authorPubkeys: includePerspectiveAuthor(
            uniquePerspectiveAuthors(
              [...seeded, ...fallback],
              input.perspectivePubkey
            ),
            input.perspectivePubkey
          ),
          source: fallback.length > 0 ? "combined" : "seed",
        }
      }
      if (hasCachedAuthors && cached.length > 0) {
        return {
          authorPubkeys: includePerspectiveAuthor(
            uniquePerspectiveAuthors(
              [...cached, ...fallback],
              input.perspectivePubkey
            ),
            input.perspectivePubkey
          ),
          source: fallback.length > 0 ? "combined" : "cached",
        }
      }
    }

    if (fallback.length > 0) {
      return {
        authorPubkeys: includePerspectiveAuthor(
          fallback,
          input.perspectivePubkey
        ),
        source: "fallback",
      }
    }
    const normalizedPerspective = normalizePubkey(input.perspectivePubkey)
    if (normalizedPerspective) {
      return { authorPubkeys: [normalizedPerspective], source: "combined" }
    }
  }

  if (hasRefreshedAuthors) {
    return refreshed.length > 0
      ? { authorPubkeys: refreshed, source: "refreshed" }
      : { authorPubkeys: [], source: "none" }
  }
  const seeded = uniquePerspectiveAuthors(
    input.seedAuthorPubkeys,
    input.perspectivePubkey
  )
  if (seeded.length > 0) return { authorPubkeys: seeded, source: "seed" }
  if (hasCachedAuthors) {
    return cached.length > 0
      ? { authorPubkeys: cached, source: "cached" }
      : { authorPubkeys: [], source: "none" }
  }
  if (input.usesPerspectiveGraph && input.followLookupSettled) {
    return { authorPubkeys: [], source: "none" }
  }
  if (!input.usesPerspectiveGraph) {
    return { authorPubkeys: undefined, source: "none" }
  }
  return { authorPubkeys: undefined, source: "none" }
}

function normalizePubkey(value: string | null | undefined): string | null {
  const normalized = value?.trim().toLowerCase()
  return normalized && /^[0-9a-f]{64}$/.test(normalized) ? normalized : null
}

function uniquePerspectiveAuthors(
  pubkeys: readonly string[] | undefined,
  perspectivePubkey?: string | null
): string[] {
  return Array.from(
    new Set(pubkeys?.map(normalizePubkey).filter(Boolean) as string[])
  )
    .filter((pubkey) => pubkey !== normalizePubkey(perspectivePubkey))
    .sort()
}

function includePerspectiveAuthor(
  pubkeys: readonly string[],
  perspectivePubkey?: string | null
): string[] {
  const normalizedPerspective = normalizePubkey(perspectivePubkey)
  return Array.from(
    new Set([
      ...pubkeys,
      ...(normalizedPerspective ? [normalizedPerspective] : []),
    ])
  ).sort()
}

export function getCatalogAuthorPubkeys(
  perspectiveAuthorPubkeys: string[] | undefined
): string[] | undefined {
  if (!perspectiveAuthorPubkeys) return undefined
  return Array.from(new Set(perspectiveAuthorPubkeys)).sort()
}

export function getCatalogAuthorKey(
  authorPubkeys: readonly string[] | undefined
): string {
  return authorPubkeys === undefined
    ? "unscoped"
    : `authors:${Array.from(new Set(authorPubkeys)).sort().join(",")}`
}

/** Marketplace owners always read the public feed; storefronts remain opt-in. */
export function getProductCatalogReadScope(
  input: Pick<ProductCatalogReadInput, "scope" | "readScope">
): PublicReadScope | undefined {
  return input.scope === "marketplace" ? "public_feed" : input.readScope
}

export function getProductCatalogQueryKey(
  input: ProductCatalogReadInput,
  source: "cache" | "network"
) {
  const perspectiveMarketplace = isPerspectiveMarketplaceRead(input)
  const catalogSource = input.catalogSource ?? DEFAULT_MARKET_CATALOG_SOURCE

  return [
    "progressive-products",
    source,
    ...(source === "network"
      ? [getPublicFeedReadScopeKey(getProductCatalogReadScope(input))]
      : []),
    input.scope,
    input.scope === "marketplace"
      ? (input.merchantPubkey ?? "all")
      : input.merchantPubkey,
    perspectiveMarketplace
      ? (input.perspectivePubkey ?? "market-perspective")
      : input.scope === "marketplace"
        ? (input.perspectivePubkey ?? "market-perspective")
        : "storefront",
    // The caller appends the resolved catalog-author key. Raw seed identity is
    // intentionally excluded: tag order, duplicates, and self-only changes do
    // not alter the actual catalog and must not restart its progressive read.
    perspectiveMarketplace || input.scope === "marketplace"
      ? "resolved-authors-appended"
      : "storefront",
    perspectiveMarketplace ? catalogSource : "scoped",
    perspectiveMarketplace ? "" : (input.textQuery ?? ""),
    perspectiveMarketplace
      ? ""
      : input.scope === "marketplace"
        ? (input.tags ?? []).join(",")
        : (input.tag ?? ""),
    perspectiveMarketplace ? "newest" : (input.sort ?? "newest"),
    input.limit ?? "default",
  ] as const
}
