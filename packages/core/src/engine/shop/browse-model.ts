import type { ProductCatalogSourceMode } from "../../protocol/catalog/catalog-perspective-authors"
import { getCatalogAuthorKey } from "../../protocol/catalog/product-catalog-read"
import {
  isCommerceReadIncomplete,
  type CommerceFreshnessMeta,
} from "../catalog/commerce"
import {
  getPublicFeedReadScopeKey,
  type PublicReadScope,
} from "./public-feed-read-scope"

export async function refreshMarketBrowseData(input: {
  globalSearchEnabled: boolean
  refreshCatalog: () => unknown
  refreshGlobalSearch: () => unknown
}): Promise<void> {
  const refreshGlobalSearch = () =>
    input.globalSearchEnabled
      ? Promise.resolve(input.refreshGlobalSearch())
      : Promise.resolve()

  await Promise.all([
    Promise.resolve(input.refreshCatalog()),
    refreshGlobalSearch(),
  ])
}

type BrowseFreshnessMeta = CommerceFreshnessMeta

export function isMarketBrowseRefreshStale(input: {
  catalogMeta: BrowseFreshnessMeta | null | undefined
  catalogError: unknown
  catalogPaused: boolean
  discoveryStale: boolean
  globalSearchEnabled: boolean
  globalSearchMeta: BrowseFreshnessMeta | null | undefined
  globalSearchError: unknown
  globalSearchPaused: boolean
}): boolean {
  return (
    isCommerceReadIncomplete(input.catalogMeta) ||
    !!input.catalogError ||
    input.catalogPaused ||
    input.discoveryStale ||
    (input.globalSearchEnabled &&
      (isCommerceReadIncomplete(input.globalSearchMeta) ||
        !!input.globalSearchError ||
        input.globalSearchPaused))
  )
}

export function getGlobalProductSearchQueryKey(input: {
  readScope?: PublicReadScope
  query: string
  pubkey: string | null
  catalogSource: ProductCatalogSourceMode
  anonymous: boolean
  authorPubkeys: readonly string[] | undefined
}) {
  return [
    "market-global-product-search",
    getPublicFeedReadScopeKey("public_feed"),
    input.query,
    input.pubkey,
    input.catalogSource,
    input.anonymous ? "anonymous" : "connected",
    getCatalogAuthorKey(input.authorPubkeys),
  ] as const
}
