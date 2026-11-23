// Profile frontier rules: kind-0 ordering, cached row merge, projection and payment address selection.
import { isVerifiedNostrEvent, type VerifiedNostrEvent } from "../kernel"
import type {
  CachedProfile,
  CachedProfileRetentionResult,
  Profile,
} from "./model"
import { getProfileName } from "../kernel/format"
import { normalizePublicMediaUrl } from "../network"
import { isValidLud16Address } from "../checkout"
import type { SignedPublicNostrEvent } from "../kernel"

export type ProfileMap = Record<string, Profile | undefined>

/** Kind-0 replacement frontier: the event timestamp and id behind a profile. */
export interface ProfileFrontier {
  createdAt?: number
  eventId?: string
}

function frontierCreatedAt(frontier: ProfileFrontier): number | undefined {
  return typeof frontier.createdAt === "number" &&
    Number.isSafeInteger(frontier.createdAt) &&
    frontier.createdAt >= 0
    ? frontier.createdAt
    : undefined
}

/**
 * Compare two kind-0 frontiers using NIP-01 replacement ordering: the newer
 * `created_at` wins and the lowest id wins a tie. A positive result means
 * `candidate` wins; a negative result means `current` wins. Known frontiers
 * always dominate frontiers without a timestamp.
 */
export function compareProfileFrontiers(
  candidate: ProfileFrontier,
  current: ProfileFrontier
): -1 | 0 | 1 {
  const candidateCreatedAt = frontierCreatedAt(candidate)
  const currentCreatedAt = frontierCreatedAt(current)

  if (candidateCreatedAt === undefined && currentCreatedAt === undefined)
    return 0
  if (candidateCreatedAt === undefined) return -1
  if (currentCreatedAt === undefined) return 1
  if (candidateCreatedAt > currentCreatedAt) return 1
  if (candidateCreatedAt < currentCreatedAt) return -1

  const candidateId = candidate.eventId || undefined
  const currentId = current.eventId || undefined
  if (candidateId === currentId) return 0
  if (!candidateId) return -1
  if (!currentId) return 1
  return candidateId < currentId ? 1 : -1
}

/**
 * Compare cached kind-0 frontiers using NIP-01 replacement ordering.
 * A positive result means `candidate` wins; a negative result means `current`
 * wins. Known frontiers always dominate legacy projection-only rows.
 */
export function compareCachedProfileFrontiers(
  candidate: CachedProfile,
  current: CachedProfile
): -1 | 0 | 1 {
  return compareProfileFrontiers(
    { createdAt: candidate.eventCreatedAt, eventId: candidate.eventId },
    { createdAt: current.eventCreatedAt, eventId: current.eventId }
  )
}

function uniqueProfileSourceRelayUrls(
  current: readonly string[] | undefined,
  candidate: readonly string[] | undefined
): string[] | undefined {
  const urls = Array.from(new Set([...(current ?? []), ...(candidate ?? [])]))
  return urls.length > 0 ? urls : undefined
}

export function projectCachedProfile(row: CachedProfile): Profile {
  const text = (value: unknown): string | undefined =>
    typeof value === "string" ? value : undefined
  return {
    pubkey: row.pubkey,
    name: text(row.name),
    displayName: text(row.displayName),
    about: text(row.about),
    picture: normalizePublicMediaUrl(row.picture) ?? undefined,
    banner: normalizePublicMediaUrl(row.banner) ?? undefined,
    nip05: text(row.nip05),
    lud16: text(row.lud16),
    website: text(row.website),
  }
}

export function projectProfileContent(
  pubkey: string,
  content: string | null | undefined
): Profile {
  let raw: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(content || "{}") as unknown
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      raw = parsed as Record<string, unknown>
    }
  } catch {
    // Malformed content projects to a bare profile.
  }

  const text = (value: unknown): string | undefined =>
    typeof value === "string" ? value : undefined

  return {
    pubkey,
    name: text(raw.name),
    displayName: text(raw.display_name ?? raw.displayName),
    about: text(raw.about),
    picture: normalizePublicMediaUrl(raw.picture) ?? undefined,
    banner: normalizePublicMediaUrl(raw.banner) ?? undefined,
    nip05: text(raw.nip05),
    lud16: text(raw.lud16),
    website: text(raw.website),
  }
}

export function areProfileProjectionsEqual(
  left: Profile,
  right: Profile
): boolean {
  return (
    left.pubkey === right.pubkey &&
    left.name === right.name &&
    left.displayName === right.displayName &&
    left.about === right.about &&
    left.picture === right.picture &&
    left.banner === right.banner &&
    left.nip05 === right.nip05 &&
    left.lud16 === right.lud16 &&
    left.website === right.website
  )
}

function mergeSameCachedProfileFrontier(
  current: CachedProfile,
  candidate: CachedProfile
): CachedProfile {
  const currentCreatedAt = frontierCreatedAt({
    createdAt: current.eventCreatedAt,
  })
  const sameKnownEvent =
    currentCreatedAt !== undefined &&
    currentCreatedAt ===
      frontierCreatedAt({ createdAt: candidate.eventCreatedAt }) &&
    !!current.eventId &&
    current.eventId === candidate.eventId
  const authoritativeRawContent = sameKnownEvent
    ? (candidate.rawContent ?? current.rawContent)
    : undefined
  const candidateProjection = projectCachedProfile(candidate)
  const candidateRawProjection =
    sameKnownEvent && candidate.rawContent !== undefined
      ? projectProfileContent(candidate.pubkey, candidate.rawContent)
      : undefined
  const candidateIsIntentionallyEnriched =
    !!candidateRawProjection &&
    !areProfileProjectionsEqual(candidateProjection, candidateRawProjection)
  const profile = candidateIsIntentionallyEnriched
    ? candidateProjection
    : authoritativeRawContent !== undefined
      ? projectProfileContent(current.pubkey, authoritativeRawContent)
      : (mergeRicherProfile(
          projectCachedProfile(current),
          candidateProjection
        ) ?? { pubkey: current.pubkey })

  return {
    ...current,
    name: profile.name,
    displayName: profile.displayName,
    about: profile.about,
    picture: profile.picture,
    banner: profile.banner,
    nip05: profile.nip05,
    lud16: profile.lud16,
    website: profile.website,
    rawContent: sameKnownEvent
      ? (candidate.rawContent ?? current.rawContent)
      : (current.rawContent ?? candidate.rawContent),
    eventId: current.eventId ?? candidate.eventId,
    eventCreatedAt: current.eventCreatedAt ?? candidate.eventCreatedAt,
    sourceRelayUrls: uniqueProfileSourceRelayUrls(
      current.sourceRelayUrls,
      candidate.sourceRelayUrls
    ),
    cachedAt: Math.max(current.cachedAt, candidate.cachedAt),
  }
}

export function retainStrongestCachedProfileRow(
  current: CachedProfile | undefined,
  candidate: CachedProfile
): CachedProfile {
  if (!current) return candidate

  const comparison = compareCachedProfileFrontiers(candidate, current)
  if (comparison < 0) return current
  if (comparison > 0) return candidate
  return mergeSameCachedProfileFrontier(current, candidate)
}

function cachedProfileRowsEqual(
  left: CachedProfile | undefined,
  right: CachedProfile
): boolean {
  return !!left && JSON.stringify(left) === JSON.stringify(right)
}

export function reduceCachedProfileRows(
  candidates: readonly CachedProfile[],
  currentRows: readonly (CachedProfile | undefined)[]
): CachedProfileRetentionResult & { updates: CachedProfile[] } {
  const pubkeys = Array.from(
    new Set(candidates.map((candidate) => candidate.pubkey))
  )
  const originalRows = new Map<string, CachedProfile | undefined>(
    pubkeys.map((pubkey) => [pubkey, undefined])
  )
  for (const row of currentRows) {
    if (row && originalRows.has(row.pubkey)) originalRows.set(row.pubkey, row)
  }
  const selectedRows = new Map(originalRows)
  const displacedPubkeys = new Set<string>()

  for (const candidate of candidates) {
    const current = selectedRows.get(candidate.pubkey)
    if (current && compareCachedProfileFrontiers(candidate, current) < 0) {
      displacedPubkeys.add(candidate.pubkey)
    }
    selectedRows.set(
      candidate.pubkey,
      retainStrongestCachedProfileRow(current, candidate)
    )
  }

  const rows = pubkeys.map((pubkey) => selectedRows.get(pubkey)!)
  const updates = rows.filter(
    (row) => !cachedProfileRowsEqual(originalRows.get(row.pubkey), row)
  )
  return { rows, updates, displacedPubkeys }
}

export function sanitizeProfileMedia(
  profile: Profile | undefined
): Profile | undefined {
  if (!profile) return undefined
  return {
    ...profile,
    picture: normalizePublicMediaUrl(profile.picture) ?? undefined,
    banner: normalizePublicMediaUrl(profile.banner) ?? undefined,
  }
}

export function hasProfileContent(profile: Profile | undefined): boolean {
  const sanitized = sanitizeProfileMedia(profile)
  if (!sanitized) return false
  return [
    sanitized.name,
    sanitized.displayName,
    sanitized.about,
    sanitized.picture,
    sanitized.banner,
    sanitized.nip05,
    sanitized.lud16,
    sanitized.website,
  ].some((value) => typeof value === "string" && value.trim().length > 0)
}

export function getProfileRichness(profile: Profile | undefined): number {
  const sanitized = sanitizeProfileMedia(profile)
  if (!sanitized) return -1

  const fields = [
    sanitized.about,
    sanitized.picture,
    sanitized.banner,
    sanitized.nip05,
    sanitized.lud16,
    sanitized.website,
  ].filter((value) => typeof value === "string" && value.trim().length > 0)

  return (getProfileName(sanitized) ? 100 : 0) + fields.length
}

function hasText(value: string | undefined): boolean {
  return typeof value === "string" && value.trim().length > 0
}

function mergeTextField(
  current: string | undefined,
  incoming: string | undefined
): string | undefined {
  return hasText(incoming) ? incoming : current
}

export function mergeRicherProfile(
  current: Profile | undefined,
  incoming: Profile | undefined
): Profile | undefined {
  const sanitizedCurrent = sanitizeProfileMedia(current)
  const sanitizedIncoming = sanitizeProfileMedia(incoming)
  if (!sanitizedIncoming) return sanitizedCurrent
  if (!sanitizedCurrent) return sanitizedIncoming

  const currentHasContent = hasProfileContent(sanitizedCurrent)
  const incomingHasContent = hasProfileContent(sanitizedIncoming)

  if (!incomingHasContent) {
    return currentHasContent ? sanitizedCurrent : sanitizedIncoming
  }

  if (!currentHasContent) {
    return sanitizedIncoming
  }

  return {
    pubkey: sanitizedIncoming.pubkey || sanitizedCurrent.pubkey,
    name: mergeTextField(sanitizedCurrent.name, sanitizedIncoming.name),
    displayName: mergeTextField(
      sanitizedCurrent.displayName,
      sanitizedIncoming.displayName
    ),
    about: mergeTextField(sanitizedCurrent.about, sanitizedIncoming.about),
    picture: mergeTextField(
      sanitizedCurrent.picture,
      sanitizedIncoming.picture
    ),
    banner: mergeTextField(sanitizedCurrent.banner, sanitizedIncoming.banner),
    nip05: mergeTextField(sanitizedCurrent.nip05, sanitizedIncoming.nip05),
    lud16: mergeTextField(sanitizedCurrent.lud16, sanitizedIncoming.lud16),
    website: mergeTextField(
      sanitizedCurrent.website,
      sanitizedIncoming.website
    ),
  }
}

export function mergeRicherProfiles(
  current: ProfileMap,
  incoming: ProfileMap | undefined
): ProfileMap {
  if (!incoming) return current

  const next = { ...current }
  for (const [pubkey, profile] of Object.entries(incoming)) {
    next[pubkey] = mergeRicherProfile(next[pubkey], profile)
  }

  return next
}

export type ProfileFrontierState =
  | "not_observed"
  | "observed_valid"
  | "observed_malformed"
  | "retained_valid"
  | "retained_malformed"

export interface SelectedProfileContext {
  profile: Profile
  /** Exact observed payment frontier only; never reconstructed from cache data. */
  signedEvent?: SignedPublicNostrEvent
  frontier?: {
    eventId: string
    eventCreatedAt: number
    rawContent: string
    validity: "valid" | "malformed"
  }
  freshness: "observed" | "retained" | "unobserved"
  persistence: "durable" | "session" | "unknown" | "unavailable"
  /** Complete bounded network evidence; never a claim of global absence. */
  readComplete: boolean
}

/** Compare selected contexts using the same NIP-01 frontier order as persistence. */
export function compareSelectedProfileContexts(
  candidate: SelectedProfileContext,
  current: SelectedProfileContext
): -1 | 0 | 1 {
  return compareCachedProfileFrontiers(
    { pubkey: candidate.profile.pubkey, ...candidate.frontier, cachedAt: 0 },
    { pubkey: current.profile.pubkey, ...current.frontier, cachedAt: 0 }
  )
}

export function getProfilePaymentAddress(
  context: SelectedProfileContext | undefined
): string | undefined {
  if (!context?.frontier || context.frontier.validity !== "valid")
    return undefined
  const address = projectProfileContent(
    context.profile.pubkey,
    context.frontier.rawContent
  ).lud16?.trim()
  return address && isValidLud16Address(address) ? address : undefined
}

export function hasFreshProfilePaymentAddress(
  context: SelectedProfileContext | undefined
): boolean {
  return (
    context?.freshness === "observed" && !!getProfilePaymentAddress(context)
  )
}

export function hasValidProfileEventContent(
  content: string | null | undefined
): boolean {
  if (typeof content !== "string") return false
  try {
    const parsed = JSON.parse(content) as unknown
    return !!parsed && typeof parsed === "object" && !Array.isArray(parsed)
  } catch {
    return false
  }
}

export function hasKnownProfileFrontier(
  row: CachedProfile | undefined
): row is CachedProfile & {
  rawContent: string
  eventId: string
  eventCreatedAt: number
} {
  return (
    !!row?.eventId &&
    typeof row.rawContent === "string" &&
    Number.isSafeInteger(row.eventCreatedAt) &&
    row.eventCreatedAt! >= 0
  )
}

export function projectProfilePaymentAuthority(row: CachedProfile): Profile {
  const profile = projectCachedProfile(row)
  if (!hasKnownProfileFrontier(row)) return profile
  return {
    ...profile,
    lud16: hasValidProfileEventContent(row.rawContent)
      ? projectProfileContent(row.pubkey, row.rawContent).lud16
      : undefined,
  }
}

export function retainedProfileFrontierState(
  row: CachedProfile | undefined
): ProfileFrontierState {
  return !hasKnownProfileFrontier(row)
    ? "not_observed"
    : hasValidProfileEventContent(row.rawContent)
      ? "retained_valid"
      : "retained_malformed"
}

export function parseProfileEvent(event: VerifiedNostrEvent): Profile {
  if (!isVerifiedNostrEvent(event))
    throw new Error("Profile event must be admitted")
  return projectProfileContent(event.pubkey, event.content)
}
