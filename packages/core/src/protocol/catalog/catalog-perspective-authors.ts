/**
 * Which seller pubkeys a marketplace catalog read should cover, given the
 * shopper's chosen source (people they follow, the Conduit seed list, or both)
 * and whichever author evidence is available so far.
 */
export type ProductCatalogSourceMode = "following" | "conduit" | "combined"

export type PerspectiveAuthorSource =
  "refreshed" | "seed" | "cached" | "fallback" | "combined" | "none"

export interface PerspectiveAuthorResolution {
  authorPubkeys: string[] | undefined
  source: PerspectiveAuthorSource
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
