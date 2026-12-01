// Relay lists as cached: the row conversions and the NIP-01 winner rule.

import type { CachedRelayList } from "./model"
import { uniqueRelayUrls } from "./relay-url"

export interface RelayList {
  pubkey: string
  readRelayUrls: string[]
  writeRelayUrls: string[]
  eventCreatedAt: number
  eventId?: string
  /** How this lookup obtained the list; stale hints must degrade coverage. */
  lookupState?: "network" | "fresh-cache" | "stale-cache"
  sourceRelayUrls?: string[]
  cachedAt: number
}

export function toCachedRow(list: RelayList): CachedRelayList {
  return {
    pubkey: list.pubkey,
    readRelayUrls: list.readRelayUrls,
    writeRelayUrls: list.writeRelayUrls,
    eventCreatedAt: list.eventCreatedAt,
    eventId: list.eventId,
    sourceRelayUrls: list.sourceRelayUrls,
    cachedAt: list.cachedAt,
  }
}

export function fromCachedRow(row: CachedRelayList): RelayList {
  return {
    pubkey: row.pubkey,
    readRelayUrls: uniqueRelayUrls(row.readRelayUrls ?? []),
    writeRelayUrls: uniqueRelayUrls(row.writeRelayUrls ?? []),
    eventCreatedAt: row.eventCreatedAt ?? 0,
    eventId: row.eventId,
    sourceRelayUrls: row.sourceRelayUrls
      ? uniqueRelayUrls(row.sourceRelayUrls)
      : undefined,
    cachedAt: row.cachedAt ?? 0,
  }
}

/**
 * Compare a fetched replaceable event with the retained cache projection.
 * A matching event refreshes cache freshness; an older or higher-id event
 * never displaces the NIP-01 winner already observed on another relay.
 */
export function preferFetchedRelayList(
  fetched: RelayList,
  cached: RelayList | undefined
): RelayList {
  if (!cached) return fetched
  if (fetched.eventCreatedAt > cached.eventCreatedAt) return fetched
  if (fetched.eventCreatedAt < cached.eventCreatedAt) return cached

  if (!cached.eventId) return fetched
  if (!fetched.eventId) return cached
  return fetched.eventId <= cached.eventId ? fetched : cached
}
