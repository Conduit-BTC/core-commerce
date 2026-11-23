// Identity types: profiles, cached profiles, contact lists, NIP-05 results
// and shopper trust snapshots. Types only; db/ stores the record shapes
// declared here.

import type {
  Pubkey,
  SignedPublicNostrEvent,
  VerifiedNostrEvent,
} from "../kernel"

export interface CachedProfile {
  pubkey: string
  /** Exact newest observed kind-0 content, retained only for safe republish. */
  rawContent?: string
  eventId?: string
  eventCreatedAt?: number
  name?: string
  displayName?: string
  about?: string
  picture?: string
  banner?: string
  nip05?: string
  lud16?: string
  website?: string
  sourceRelayUrls?: string[]
  cachedAt: number
}

export interface CachedProfileRetentionResult {
  rows: CachedProfile[]
  displacedPubkeys: Set<string>
}

/**
 * Strongest verified kind-3 snapshot observed for the authenticated owner.
 *
 * This public event is retained across relay-plan changes and restarts so a
 * later incomplete/omitting read cannot authorize an older replacement.
 * `pending` means the exact signed event may have reached a relay but no ACK
 * was observed; callers may retry that event but must not replace it.
 */
export interface CachedOwnContactListSnapshot {
  pubkey: string
  event: SignedPublicNostrEvent
  sourceRelayUrls: string[]
  state: "observed" | "pending"
  cachedAt: number
}

export type AdmittedOwnContactListSnapshot = Omit<
  CachedOwnContactListSnapshot,
  "event"
> & { event: VerifiedNostrEvent }

export interface CachedNip05Verification {
  /** Stable cache key for this pubkey + normalized NIP-05 identifier. */
  id: string
  pubkey: string
  nip05: string
  normalizedIdentifier: string
  status: "valid" | "invalid" | "unknown"
  reason?: string
  checkedAt: number
  expiresAt: number
  cachedAt: number
}

export type CachedShopperTrustSignalState =
  "available" | "partial" | "stale" | "unavailable"

export interface CachedShopperTrustCoverage {
  attemptedRelays: number
  responsiveRelays: number
  transportComplete: boolean
  completeForPlan: boolean
  truncated: boolean
}

export interface CachedShopperTrustSignal<T> {
  state: CachedShopperTrustSignalState
  value: T | null
  observedAt?: number
  coverage: CachedShopperTrustCoverage
}

/**
 * Aggregate public evidence for one merchant/shopper pair.
 *
 * Raw follow graphs, report content, zap comments, invoices, descriptions,
 * and other event payloads must never be stored in this projection.
 */
export interface CachedShopperTrustSnapshot {
  id: string
  merchantPubkey: string
  shopperPubkey: string
  oldestEvent: CachedShopperTrustSignal<{ timestamp: number | null }>
  followersObserved: CachedShopperTrustSignal<{ count: number }>
  followsInCommon: CachedShopperTrustSignal<{ count: number }>
  zapsSent: CachedShopperTrustSignal<{ count: number }>
  zapsReceived: CachedShopperTrustSignal<{ count: number }>
  reportsFromNetwork: CachedShopperTrustSignal<{
    count: number
    reporterCount: number
  }>
  degraded: boolean
  cachedAt: number
}

export interface Profile {
  pubkey: Pubkey
  name?: string
  displayName?: string
  about?: string
  picture?: string
  banner?: string
  nip05?: string
  lud16?: string
  website?: string
}
