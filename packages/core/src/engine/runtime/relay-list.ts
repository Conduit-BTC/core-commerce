import type { SignedPublicNostrEvent } from "../../protocol/kernel"
import type { Filter } from "nostr-tools"
import type { CachedRelayList } from "../../db"
import { config } from "../../config"
import { EVENT_KINDS } from "../../protocol/kernel"
import { reconcileAccountNetworkReadDiagnostics } from "../../protocol/network/account-network-evidence"
import type { RelayTarget } from "../../protocol/network/relay-authority"
import {
  fetchPublicEvents,
  fetchSignedEventsFanoutDetailed,
  verifySignedEvents,
  type PublicRelayReadOptions,
  type PublicRelayReadResult,
} from "../../platform-web/relay/relay-reader"
import { admitPublicEvent } from "../../platform-web/relay/public-event-verification"
import { isVerifiedNostrEvent } from "../../protocol/kernel"
import {
  getGeneralReadRelayUrls,
  normalizePublicOrIsolatedE2eRelayHints,
} from "./relay-settings"
import {
  fromCachedRow,
  preferFetchedRelayList,
  toCachedRow,
  type RelayList,
} from "../../protocol/network/cached-relay-list"
import {
  loadCachedRelayListRow,
  retainStrongestRelayListTransaction,
} from "../../platform-web/storage-dexie/relay-list-repository"
import {
  RELAY_LIST_CACHE_TTL_MS,
  RELAY_LIST_FETCH_TIMEOUT_MS,
  RELAY_LIST_CONNECT_TIMEOUT_MS,
  parseRelayListEvent,
  pickLatestRelayListEvent,
  type RelayListResolutionState,
  type RelayListsDetailedResult,
} from "../../protocol/network/relay-list-events"

/**
 * NIP-65 relay list resolution for arbitrary pubkeys.
 *
 * The relay-settings module owns the local user's preferences. This module
 * caches `kind:10002` relay lists for any pubkey so the planner can:
 *
 * - route reads at an author's write relays
 * - route recipient-aware writes (replies, reactions, NIP-17) at a
 *   recipient's read/inbox relays
 *
 * Local cache is the first-paint source. Network refresh is best-effort and
 * uses a configurable fanout so we never block the UI on slow relays.
 */

export type { RelayList } from "../../protocol/network/cached-relay-list"

export interface RelayListLookupOptions {
  /** Skip cache check and fetch from network. */
  skipCache?: boolean
  /** Require every requested relay, not only the admitted subset, to complete. */
  requireAllRequestedRelays?: boolean
  /** Only consult the cache; do NOT issue a network fetch for missing entries. */
  cacheOnly?: boolean
  /** Custom relay set to scan; defaults to user's general read relays. */
  relayUrls?: readonly string[]
  /** Exact authority supplied by the lookup planner. */
  relayTargets?: readonly RelayTarget[]
  /** Bound admitted relay attempts after live source-policy filtering. */
  maxRelayAttempts?: number
  /**
   * Preserve local/private and ws:// relay URLs only when the requested
   * kind-10002 owner matches this authenticated pubkey. Third-party relay hints
   * are limited to public-network wss:// destinations, except the exact
   * configured loopback relay in explicit isolated E2E mode.
   */
  allowInsecureRelayUrlsForPubkey?: string | null
  /** Account whose durable whole-relay exclusions govern this network lookup. */
  accountPubkey?: string | null
  /** Active authenticated account for owner-selected final-I/O admission. */
  authenticatedPubkey?: string | null
  /** Exact lookup-target subset selected by that authenticated account owner. */
  ownerSelectedRelayUrls?: readonly string[]
  /** Exact lookup targets contributed by Conduit's app-owned layer. */
  appRelayUrls?: readonly string[]
  /** Exact lookup targets contributed by the owner's NIP-65 layer. */
  personalRelayUrls?: readonly string[]
  /** Exact lookup targets independently authorized outside local source layers. */
  independentRelayUrls?: readonly string[]
  /** Injectable durable policy reader for the final per-relay I/O gate. */
  accountNetworkLocalStateRepository?: PublicRelayReadOptions["accountNetworkLocalStateRepository"]
  /** Live caller authority for final account-scoped relay admission. */
  shouldContinue?: PublicRelayReadOptions["shouldContinue"]
  /** Override `Date.now()` (test seam). */
  now?: () => number
  /** Cancel obsolete network work, such as after changing the selected order. */
  signal?: AbortSignal
}

interface RelayListTestOverrides {
  fetchPublicEvents?: typeof fetchPublicEvents
  fetchSignedEventsFanoutDetailed?: typeof fetchSignedEventsFanoutDetailed
  loadCached?: (pubkey: string) => Promise<CachedRelayList | undefined>
  putCached?: (entry: CachedRelayList) => Promise<void>
  now?: () => number
}

let testOverrides: RelayListTestOverrides = {}
const testCacheWriteLocks = new Map<string, Promise<void>>()

export function __setRelayListTestOverrides(
  overrides: Partial<RelayListTestOverrides>
): void {
  testOverrides = { ...testOverrides, ...overrides }
}

export function __resetRelayListTestOverrides(): void {
  testOverrides = {}
  testCacheWriteLocks.clear()
}

function now(opts?: RelayListLookupOptions): number {
  return opts?.now?.() ?? testOverrides.now?.() ?? Date.now()
}

function comparisonPubkey(pubkey: string | null | undefined): string | null {
  const normalized = pubkey?.trim().toLowerCase()
  return normalized ? normalized : null
}

function allowsInsecureRelayUrls(
  listPubkey: string,
  allowedPubkey: string | null | undefined,
  authenticatedPubkey: string | null | undefined
): boolean {
  const owner = comparisonPubkey(listPubkey)
  const allowed = comparisonPubkey(allowedPubkey)
  const authenticated = comparisonPubkey(authenticatedPubkey)
  return !!owner && owner === allowed && owner === authenticated
}

function publicRelayHintUrls(urls: readonly string[]): string[] {
  return normalizePublicOrIsolatedE2eRelayHints(urls)
}

export function filterRelayListForContext(
  list: RelayList,
  options: Pick<
    RelayListLookupOptions,
    "allowInsecureRelayUrlsForPubkey" | "authenticatedPubkey"
  > = {}
): RelayList {
  if (
    allowsInsecureRelayUrls(
      list.pubkey,
      options.allowInsecureRelayUrlsForPubkey,
      options.authenticatedPubkey
    )
  ) {
    return list
  }

  return {
    ...list,
    readRelayUrls: publicRelayHintUrls(list.readRelayUrls),
    writeRelayUrls: publicRelayHintUrls(list.writeRelayUrls),
    sourceRelayUrls: list.sourceRelayUrls
      ? publicRelayHintUrls(list.sourceRelayUrls)
      : undefined,
  }
}

async function loadCached(pubkey: string): Promise<RelayList | undefined> {
  if (testOverrides.loadCached) {
    const row = await testOverrides.loadCached(pubkey)
    return row ? fromCachedRow(row) : undefined
  }
  try {
    const row = await loadCachedRelayListRow(pubkey)
    return row ? fromCachedRow(row) : undefined
  } catch {
    // IndexedDB unavailable (e.g. SSR / non-browser test env) — treat as miss.
    return undefined
  }
}

function filterLookupRelayList(
  list: RelayList | undefined,
  opts: RelayListLookupOptions
): RelayList | undefined {
  return list ? filterRelayListForContext(list, opts) : undefined
}

function withLookupState(
  list: RelayList | undefined,
  lookupState: NonNullable<RelayList["lookupState"]>
): RelayList | undefined {
  return list ? { ...list, lookupState } : undefined
}

async function withTestCacheWriteLock<T>(
  pubkey: string,
  operation: () => Promise<T>
): Promise<T> {
  const previous = testCacheWriteLocks.get(pubkey) ?? Promise.resolve()
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const tail = previous.catch(() => undefined).then(() => gate)
  testCacheWriteLocks.set(pubkey, tail)

  await previous.catch(() => undefined)
  try {
    return await operation()
  } finally {
    release()
    if (testCacheWriteLocks.get(pubkey) === tail) {
      testCacheWriteLocks.delete(pubkey)
    }
  }
}

/**
 * Atomically retain the NIP-01 winner against the row current at commit time.
 * The network fetch happens outside this transaction, so every caller must use
 * the returned winner rather than assuming its fetched candidate was stored.
 */
async function retainStrongestRelayList(
  fetched: RelayList
): Promise<RelayList> {
  if (testOverrides.loadCached || testOverrides.putCached) {
    return await withTestCacheWriteLock(fetched.pubkey, async () => {
      const currentRow = testOverrides.loadCached
        ? await testOverrides.loadCached(fetched.pubkey)
        : undefined
      const current = currentRow ? fromCachedRow(currentRow) : undefined
      const winner = preferFetchedRelayList(fetched, current)
      if (winner === fetched && testOverrides.putCached) {
        await testOverrides.putCached(toCachedRow(fetched))
      }
      return winner
    })
  }

  try {
    return await retainStrongestRelayListTransaction(fetched)
  } catch {
    // Cache persistence is best-effort when IndexedDB is unavailable. The
    // verified network candidate remains usable in this execution.
    return fetched
  }
}

async function runFetch(
  filter: Filter,
  relayUrls: readonly string[],
  options: Pick<
    RelayListLookupOptions,
    | "accountPubkey"
    | "relayTargets"
    | "authenticatedPubkey"
    | "ownerSelectedRelayUrls"
    | "appRelayUrls"
    | "personalRelayUrls"
    | "independentRelayUrls"
    | "maxRelayAttempts"
    | "accountNetworkLocalStateRepository"
    | "shouldContinue"
    | "signal"
  >
): Promise<SignedPublicNostrEvent[]> {
  if (relayUrls.length === 0) return []
  const impl = testOverrides.fetchPublicEvents ?? fetchPublicEvents
  return (await impl(filter, {
    relayUrls: [...relayUrls],
    relayTargets: options.relayTargets,
    accountPubkey: options.accountPubkey,
    authenticatedPubkey: options.authenticatedPubkey,
    maxRelayAttempts: options.maxRelayAttempts,
    accountNetworkLocalStateRepository:
      options.accountNetworkLocalStateRepository,
    shouldContinue: options.shouldContinue,
    connectTimeoutMs: RELAY_LIST_CONNECT_TIMEOUT_MS,
    fetchTimeoutMs: RELAY_LIST_FETCH_TIMEOUT_MS,
    signal: options.signal,
  })) as SignedPublicNostrEvent[]
}

async function runFetchDetailed(
  filter: Filter,
  relayUrls: readonly string[],
  options: Pick<
    RelayListLookupOptions,
    | "accountPubkey"
    | "relayTargets"
    | "authenticatedPubkey"
    | "ownerSelectedRelayUrls"
    | "appRelayUrls"
    | "personalRelayUrls"
    | "independentRelayUrls"
    | "maxRelayAttempts"
    | "accountNetworkLocalStateRepository"
    | "shouldContinue"
    | "signal"
  >
): Promise<PublicRelayReadResult> {
  if (relayUrls.length === 0) {
    return { events: [], relays: [] }
  }
  if (testOverrides.fetchSignedEventsFanoutDetailed) {
    return await testOverrides.fetchSignedEventsFanoutDetailed(filter, {
      relayUrls: [...relayUrls],
      relayTargets: options.relayTargets,
      accountPubkey: options.accountPubkey,
      authenticatedPubkey: options.authenticatedPubkey,
      maxRelayAttempts: options.maxRelayAttempts,
      accountNetworkLocalStateRepository:
        options.accountNetworkLocalStateRepository,
      shouldContinue: options.shouldContinue,
      connectTimeoutMs: RELAY_LIST_CONNECT_TIMEOUT_MS,
      fetchTimeoutMs: RELAY_LIST_FETCH_TIMEOUT_MS,
      skipHealthFilter: true,
      signal: options.signal,
    })
  }
  if (testOverrides.fetchPublicEvents) {
    const events = await testOverrides.fetchPublicEvents(filter, {
      relayUrls: [...relayUrls],
      relayTargets: options.relayTargets,
      accountPubkey: options.accountPubkey,
      authenticatedPubkey: options.authenticatedPubkey,
      maxRelayAttempts: options.maxRelayAttempts,
      accountNetworkLocalStateRepository:
        options.accountNetworkLocalStateRepository,
      shouldContinue: options.shouldContinue,
      connectTimeoutMs: RELAY_LIST_CONNECT_TIMEOUT_MS,
      fetchTimeoutMs: RELAY_LIST_FETCH_TIMEOUT_MS,
      skipHealthFilter: true,
      signal: options.signal,
    })
    return {
      events,
      relays: relayUrls.map((relayUrl) => ({
        relayUrl,
        status: "success",
        eventCount: events.length,
      })),
    }
  }
  return await fetchSignedEventsFanoutDetailed(filter, {
    relayUrls: [...relayUrls],
    relayTargets: options.relayTargets,
    accountPubkey: options.accountPubkey,
    authenticatedPubkey: options.authenticatedPubkey,
    maxRelayAttempts: options.maxRelayAttempts,
    accountNetworkLocalStateRepository:
      options.accountNetworkLocalStateRepository,
    shouldContinue: options.shouldContinue,
    connectTimeoutMs: RELAY_LIST_CONNECT_TIMEOUT_MS,
    fetchTimeoutMs: RELAY_LIST_FETCH_TIMEOUT_MS,
    skipHealthFilter: true,
    signal: options.signal,
  })
}

function throwIfLookupAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return
  const error = new Error("The operation was aborted.")
  error.name = "AbortError"
  throw error
}

/**
 * Resolve a single relay list. Cache-first; refreshes when expired or when
 * `skipCache` is set. Returns `undefined` only if no kind-10002 event is
 * found and there is no cache row.
 */
export async function getRelayList(
  pubkey: string,
  opts: RelayListLookupOptions = {}
): Promise<RelayList | undefined> {
  if (!pubkey) return undefined
  throwIfLookupAborted(opts.signal)

  const retained = await loadCached(pubkey)
  const cached = opts.skipCache ? undefined : retained
  throwIfLookupAborted(opts.signal)
  if (cached && now(opts) - cached.cachedAt < RELAY_LIST_CACHE_TTL_MS) {
    return filterLookupRelayList(withLookupState(cached, "fresh-cache"), opts)
  }
  if (opts.cacheOnly) {
    return filterLookupRelayList(withLookupState(cached, "stale-cache"), opts)
  }

  const relayUrls =
    opts.relayUrls ??
    getGeneralReadRelayUrls({ fallbackRelayUrls: config.defaultRelays })

  try {
    const events = await runFetch(
      { kinds: [EVENT_KINDS.RELAY_LIST], authors: [pubkey], limit: 5 },
      relayUrls,
      opts
    )
    throwIfLookupAborted(opts.signal)
    const verification = await verifySignedEvents(events, {
      signal: opts.signal,
      maxEvents: events.length,
    })
    throwIfLookupAborted(opts.signal)
    const latest = pickLatestRelayListEvent(verification.events, pubkey)
    if (!latest) {
      return filterLookupRelayList(
        withLookupState(retained, "stale-cache"),
        opts
      )
    }
    const fetched = parseRelayListEvent(latest, { cachedAt: now(opts) })
    const list = await retainStrongestRelayList(fetched)
    throwIfLookupAborted(opts.signal)
    return filterLookupRelayList(
      withLookupState(list, list === fetched ? "network" : "stale-cache"),
      opts
    )
  } catch (error) {
    if (opts.signal?.aborted || opts.shouldContinue?.() === false) throw error
    return filterLookupRelayList(withLookupState(retained, "stale-cache"), opts)
  }
}

/**
 * Resolve relay lists for many pubkeys. Cache-first; missing/stale entries
 * are fetched in a single batched filter to minimize relay round trips.
 */
export async function getRelayLists(
  pubkeys: readonly string[],
  opts: RelayListLookupOptions = {}
): Promise<Map<string, RelayList>> {
  return (await getRelayListsDetailed(pubkeys, opts)).relayLists
}

/**
 * Resolve relay lists without collapsing a completed no-event lookup into a
 * transport failure. Replaceable-event writers need this distinction before
 * treating fallback reads as complete enough to authorize a replacement.
 */
export async function getRelayListsDetailed(
  pubkeys: readonly string[],
  opts: RelayListLookupOptions = {}
): Promise<RelayListsDetailedResult> {
  throwIfLookupAborted(opts.signal)
  const out = new Map<string, RelayList>()
  const resolutionStates = new Map<string, RelayListResolutionState>()
  const unique = Array.from(
    new Set(pubkeys.map((pubkey) => pubkey.trim()).filter(Boolean))
  )
  if (unique.length === 0) {
    return { relayLists: out, resolutionStates }
  }

  const missing: string[] = []

  for (const pubkey of unique) {
    const cached = await loadCached(pubkey)
    throwIfLookupAborted(opts.signal)
    if (!opts.skipCache) {
      if (cached && now(opts) - cached.cachedAt < RELAY_LIST_CACHE_TTL_MS) {
        out.set(
          pubkey,
          filterRelayListForContext(
            withLookupState(cached, "fresh-cache")!,
            opts
          )
        )
        resolutionStates.set(pubkey, "fresh-cache")
      } else {
        if (cached) {
          out.set(
            pubkey,
            filterRelayListForContext(
              withLookupState(cached, "stale-cache")!,
              opts
            )
          )
          resolutionStates.set(pubkey, "stale-cache")
        }
        missing.push(pubkey)
      }
    } else {
      if (cached) {
        out.set(
          pubkey,
          filterRelayListForContext(
            withLookupState(cached, "stale-cache")!,
            opts
          )
        )
        resolutionStates.set(pubkey, "stale-cache")
      }
      missing.push(pubkey)
    }
  }

  if (missing.length === 0) return { relayLists: out, resolutionStates }
  if (opts.cacheOnly) {
    for (const pubkey of missing) {
      if (!resolutionStates.has(pubkey)) {
        // A cache miss says nothing about whether the author has published a
        // relay list. Only a completed network lookup can establish absence.
        resolutionStates.set(pubkey, "lookup-unavailable")
      }
    }
    return { relayLists: out, resolutionStates }
  }

  const relayUrls =
    opts.relayUrls ??
    getGeneralReadRelayUrls({ fallbackRelayUrls: config.defaultRelays })

  try {
    const result = await runFetchDetailed(
      {
        kinds: [EVENT_KINDS.RELAY_LIST],
        authors: missing,
        limit: Math.max(missing.length * 2, 10),
      },
      relayUrls,
      opts
    )
    throwIfLookupAborted(opts.signal)
    const verification = await verifySignedEvents(result.events, {
      signal: opts.signal,
      maxEvents: result.events.length,
    })
    throwIfLookupAborted(opts.signal)
    const verified =
      !verification.truncated &&
      verification.events.length === result.events.length
    const readEvidence = reconcileAccountNetworkReadDiagnostics(
      verified
        ? { ...result, events: verification.events }
        : {
            ...result,
            events: verification.events,
            relays: result.relays.map((relay) => ({
              ...relay,
              outcome: "verification_failed" as const,
            })),
          },
      relayUrls
    )
    const transportComplete =
      readEvidence.coverage === "complete" &&
      (!opts.requireAllRequestedRelays ||
        readEvidence.sources.every(
          (source) => source.availability === "complete"
        ))
    const transportUsable =
      readEvidence.coverage === "partial" || transportComplete

    for (const pubkey of missing) {
      const latest = pickLatestRelayListEvent(verification.events, pubkey)
      if (!latest) {
        if (out.has(pubkey)) {
          resolutionStates.set(pubkey, "stale-cache")
        } else {
          resolutionStates.set(
            pubkey,
            transportComplete
              ? "missing"
              : transportUsable
                ? "partial-network"
                : "lookup-unavailable"
          )
        }
        continue
      }
      const fetched = parseRelayListEvent(latest, { cachedAt: now(opts) })
      const list = await retainStrongestRelayList(fetched)
      throwIfLookupAborted(opts.signal)
      out.set(
        pubkey,
        filterRelayListForContext(
          withLookupState(list, list === fetched ? "network" : "stale-cache")!,
          opts
        )
      )
      resolutionStates.set(
        pubkey,
        list !== fetched
          ? "stale-cache"
          : transportComplete
            ? "network"
            : "partial-network"
      )
    }
  } catch (error) {
    if (opts.signal?.aborted || opts.shouldContinue?.() === false) throw error
    // best-effort; cached entries already merged above
    for (const pubkey of missing) {
      resolutionStates.set(
        pubkey,
        out.has(pubkey) ? "stale-cache" : "lookup-unavailable"
      )
    }
  }

  return { relayLists: out, resolutionStates }
}

/**
 * Persist a relay list directly. Used when a kind-10002 event is observed
 * incidentally during another fetch so we can warm the cache without an
 * explicit refresh.
 */
export async function ingestRelayListEvent(
  event: SignedPublicNostrEvent,
  sourceRelayUrls?: readonly string[]
): Promise<RelayList> {
  const admitted = isVerifiedNostrEvent(event)
    ? { status: "verified" as const, event }
    : await admitPublicEvent(event)
  if (admitted.status !== "verified") {
    throw new Error("Relay-list ingestion requires a verified signed event")
  }
  const fetched = parseRelayListEvent(admitted.event, {
    sourceRelayUrls,
    cachedAt: Date.now(),
  })
  const list = await retainStrongestRelayList(fetched)
  return filterRelayListForContext(
    withLookupState(list, list === fetched ? "network" : "stale-cache")!
  )
}
