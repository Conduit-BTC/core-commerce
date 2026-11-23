// NIP-02 follow-list rules: p-tag extraction, latest-list selection, timestamp plausibility, social summary and update tags.
import type { VerifiedNostrEvent } from "../kernel"

export type FollowListEventLike = {
  id?: string
  pubkey?: string
  created_at?: number
  content?: string
  tags?: readonly (readonly string[])[]
}

export interface MerchantTrustSocialSummary {
  merchantFollowingCount: number
  viewerFollowsMerchant: boolean | null
  merchantFollowsViewer: boolean | null
  mutualFollowCount: number | null
}

export const CONTACT_LIST_WRITES_AVAILABLE: boolean = true
export const CONTACT_LIST_WRITE_UNAVAILABLE_MESSAGE =
  "Follow updates are temporarily paused while contact-list safety is upgraded."

export class ContactListWriteUnavailableError extends Error {
  readonly code = "contact_list_writes_unavailable"

  constructor() {
    super(CONTACT_LIST_WRITE_UNAVAILABLE_MESSAGE)
    this.name = "ContactListWriteUnavailableError"
  }
}

export type FollowListCoverageState = "complete" | "limited" | "unavailable"

/**
 * Signature-validated owner contact-list evidence retained locally.
 *
 * The signed event preserves the distinction between a cache miss and an
 * observed contact list with no `p` tags. Consumers may use this snapshot to
 * prepare reads while live relay discovery continues, but should keep the
 * live read's freshness and coverage state authoritative.
 */
export interface RetainedOwnFollowListSnapshot {
  pubkey: string
  event: VerifiedNostrEvent
  sourceRelayUrls: string[]
  state: "observed" | "pending"
}

const FOLLOW_LIST_FUTURE_TOLERANCE_SECONDS = 5 * 60

export class FollowListEvidenceUnavailableError extends Error {
  constructor() {
    super("Retained follow-list verification is unavailable. Retry the read.")
    this.name = "FollowListEvidenceUnavailableError"
  }
}

export function normalizeHexPubkey(value: string | undefined): string | null {
  const trimmed = value?.trim().toLowerCase()
  if (!trimmed || !/^[0-9a-f]{64}$/.test(trimmed)) return null
  return trimmed
}

export function extractFollowPubkeys(
  tags: readonly (readonly string[])[] | undefined
): string[] {
  const seen = new Set<string>()

  for (const tag of tags ?? []) {
    if (tag[0] !== "p") continue
    const pubkey = normalizeHexPubkey(tag[1])
    if (pubkey) seen.add(pubkey)
  }

  return Array.from(seen)
}

export function selectLatestFollowListEvent<T extends FollowListEventLike>(
  events: Iterable<T>
): T | undefined {
  return Array.from(events).sort((a, b) => {
    const timestampDelta = (b.created_at ?? 0) - (a.created_at ?? 0)
    if (timestampDelta !== 0) return timestampDelta

    // NIP-01 resolves replaceable-event timestamp ties to the lowest id.
    const aId = a.id ?? "\uffff"
    const bId = b.id ?? "\uffff"
    return aId < bId ? -1 : aId > bId ? 1 : 0
  })[0]
}

export function isPlausibleFollowListEventTimestamp(
  event: Pick<FollowListEventLike, "created_at"> | null | undefined,
  now: () => number = Date.now
): boolean {
  if (event?.created_at === undefined) return false
  const latestAllowedTimestamp =
    Math.floor(now() / 1_000) + FOLLOW_LIST_FUTURE_TOLERANCE_SECONDS
  return event.created_at <= latestAllowedTimestamp
}

export function getFollowListPubkeySet(
  event: FollowListEventLike | null | undefined
): Set<string> {
  return new Set(extractFollowPubkeys(event?.tags))
}

export function buildMerchantTrustSocialSummary({
  viewerFollowPubkeys,
  merchantFollowPubkeys,
  merchantPubkey,
  viewerPubkey,
}: {
  viewerFollowPubkeys?: Iterable<string> | null
  merchantFollowPubkeys?: Iterable<string> | null
  merchantPubkey: string
  viewerPubkey?: string | null
}): MerchantTrustSocialSummary {
  const normalizedMerchantPubkey = normalizeHexPubkey(merchantPubkey)
  const normalizedViewerPubkey = normalizeHexPubkey(viewerPubkey ?? undefined)
  const viewerFollows = new Set(
    Array.from(viewerFollowPubkeys ?? [])
      .map((pubkey) => normalizeHexPubkey(pubkey))
      .filter(Boolean) as string[]
  )
  const merchantFollows = new Set(
    Array.from(merchantFollowPubkeys ?? [])
      .map((pubkey) => normalizeHexPubkey(pubkey))
      .filter(Boolean) as string[]
  )
  let mutualFollowCount: number | null = null

  if (viewerFollowPubkeys && merchantFollowPubkeys) {
    mutualFollowCount = 0
    for (const pubkey of viewerFollows) {
      if (merchantFollows.has(pubkey)) mutualFollowCount += 1
    }
  }

  return {
    merchantFollowingCount: merchantFollows.size,
    viewerFollowsMerchant:
      normalizedMerchantPubkey && viewerFollowPubkeys
        ? viewerFollows.has(normalizedMerchantPubkey)
        : null,
    merchantFollowsViewer:
      normalizedViewerPubkey && merchantFollowPubkeys
        ? merchantFollows.has(normalizedViewerPubkey)
        : null,
    mutualFollowCount,
  }
}

function copyMutableTags(
  tags: readonly (readonly string[])[] | undefined
): string[][] {
  return (tags ?? []).map((tag) => [...tag])
}

export function buildContactListUpdateTags({
  currentTags,
  targetPubkey,
  shouldFollow,
}: {
  currentTags: readonly (readonly string[])[] | undefined
  targetPubkey: string
  shouldFollow: boolean
}): string[][] {
  const normalizedTargetPubkey = normalizeHexPubkey(targetPubkey)
  if (!normalizedTargetPubkey) {
    throw new Error("Cannot update a follow list with an invalid target pubkey")
  }

  const nextTags = copyMutableTags(currentTags)
  const currentFollowPubkeys = getFollowListPubkeySet({ tags: currentTags })
  const alreadyFollowing = currentFollowPubkeys.has(normalizedTargetPubkey)

  if (shouldFollow && !alreadyFollowing) {
    nextTags.push(["p", normalizedTargetPubkey])
  }
  if (!shouldFollow && alreadyFollowing) {
    for (let index = nextTags.length - 1; index >= 0; index -= 1) {
      const tag = nextTags[index]
      if (
        tag[0] === "p" &&
        normalizeHexPubkey(tag[1]) === normalizedTargetPubkey
      ) {
        nextTags.splice(index, 1)
      }
    }
  }

  return nextTags
}
