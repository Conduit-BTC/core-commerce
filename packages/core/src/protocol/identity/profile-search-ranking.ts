// Profile search rules: query normalisation, name scoring, ranking, evidence and relay plan capping.
import type { Profile } from "./model"
import type { ProfileFrontier } from "./profile-frontier"

export const PROFILE_SEARCH_MIN_QUERY_LENGTH = 1
/**
 * Relays index kind-0 text. A single character matches most of the network,
 * so the relay read starts one character later than the device scan; a short
 * query still answers from the cache instead of being ignored. The default,
 * and the floor, of the app's `search.minRemoteQueryLength`.
 */
export const PROFILE_SEARCH_MIN_NETWORK_QUERY_LENGTH = 2
export const PROFILE_SEARCH_DEFAULT_LIMIT = 5

/**
 * One settled query must finish within a single bounded read window. Relay
 * lists grow with the account's own NIP-65 settings, so the plan keeps the
 * configured search indexes first and takes at most this many relays.
 */
export const PROFILE_SEARCH_MAX_RELAYS = 4
/**
 * The cached phase must answer while listings are still being written, and an
 * open write transaction on the products store can hold a seller lookup for
 * hundreds of milliseconds. Past this budget the phase answers with the
 * seller flags it already knows and lets the lookup finish in the background.
 */
export const CACHED_SELLER_LOOKUP_BUDGET_MS = 200

/**
 * Bounded read outcome for one settled query. A completed plan that observed
 * nothing is `absent_within_scope`; it is never proof that no account exists.
 * Any relay that answered partially, hit the filter limit, or returned events
 * that failed verification keeps the read `lookup_partial`.
 */
export type ProfileSearchEvidence =
  | "not_queried"
  | "present_current"
  | "absent_within_scope"
  | "lookup_partial"
  | "lookup_unavailable"

export type ProfileSearchSource = "local_cache" | "network" | "both"

/**
 * Outcome of one device-local read. A failed read is reported, never folded
 * into an empty answer: "nothing is stored here" and "this device could not
 * be read" lead to different user decisions.
 */
export type ProfileSearchDeviceReadState =
  "not_read" | "read" | "partial" | "unavailable"

export interface ProfileSearchDeviceEvidence {
  /** Scan of the local profile cache. */
  profileCache: ProfileSearchDeviceReadState
  /** Seller flags read from the local listing store. */
  sellerFlags: ProfileSearchDeviceReadState
  /** Reconciliation of relay answers against cached kind-0 frontiers. */
  cachedFrontiers: ProfileSearchDeviceReadState
}

/**
 * A relay answered with a newer kind-0 for this pubkey that does not match
 * the query. It retires an older cached match for the same account.
 */
export interface ProfileSearchSupersededProfile {
  pubkey: string
  frontier: ProfileFrontier
}

const DEVICE_READ_RANK: Record<ProfileSearchDeviceReadState, number> = {
  not_read: 0,
  read: 1,
  partial: 2,
  unavailable: 3,
}

function mergeProfileSearchDeviceReadStates(
  left: ProfileSearchDeviceReadState,
  right: ProfileSearchDeviceReadState
): ProfileSearchDeviceReadState {
  return DEVICE_READ_RANK[left] >= DEVICE_READ_RANK[right] ? left : right
}

export function mergeProfileSearchDeviceEvidence(
  left: ProfileSearchDeviceEvidence | undefined,
  right: ProfileSearchDeviceEvidence | undefined
): ProfileSearchDeviceEvidence {
  const base = left ?? emptyDeviceEvidence()
  const other = right ?? emptyDeviceEvidence()
  return {
    profileCache: mergeProfileSearchDeviceReadStates(
      base.profileCache,
      other.profileCache
    ),
    sellerFlags: mergeProfileSearchDeviceReadStates(
      base.sellerFlags,
      other.sellerFlags
    ),
    cachedFrontiers: mergeProfileSearchDeviceReadStates(
      base.cachedFrontiers,
      other.cachedFrontiers
    ),
  }
}

export function emptyDeviceEvidence(): ProfileSearchDeviceEvidence {
  return {
    profileCache: "not_read",
    sellerFlags: "not_read",
    cachedFrontiers: "not_read",
  }
}

export interface ProfileSearchMatch {
  pubkey: string
  profile: Profile
  /** The pubkey authored at least one locally discovered listing. */
  isSeller: boolean
  source: ProfileSearchSource
  /** Lower is a stronger textual match. */
  score: number
  /** Kind-0 frontier behind `profile`; absent for legacy projection-only rows. */
  frontier: ProfileFrontier
}

export function normalizeProfileSearchText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
}

function matchScore(candidate: string | undefined, query: string): number {
  if (!candidate) return Number.POSITIVE_INFINITY
  const normalized = normalizeProfileSearchText(candidate)
  if (!normalized) return Number.POSITIVE_INFINITY
  if (normalized === query) return 0
  if (normalized.startsWith(query)) return 1
  if (normalized.split(" ").some((word) => word.startsWith(query))) return 2
  if (normalized.includes(query)) return 3
  return Number.POSITIVE_INFINITY
}

function nip05LocalPart(nip05: string | undefined): string | undefined {
  if (!nip05) return undefined
  const local = nip05.split("@")[0]
  return local === "_" ? undefined : local
}

/**
 * Scores a profile against a normalized query. Only name fields count; a
 * relay may match `about` text, but the suggestion list is about names.
 */
export function scoreProfileSearchMatch(
  profile: Profile,
  normalizedQuery: string
): number {
  return Math.min(
    matchScore(profile.displayName, normalizedQuery),
    matchScore(profile.name, normalizedQuery),
    matchScore(nip05LocalPart(profile.nip05), normalizedQuery) + 1
  )
}

export function rankProfileSearchMatches(
  matches: readonly ProfileSearchMatch[],
  limit: number
): ProfileSearchMatch[] {
  return [...matches]
    .sort(
      (left, right) =>
        Number(right.isSeller) - Number(left.isSeller) ||
        left.score - right.score ||
        (left.profile.displayName ?? left.profile.name ?? "").localeCompare(
          right.profile.displayName ?? right.profile.name ?? ""
        )
    )
    .slice(0, limit)
}

export interface ProfileSearchRelaySummary {
  relaysPlanned: number
  relaysCompleted: number
  relaysDegraded: number
  verified: boolean
}

export function resolveProfileSearchEvidence(
  input: ProfileSearchRelaySummary & { matchCount: number }
): ProfileSearchEvidence {
  const answered = input.relaysCompleted + input.relaysDegraded
  if (input.relaysPlanned === 0 || answered === 0) return "lookup_unavailable"
  if (
    input.relaysDegraded > 0 ||
    input.relaysCompleted < input.relaysPlanned ||
    !input.verified
  ) {
    return "lookup_partial"
  }
  return input.matchCount > 0 ? "present_current" : "absent_within_scope"
}

export function normalizeSearchRelayUrl(url: string): string | null {
  const trimmed = url.trim().replace(/\/+$/, "")
  return trimmed.toLowerCase().startsWith("wss://") ? trimmed : null
}

/**
 * Deduplicates and caps the search plan. Configured search indexes keep
 * priority over relays that merely advertise NIP-50, so a long advertised
 * list cannot push the indexes out of the plan.
 */
export function planProfileSearchRelayUrls(
  configuredUrls: readonly string[],
  advertisedUrls: readonly string[],
  maxRelays: number = PROFILE_SEARCH_MAX_RELAYS
): string[] {
  const planned: string[] = []
  const seen = new Set<string>()
  for (const url of [...configuredUrls, ...advertisedUrls]) {
    if (planned.length >= maxRelays) break
    const normalized = normalizeSearchRelayUrl(url)
    if (!normalized) continue
    const key = normalized.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    planned.push(normalized)
  }
  return planned
}
