// Media server list (BUD-03, kind 10063): the evidence and resolution types, the server-list codec, list edits, event selection and the preference use rule.

import { kinds } from "nostr-tools"
import {
  compareAccountNetworkRevisions,
  interpretAccountNetworkPreference,
} from "../network/account-network-evidence"
import { type NetworkPreferenceReadbackObservation } from "../network/network-preference-delivery"
import { normalizePublicHttpsUrl } from "../network"
import { isVerifiedNostrEvent, type VerifiedNostrEvent } from "../kernel"
import { DEFAULT_READ_FANOUT } from "../network/relay-plan"
import { type SignedPublicNostrEvent } from "../kernel"

/**
 * BUD-03 ordered Blossom server preferences (kind 10063).
 *
 * Blossom servers are HTTPS origins. They are deliberately kept separate
 * from Nostr relay URLs and are never probed by this module. Later upload
 * code must independently revalidate redirects and resolved network targets.
 */

export const BLOSSOM_SERVER_LIST_KIND = kinds.BlossomServerList
export const MAX_MEDIA_SERVER_READ_RELAYS = DEFAULT_READ_FANOUT
export const MAX_MEDIA_SERVER_PUBLISH_RELAYS = 6
export const MAX_MEDIA_SERVER_FUTURE_SKEW_SECONDS = 5 * 60
export const MEDIA_SERVER_PREFERENCES_STORAGE_VERSION = 1

const MEDIA_SERVER_STORAGE_PREFIX = "conduit:media-server-preferences:v1"
const HEX_PUBKEY = /^[0-9a-f]{64}$/

export type MediaServerTagParseState = "valid" | "empty" | "malformed"

export interface ParsedMediaServerTags {
  state: MediaServerTagParseState
  serverUrls: string[]
  serverTagCount: number
  malformedTagCount: number
  duplicateTagCount: number
}

export interface MediaServerPreferenceEventLike {
  id: string
  pubkey: string
  created_at: number
  kind: number
  tags: readonly (readonly string[])[]
  content: string
}

export interface SelectedMediaServerPreferenceEvent {
  event: VerifiedNostrEvent
  parsed: ParsedMediaServerTags & { state: "valid" }
}

export type MediaServerLookupCoverage = "complete" | "partial" | "unavailable"

export type MediaServerPreferenceStatus =
  | "published"
  | "not_observed"
  | "empty"
  | "malformed"
  | "lookup_partial"
  | "lookup_unavailable"

export interface MediaServerPreferenceRevision {
  eventId: string
  createdAt: number
}

export interface MediaServerPublishedEvidence {
  signedEvent: SignedPublicNostrEvent
  serverUrls: string[]
  sourceRelayUrls: string[]
  observedAt: number
  completeObservedAt?: number
}

export interface MediaServerFrontierEvidence {
  eventId: string
  createdAt: number
  state: MediaServerTagParseState
}

export interface MediaServerLookupEvidence {
  sources?: import("../network/account-network-evidence").AccountNetworkReadEvidence["sources"]
  observedAt: number
  coverage: MediaServerLookupCoverage
  plannedRelayCount: number
  successfulRelayCount: number
  partialRelayCount: number
  failedRelayCount: number
  rejectedEventCount: number
  hadEvent: boolean
  eventId?: string
}

export interface PendingMediaServerPublish {
  signedEvent: SignedPublicNostrEvent
  serverUrls: string[]
  publishRelayUrls: string[]
  acknowledgedRelayUrls: string[]
  rejectedRelayUrls: string[]
  timedOutRelayUrls: string[]
  /** Exact read observations remain separate from publication ACKs. */
  readback?: NetworkPreferenceReadbackObservation[]
  stagedAt: number
}

export interface MediaServerDraftRecord {
  serverUrls: string[]
  baseServerUrls: string[]
  baseEventId: string | null
  updatedAt: number
}

export interface MediaServerPreferenceEvidenceRecord {
  version: typeof MEDIA_SERVER_PREFERENCES_STORAGE_VERSION
  owner: string
  published?: MediaServerPublishedEvidence
  frontier?: MediaServerFrontierEvidence
  /** Exact signed frontier, including empty or malformed replacements. */
  frontierEvent?: SignedPublicNostrEvent
  latestLookup?: MediaServerLookupEvidence
  pending?: PendingMediaServerPublish
  draft?: MediaServerDraftRecord
}

export interface MediaServerPreferenceResolution {
  owner: string
  status: MediaServerPreferenceStatus
  coverage: MediaServerLookupCoverage
  publishedServerUrls: string[]
  publishedRevision: MediaServerPreferenceRevision | null
  frontier: MediaServerFrontierEvidence | null
  sourceRelayUrls: string[]
  observedAt: number
  completeObservedAt: number | null
  stale: boolean
  retained: boolean
  lookup: MediaServerLookupEvidence
  pending: PendingMediaServerPublish | null
}

export interface ReviewedMediaServerEvidence {
  frontierEventId: string | null
  publishedEventId: string | null
}

export type MediaServerPublishOutcome =
  "confirmed" | "partial" | "confirmation_pending" | "rejected" | "failed"

export interface MediaServerPublishResult {
  outcome: MediaServerPublishOutcome
  signedEvent: SignedPublicNostrEvent
  acceptedRelayCount: number
  rejectedRelayCount: number
  timedOutRelayCount: number
  targetRelayCount: number
  confirmed: boolean
  partialAcceptance: boolean
  retryAvailable: boolean
}

export class MediaServerPreferencesError extends Error {
  readonly code:
    | "invalid_owner"
    | "invalid_server"
    | "duplicate_server"
    | "empty_list"
    | "evidence_changed"
    | "evidence_unavailable"
    | "signer_mismatch"
    | "pending_publish"
    | "no_publish_targets"
    | "future_frontier"
    | "invalid_signature"
    | "missing_pending_publish"

  constructor(code: MediaServerPreferencesError["code"], message: string) {
    super(message)
    this.name = "MediaServerPreferencesError"
    this.code = code
  }
}

export function normalizeMediaServerPreferenceOwner(owner: string): string {
  const normalized = owner.trim().toLowerCase()
  if (!HEX_PUBKEY.test(normalized)) {
    throw new MediaServerPreferencesError(
      "invalid_owner",
      "Media server preferences require a valid connected account."
    )
  }
  return normalized
}

/** Return one canonical public HTTPS origin, without a trailing slash. */
export function normalizeBlossomServerRoot(raw: unknown): string | null {
  const safe = normalizePublicHttpsUrl(raw)
  if (!safe) return null

  try {
    const url = new URL(safe)
    if (url.pathname !== "/" || url.search || url.hash) return null
    return url.origin
  } catch {
    return null
  }
}

export function parseBlossomServerListTags(
  tags: readonly (readonly string[])[]
): ParsedMediaServerTags {
  const serverUrls: string[] = []
  const seen = new Set<string>()
  let serverTagCount = 0
  let malformedTagCount = 0
  let duplicateTagCount = 0

  for (const tag of tags) {
    if (tag[0] !== "server") continue
    serverTagCount += 1
    if (tag.length < 2) {
      malformedTagCount += 1
      continue
    }
    const normalized = normalizeBlossomServerRoot(tag[1])
    if (!normalized) {
      malformedTagCount += 1
      continue
    }
    if (seen.has(normalized)) {
      duplicateTagCount += 1
      continue
    }
    seen.add(normalized)
    serverUrls.push(normalized)
  }

  const state: MediaServerTagParseState =
    serverTagCount === 0
      ? "empty"
      : malformedTagCount > 0
        ? "malformed"
        : serverUrls.length > 0
          ? "valid"
          : "malformed"

  return {
    state,
    serverUrls,
    serverTagCount,
    malformedTagCount,
    duplicateTagCount,
  }
}

export function normalizeMediaServerPreferenceList(
  serverUrls: readonly string[],
  options: { allowEmpty?: boolean } = {}
): string[] {
  const normalized: string[] = []
  const seen = new Set<string>()
  for (const raw of serverUrls) {
    const serverUrl = normalizeBlossomServerRoot(raw)
    if (!serverUrl) {
      throw new MediaServerPreferencesError(
        "invalid_server",
        "Enter a public HTTPS server root without credentials, a path, query parameters, or a fragment."
      )
    }
    if (seen.has(serverUrl)) {
      throw new MediaServerPreferencesError(
        "duplicate_server",
        "That media server is already in the ordered list."
      )
    }
    seen.add(serverUrl)
    normalized.push(serverUrl)
  }

  if (!options.allowEmpty && normalized.length === 0) {
    throw new MediaServerPreferencesError(
      "empty_list",
      "Add at least one media server before publishing."
    )
  }
  return normalized
}

export function serializeBlossomServerListTags(
  serverUrls: readonly string[]
): string[][] {
  return normalizeMediaServerPreferenceList(serverUrls).map((serverUrl) => [
    "server",
    serverUrl,
  ])
}

export function compareReplaceable(
  left: Pick<MediaServerPreferenceEventLike, "created_at" | "id">,
  right: Pick<MediaServerPreferenceEventLike, "created_at" | "id">
): number {
  return -compareAccountNetworkRevisions(left, right)
}

function matchingOwnerEvents(
  events: readonly VerifiedNostrEvent[],
  owner: string
): VerifiedNostrEvent[] {
  const normalizedOwner = normalizeMediaServerPreferenceOwner(owner)
  return events
    .filter(
      (event) =>
        isVerifiedNostrEvent(event) &&
        event.kind === BLOSSOM_SERVER_LIST_KIND &&
        event.pubkey.trim().toLowerCase() === normalizedOwner
    )
    .sort(compareReplaceable)
}

export function selectLatestValidBlossomServerListEvent(
  events: readonly VerifiedNostrEvent[],
  owner: string
): SelectedMediaServerPreferenceEvent | null {
  for (const event of matchingOwnerEvents(events, owner)) {
    const parsed = parseBlossomServerListTags(event.tags)
    if (parsed.state === "valid") {
      return {
        event,
        parsed: parsed as ParsedMediaServerTags & { state: "valid" },
      }
    }
  }
  return null
}

export function selectLatestObservedBlossomServerListEvent(
  events: readonly VerifiedNostrEvent[],
  owner: string
): VerifiedNostrEvent | null {
  return matchingOwnerEvents(events, owner)[0] ?? null
}

export function getMediaServerPreferencesStorageKey(owner: string): string {
  return `${MEDIA_SERVER_STORAGE_PREFIX}:${normalizeMediaServerPreferenceOwner(owner)}`
}

export function sameOrderedMediaServerList(
  left: readonly string[],
  right: readonly string[]
): boolean {
  return (
    left.length === right.length &&
    left.every((serverUrl, index) => serverUrl === right[index])
  )
}

export function addMediaServerPreference(
  current: readonly string[],
  raw: string
): string[] {
  const serverUrl = normalizeBlossomServerRoot(raw)
  if (!serverUrl) {
    throw new MediaServerPreferencesError(
      "invalid_server",
      "Enter a public HTTPS server root without credentials, a path, query parameters, or a fragment."
    )
  }
  if (current.includes(serverUrl)) {
    throw new MediaServerPreferencesError(
      "duplicate_server",
      "That media server is already in the ordered list."
    )
  }
  return normalizeMediaServerPreferenceList([...current, serverUrl], {
    allowEmpty: true,
  })
}

export function removeMediaServerPreference(
  current: readonly string[],
  serverUrl: string
): string[] {
  return normalizeMediaServerPreferenceList(
    current.filter((entry) => entry !== serverUrl),
    { allowEmpty: true }
  )
}

export function moveMediaServerPreference(
  current: readonly string[],
  fromIndex: number,
  toIndex: number
): string[] {
  const normalized = normalizeMediaServerPreferenceList(current, {
    allowEmpty: true,
  })
  if (
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(toIndex) ||
    fromIndex < 0 ||
    fromIndex >= normalized.length ||
    toIndex < 0 ||
    toIndex >= normalized.length ||
    fromIndex === toIndex
  ) {
    return normalized
  }
  const next = [...normalized]
  const [moved] = next.splice(fromIndex, 1)
  next.splice(toIndex, 0, moved!)
  return next
}

/** BUD-03 maps its tag states onto the same Account Network evidence contract. */
export function mediaServerPreferenceEvidenceFacts(
  resolution: MediaServerPreferenceResolution
) {
  const candidates = [
    resolution.frontier,
    resolution.publishedRevision && {
      ...resolution.publishedRevision,
      state: "valid" as const,
    },
    resolution.pending && {
      eventId: resolution.pending.signedEvent.id,
      createdAt: resolution.pending.signedEvent.created_at,
      state: "valid" as const,
    },
  ].filter((value): value is MediaServerFrontierEvidence => Boolean(value))
  const frontier = candidates.sort(
    (left, right) =>
      -compareAccountNetworkRevisions(
        { id: left.eventId, created_at: left.createdAt },
        { id: right.eventId, created_at: right.createdAt }
      )
  )[0]
  return interpretAccountNetworkPreference({
    current: frontier && {
      eventId: frontier.eventId,
      state:
        frontier.state === "valid"
          ? "declared"
          : frontier.state === "empty"
            ? "signed_empty"
            : "malformed",
    },
    lastUsableEventId: resolution.publishedRevision?.eventId,
    pendingEventId: resolution.pending?.signedEvent.id,
    lookup: { ...resolution.lookup, coverage: resolution.coverage },
  })
}

/** Prepared preference use; consumers do not infer authority from display status. */
export function selectMediaServerPreferenceUse(
  resolution: MediaServerPreferenceResolution
):
  | { kind: "configured"; serverUrls: string[] }
  | { kind: "incomplete" | "malformed" | "fallback" } {
  const facts = mediaServerPreferenceEvidenceFacts(resolution)
  const serverUrls =
    facts.currentUsable &&
    resolution.pending &&
    facts.currentEventId === resolution.pending.signedEvent.id
      ? resolution.pending.serverUrls
      : resolution.publishedRevision
        ? resolution.publishedServerUrls
        : []
  if (facts.state !== "signed_empty" && serverUrls.length > 0)
    return { kind: "configured", serverUrls: [...serverUrls] }
  if (facts.coverage !== "complete") return { kind: "incomplete" }
  if (facts.state === "malformed") return { kind: "malformed" }
  return facts.scopedAbsent || facts.state === "signed_empty"
    ? { kind: "fallback" }
    : { kind: "incomplete" }
}

export function reviewedEvidenceFromResolution(
  resolution: MediaServerPreferenceResolution
): ReviewedMediaServerEvidence {
  return {
    frontierEventId: resolution.frontier?.eventId ?? null,
    publishedEventId: resolution.publishedRevision?.eventId ?? null,
  }
}

export function toReviewedMediaServerEvidence(
  resolution: MediaServerPreferenceResolution
): ReviewedMediaServerEvidence {
  return reviewedEvidenceFromResolution(resolution)
}

export function selectMediaServerPreferenceCreatedAt(input: {
  frontierCreatedAt: number | null
  nowMs?: () => number
}): number {
  const nowMs = (input.nowMs ?? Date.now)()
  if (!Number.isSafeInteger(nowMs) || nowMs < 0) {
    throw new Error("Media server preference clock is invalid.")
  }
  const nowSeconds = Math.floor(nowMs / 1_000)
  const createdAt =
    input.frontierCreatedAt === null
      ? nowSeconds
      : Math.max(nowSeconds, input.frontierCreatedAt + 1)
  if (
    input.frontierCreatedAt !== null &&
    createdAt > nowSeconds + MAX_MEDIA_SERVER_FUTURE_SKEW_SECONDS
  ) {
    throw new MediaServerPreferencesError(
      "future_frontier",
      "The observed media server preference is too far ahead of this device clock. Check the clock or retry later; no event was signed."
    )
  }
  return createdAt
}

export type MediaServerPreferenceViewStatus =
  "loading" | MediaServerPreferenceStatus

export type MediaServerPublishPhase =
  | "idle"
  | "checking"
  | "awaiting_signature"
  | "publishing"
  | "confirming"
  | "confirmed"
  | "partial"
  | "confirmation_pending"
  | "cancelled"
  | "error"

export interface MediaServerPreferencesView {
  status: MediaServerPreferenceViewStatus
  coverage: MediaServerLookupCoverage
  localServerUrls: string[]
  publishedServerUrls: string[]
  dirty: boolean
  stale: boolean
  retained: boolean
  sourceRelayCount: number
  publishedCreatedAt: number | null
  observedAt: number | null
  completeObservedAt: number | null
  lookupError: string | null
  isLoading: boolean
  isRefetching: boolean
  canPublish: boolean
  publishDisabledReason: string | null
  publishPhase: MediaServerPublishPhase
  publishMessage: string | null
  publishOutcome: MediaServerPublishOutcome | null
  acceptedRelayCount: number
  rejectedRelayCount: number
  timedOutRelayCount: number
  targetRelayCount: number
  retryAvailable: boolean
  pendingSignedListDiffers: boolean
}

export interface MediaServerDraftActionResult {
  ok: boolean
  error?: string
}

export interface UseMediaServerPreferencesResult {
  view: MediaServerPreferencesView
  addServer: (url: string) => MediaServerDraftActionResult
  removeServer: (url: string) => void
  moveServer: (fromIndex: number, toIndex: number) => void
  publish: () => Promise<void>
  retryPublish: () => Promise<void>
  refetch: () => void
}
