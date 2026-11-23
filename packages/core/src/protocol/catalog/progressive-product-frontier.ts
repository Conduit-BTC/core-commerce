/**
 * Choose the product frontier rendered by Market.
 *
 * Once a progressive read has emitted a cumulative snapshot, that snapshot is
 * authoritative even when it is empty. Falling back to stale network/cache
 * rows after an empty snapshot would resurrect a product retracted by a later
 * tombstone.
 */
export function selectProgressiveProductFrontier<T>(input: {
  hasAuthoritativeProgressiveSnapshot: boolean
  hasAuthoritativeNetworkSnapshot: boolean
  progressiveProducts: T[]
  networkProducts: T[]
  cachedProducts: T[]
}): T[] {
  if (input.hasAuthoritativeProgressiveSnapshot) {
    return input.progressiveProducts
  }
  if (input.hasAuthoritativeNetworkSnapshot) return input.networkProducts
  if (input.progressiveProducts.length > 0) return input.progressiveProducts
  return input.networkProducts.length > 0
    ? input.networkProducts
    : input.cachedProducts
}

/**
 * Treat settled query data as authoritative while the same query refetches.
 * Placeholder data belongs to a previous query key, so it cannot establish
 * the frontier for the new key until that read settles.
 */
export function hasAuthoritativeQuerySnapshot(input: {
  hasData: boolean
  isPlaceholderData: boolean
}): boolean {
  return input.hasData && !input.isPlaceholderData
}
