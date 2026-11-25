// Cached shipping deletion tombstones: which candidate rows replace or extend the retained ones.

import type { CachedProductTombstone } from "../catalog"
import { selectTombstoneUpdates } from "../catalog/cached-product-tombstone"

/** Unique and sorted. */
export function sortedUniqueStrings(values: readonly string[]): string[] {
  return Array.from(new Set(values)).sort()
}

export function selectShippingTombstoneUpdates(
  rows: readonly CachedProductTombstone[],
  existingRows: readonly CachedProductTombstone[]
): CachedProductTombstone[] {
  return selectTombstoneUpdates(rows, existingRows, sortedUniqueStrings)
}
