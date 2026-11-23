import { selectLatestFollowListEvent } from "../identity/follow-list"
import type { SignedPublicNostrEvent } from "../kernel/signed-event"

export type ProductCatalogScope = "marketplace" | "storefront"

export function retainedFollowSnapshotSupersedesLive(
  live: Pick<SignedPublicNostrEvent, "id" | "created_at"> | null | undefined,
  retained: Pick<SignedPublicNostrEvent, "id" | "created_at"> | null | undefined
): boolean {
  if (!retained) return false
  if (!live) return true
  if (live.id === retained.id) return false
  return selectLatestFollowListEvent([live, retained])?.id === retained.id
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
