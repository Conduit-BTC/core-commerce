import {
  isCommerceReadIncomplete,
  type CommerceFreshnessMeta,
} from "../catalog/commerce"

/**
 * An empty directory is authoritative only after a completed catalog read.
 * Existing sellers remain useful during a degraded refresh, while a cold
 * unavailable read must not be presented as confirmed absence.
 */
export function isSellerDirectoryUnavailable(input: {
  hasSellers: boolean
  isFetching: boolean
  error: unknown
  meta: CommerceFreshnessMeta | null
  isRefreshPaused: boolean
  discoveryStale: boolean
}): boolean {
  if (input.hasSellers || input.isFetching) return false
  return isSellerCatalogEvidenceIncomplete(input)
}

/**
 * Retained sellers stay usable while this signal preserves evidence that the
 * active catalog read is stale, partial, paused, or unavailable.
 */
export function isSellerCatalogEvidenceIncomplete(input: {
  error: unknown
  meta: CommerceFreshnessMeta | null
  isRefreshPaused: boolean
  discoveryStale: boolean
}): boolean {
  return (
    !!input.error ||
    !input.meta ||
    input.isRefreshPaused ||
    input.discoveryStale ||
    isCommerceReadIncomplete(input.meta)
  )
}
