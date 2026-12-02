// Shopper trust evidence assembly: relay coverage, signal states, merging a
// fresh relay scan with the cached snapshot, and the cache row conversion.
// Pure; the workflow that reads relays and the cache is in
// engine/merchant/shopper-trust.ts.

import type { PublicRelayReadSourceStatus } from "../network/relay-results"
import type {
  CachedShopperTrustSignal,
  CachedShopperTrustSnapshot,
} from "./model"
import type {
  ShopperTrustCoverage,
  ShopperTrustEvidence,
  ShopperTrustSignal,
} from "./shopper-trust"

/** The part of a relay read result that coverage reads: each relay's status. */
export type ShopperTrustReadStatuses = {
  relays: readonly Pick<PublicRelayReadSourceStatus, "relayUrl" | "status">[]
}

export function snapshotId(
  merchantPubkey: string,
  shopperPubkey: string
): string {
  return `v2:${merchantPubkey}:${shopperPubkey}`
}

export function emptyCoverage(attemptedRelays = 0): ShopperTrustCoverage {
  return {
    attemptedRelays,
    responsiveRelays: 0,
    transportComplete: false,
    completeForPlan: false,
    truncated: false,
  }
}

export function mergeCoverage(
  coverages: readonly ShopperTrustCoverage[],
  truncated = false
): ShopperTrustCoverage {
  if (coverages.length === 0) return emptyCoverage()

  return {
    attemptedRelays: Math.max(
      ...coverages.map((coverage) => coverage.attemptedRelays)
    ),
    responsiveRelays: Math.min(
      ...coverages.map((coverage) => coverage.responsiveRelays)
    ),
    transportComplete: coverages.every(
      (coverage) => coverage.transportComplete
    ),
    completeForPlan: coverages.every((coverage) => coverage.completeForPlan),
    truncated: truncated || coverages.some((coverage) => coverage.truncated),
  }
}

export function coverageFromRead(
  result: ShopperTrustReadStatuses,
  plannedRelayUrls: readonly string[],
  truncated = false
): ShopperTrustCoverage {
  const plannedRelays = new Set(plannedRelayUrls)
  const statusByRelay = new Map(
    result.relays
      .filter(({ relayUrl }) => plannedRelays.has(relayUrl))
      .map((relay) => [relay.relayUrl, relay] as const)
  )
  const attemptedRelays = plannedRelays.size
  const responsiveRelays = [...statusByRelay.values()].filter(
    ({ status }) => status !== "failed"
  ).length
  const completeForPlan =
    attemptedRelays > 0 &&
    statusByRelay.size === attemptedRelays &&
    responsiveRelays === attemptedRelays &&
    [...statusByRelay.values()].every(({ status }) => status === "success")

  return {
    attemptedRelays,
    responsiveRelays,
    transportComplete: completeForPlan,
    completeForPlan,
    truncated,
  }
}

export function networkSignal<T>(
  value: T,
  coverage: ShopperTrustCoverage,
  observedAt: number
): ShopperTrustSignal<T> {
  if (coverage.responsiveRelays === 0) {
    return {
      state: "unavailable",
      value: null,
      source: "none",
      coverage,
    }
  }

  return {
    state:
      coverage.completeForPlan && !coverage.truncated ? "available" : "partial",
    value,
    source: "network",
    observedAt,
    coverage,
  }
}

export function unavailableSignal<T>(
  coverage: ShopperTrustCoverage
): ShopperTrustSignal<T> {
  return {
    state: "unavailable",
    value: null,
    source: "none",
    coverage,
  }
}

function cacheSignal<T>(
  signal: CachedShopperTrustSignal<T>,
  stale: boolean
): ShopperTrustSignal<T> {
  const state = stale && signal.value !== null ? "stale" : signal.state

  return {
    ...signal,
    state,
    source: signal.value === null ? "none" : "cache",
  }
}

function preferNetwork<T>(
  network: ShopperTrustSignal<T>,
  cached: ShopperTrustSignal<T> | undefined
): ShopperTrustSignal<T> {
  if (network.state !== "unavailable" || !cached?.value) return network
  return {
    ...cached,
    state: "stale",
    source: "cache",
  }
}

export function preferBoundedCount<T>(
  network: ShopperTrustSignal<T>,
  cached: ShopperTrustSignal<T> | undefined,
  count: (value: T) => number
): ShopperTrustSignal<T> {
  const preferred = preferNetwork(network, cached)
  if (
    network.state === "unavailable" ||
    !network.value ||
    !cached?.value ||
    count(network.value) >= count(cached.value)
  ) {
    return preferred
  }

  // A bounded or partially responsive relay scan cannot prove that stronger
  // previously observed evidence disappeared. Retain the prior aggregate and
  // mark it stale while carrying the current scan's coverage diagnostics.
  return {
    ...cached,
    state: "stale",
    source: "cache",
    coverage: network.coverage,
  }
}

export function preferOldestEventTimestamp(
  network: ShopperTrustEvidence["oldestEvent"],
  cached: ShopperTrustEvidence["oldestEvent"] | undefined
): ShopperTrustEvidence["oldestEvent"] {
  const preferred = preferNetwork(network, cached)
  const cachedTimestamp = cached?.value?.timestamp
  if (
    network.state === "unavailable" ||
    !cached ||
    cachedTimestamp === null ||
    cachedTimestamp === undefined
  ) {
    return preferred
  }

  const networkTimestamp = network.value?.timestamp
  if (
    typeof networkTimestamp === "number" &&
    networkTimestamp <= cachedTimestamp
  ) {
    return network
  }

  // Preserve the oldest valid signed-event timestamp already observed when a
  // narrower later scan omits that event. This remains an author-provided event
  // date, never evidence of account creation or age.
  return {
    ...network,
    value: { timestamp: cachedTimestamp },
    source: "cache",
    observedAt: cached.observedAt,
  }
}

function snapshotSource(
  signals: readonly ShopperTrustSignal<unknown>[]
): ShopperTrustEvidence["source"] {
  const sources = new Set(
    signals.map(({ source }) => source).filter((source) => source !== "none")
  )
  if (sources.size === 0) return "none"
  if (sources.size > 1) return "mixed"
  return sources.has("cache") ? "cache" : "network"
}

export function buildEvidence(input: {
  merchantPubkey: string
  shopperPubkey: string
  oldestEvent: ShopperTrustEvidence["oldestEvent"]
  followersObserved: ShopperTrustEvidence["followersObserved"]
  followsInCommon: ShopperTrustEvidence["followsInCommon"]
  zapsSent: ShopperTrustEvidence["zapsSent"]
  zapsReceived: ShopperTrustEvidence["zapsReceived"]
  reportsFromNetwork: ShopperTrustEvidence["reportsFromNetwork"]
  refreshedAt?: number
}): ShopperTrustEvidence {
  const signals: ShopperTrustSignal<unknown>[] = [
    input.oldestEvent,
    input.followersObserved,
    input.followsInCommon,
    input.zapsSent,
    input.zapsReceived,
    input.reportsFromNetwork,
  ]

  return {
    ...input,
    source: snapshotSource(signals),
    degraded: signals.some(({ state }) => state !== "available"),
  }
}

export function rowToEvidence(
  row: CachedShopperTrustSnapshot,
  stale: boolean
): ShopperTrustEvidence {
  return buildEvidence({
    merchantPubkey: row.merchantPubkey,
    shopperPubkey: row.shopperPubkey,
    oldestEvent: cacheSignal(row.oldestEvent, stale),
    followersObserved: cacheSignal(row.followersObserved, stale),
    followsInCommon: cacheSignal(row.followsInCommon, stale),
    zapsSent: cacheSignal(row.zapsSent, stale),
    zapsReceived: cacheSignal(row.zapsReceived, stale),
    reportsFromNetwork: cacheSignal(
      {
        ...row.reportsFromNetwork,
        value: row.reportsFromNetwork.value
          ? { ...row.reportsFromNetwork.value, byType: {} }
          : null,
      },
      stale
    ),
    refreshedAt: row.cachedAt,
  })
}

function signalToCache<T>(
  signal: ShopperTrustSignal<T>
): CachedShopperTrustSignal<T> {
  return {
    state: signal.state,
    value: signal.value,
    observedAt: signal.observedAt,
    coverage: signal.coverage,
  }
}

export function evidenceToRow(
  evidence: ShopperTrustEvidence,
  cachedAt: number
): CachedShopperTrustSnapshot {
  return {
    id: snapshotId(evidence.merchantPubkey, evidence.shopperPubkey),
    merchantPubkey: evidence.merchantPubkey,
    shopperPubkey: evidence.shopperPubkey,
    oldestEvent: signalToCache(evidence.oldestEvent),
    followersObserved: signalToCache(evidence.followersObserved),
    followsInCommon: signalToCache(evidence.followsInCommon),
    zapsSent: signalToCache(evidence.zapsSent),
    zapsReceived: signalToCache(evidence.zapsReceived),
    reportsFromNetwork: {
      ...signalToCache(evidence.reportsFromNetwork),
      value: evidence.reportsFromNetwork.value
        ? {
            count: evidence.reportsFromNetwork.value.count,
            reporterCount: evidence.reportsFromNetwork.value.reporterCount,
          }
        : null,
    },
    degraded: evidence.degraded,
    cachedAt,
  }
}

export function cachedSnapshotNeedsShortRetry(
  row: CachedShopperTrustSnapshot
): boolean {
  const signals = [
    row.oldestEvent,
    row.followersObserved,
    row.followsInCommon,
    row.zapsSent,
    row.zapsReceived,
    row.reportsFromNetwork,
  ]

  return signals.some(
    (signal) =>
      signal.state === "partial" ||
      signal.state === "unavailable" ||
      signal.state === "stale" ||
      signal.coverage.truncated ||
      !(signal.coverage.transportComplete ?? signal.coverage.completeForPlan)
  )
}
