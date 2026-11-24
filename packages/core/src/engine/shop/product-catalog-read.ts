import { config } from "../../config"
import type { ProductCatalogSourceMode } from "../../protocol/catalog/catalog-perspective-authors"
import type { ProductCatalogScope } from "../../protocol/catalog/product-catalog-read"
import {
  isCommerceReadIncomplete,
  type CommerceQueryMeta,
} from "../catalog/commerce"
import {
  getPublicFeedReadScopeKey,
  type PublicReadScope,
} from "./public-feed-read-scope"

/**
 * The catalog source a shopper starts on (the app's `catalog.defaultSource`
 * setting). Read when called: configuration is not available while modules
 * are being imported.
 */
export function getDefaultCatalogSource(): ProductCatalogSourceMode {
  return config.catalog.defaultSource
}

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

  if (input.usesPerspectiveGraph && input.catalogSource !== "curated") {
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
  const catalogSource = input.catalogSource ?? getDefaultCatalogSource()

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
