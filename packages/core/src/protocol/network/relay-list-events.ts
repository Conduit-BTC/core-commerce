// Relay list (kind 10002) events: parsing, the latest-event rule, the insecure URL test, lookup constants and result types.
import type { SignedPublicNostrEvent } from "../kernel"
import { EVENT_KINDS } from "../kernel"
import { compareAccountNetworkRevisions } from "./account-network-evidence"
import { isVerifiedNostrEvent, type VerifiedNostrEvent } from "../kernel"
import { parseNip65RelayTags, type RelayPreference } from "./relay-list-codec"
import { dedupeUrls, type RelayList } from "./cached-relay-list"

export const RELAY_LIST_CACHE_TTL_MS = 24 * 60 * 60 * 1_000
export const RELAY_LIST_FETCH_TIMEOUT_MS = 6_000
export const RELAY_LIST_CONNECT_TIMEOUT_MS = 4_000

export type RelayListResolutionState =
  | "not-required"
  | "network"
  | "fresh-cache"
  | "stale-cache"
  | "missing"
  | "partial-network"
  | "lookup-unavailable"

export interface RelayListsDetailedResult {
  relayLists: Map<string, RelayList>
  resolutionStates: Map<string, RelayListResolutionState>
}

export function isInsecureRelayUrl(url: string): boolean {
  try {
    const protocol = new URL(url).protocol
    return protocol === "ws:" || protocol === "http:"
  } catch {
    return false
  }
}

function preferencesToReadWrite(preferences: RelayPreference[]): {
  readRelayUrls: string[]
  writeRelayUrls: string[]
} {
  const reads: string[] = []
  const writes: string[] = []
  for (const pref of preferences) {
    if (pref.readEnabled) reads.push(pref.url)
    if (pref.writeEnabled) writes.push(pref.url)
  }
  return {
    readRelayUrls: dedupeUrls(reads),
    writeRelayUrls: dedupeUrls(writes),
  }
}

/**
 * Parse a NIP-65 kind:10002 event into a `RelayList`.
 *
 * Tolerates malformed `r` tags. Empty or missing `r` tags produce an
 * empty list, which the planner can treat as "no NIP-65 hint".
 */
export function parseRelayListEvent(
  event: VerifiedNostrEvent,
  options?: { sourceRelayUrls?: readonly string[]; cachedAt?: number }
): RelayList {
  if (!isVerifiedNostrEvent(event) || event.kind !== EVENT_KINDS.RELAY_LIST) {
    throw new Error(
      "Relay-list projection requires an admitted kind-10002 event"
    )
  }
  const preferences = parseNip65RelayTags(event.tags ?? [])
  const { readRelayUrls, writeRelayUrls } = preferencesToReadWrite(preferences)
  return {
    pubkey: event.pubkey,
    readRelayUrls,
    writeRelayUrls,
    eventCreatedAt: event.created_at ?? 0,
    eventId: event.id,
    sourceRelayUrls: options?.sourceRelayUrls
      ? dedupeUrls(options.sourceRelayUrls)
      : undefined,
    cachedAt: options?.cachedAt ?? Date.now(),
  }
}

/**
 * Pick the most recent NIP-65 event for the requested pubkey.
 *
 * Multiple relays may serve different revisions of the kind-10002
 * replaceable event. Per NIP-01, the highest `created_at` wins; equal
 * timestamps resolve to the event with the lowest id.
 */
export function pickLatestRelayListEvent<
  T extends Pick<SignedPublicNostrEvent, "id" | "pubkey" | "created_at">,
>(events: readonly T[], pubkey: string): T | undefined {
  let latest: T | undefined
  for (const event of events) {
    if (event.pubkey !== pubkey) continue
    if (!latest || compareAccountNetworkRevisions(event, latest) > 0) {
      latest = event
    }
  }
  return latest
}
