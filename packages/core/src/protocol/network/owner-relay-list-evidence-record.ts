// Owner relay-list evidence records: the account pubkey rule, the record clone and the verification-unavailable error.

import type { SignedPublicNostrEvent, VerifiedNostrEvent } from "../kernel"
import { EVENT_KINDS, isVerifiedNostrEvent } from "../kernel"
import {
  compareAccountNetworkRevisions,
  interpretAccountNetworkPreference,
} from "./account-network-evidence"
import type {
  NetworkPreferenceRelayOutcome,
  NormalizedOwnerRelayListPubkey,
  OwnerRelayListEventEvidence,
  OwnerRelayListEvidenceRecord,
  OwnerRelayListLookupCoverage,
  OwnerRelayListLookupEvidence,
  PendingOwnerRelayListDistribution,
} from "./model"
import type { RelayPreference } from "./relay-list-codec"
import { HEX_64 as HEX_PUBKEY } from "../kernel/hex"

export function normalizeOwnerRelayListPubkey(
  pubkey: string
): NormalizedOwnerRelayListPubkey | null {
  const normalized = pubkey.trim().toLowerCase()
  return HEX_PUBKEY.test(normalized)
    ? (normalized as NormalizedOwnerRelayListPubkey)
    : null
}

export function cloneRecord(
  record: OwnerRelayListEvidenceRecord
): OwnerRelayListEvidenceRecord {
  const cloned = structuredClone(record)
  if (record.current && cloned.current) {
    cloned.current.signedEvent = record.current.signedEvent
  }
  if (record.lastUsable && cloned.lastUsable) {
    cloned.lastUsable.signedEvent = record.lastUsable.signedEvent
  }
  if (record.pendingDistribution && cloned.pendingDistribution) {
    cloned.pendingDistribution.signedEvent =
      record.pendingDistribution.signedEvent
  }
  return cloned
}

export class OwnerRelayListEvidenceUnavailableError extends Error {
  constructor() {
    super("Retained owner relay-list verification is unavailable")
    this.name = "OwnerRelayListEvidenceUnavailableError"
  }
}

export const OWNER_RELAY_LIST_FETCH_LIMIT = 10

export interface StageOwnerRelayListDistributionInput {
  pubkey: string
  signedEvent: SignedPublicNostrEvent
  publishRelayUrls: readonly string[]
  relayOutcomes: readonly NetworkPreferenceRelayOutcome[]
  expectedCurrentEventId: string | null
  stagedAt?: number
  cachedAt?: number
}

export class OwnerRelayListDistributionConflictError extends Error {
  readonly code = "staged_event_lost_frontier" as const

  constructor() {
    super(
      "A newer owner relay list was retained before this signed event could be staged"
    )
    this.name = "OwnerRelayListDistributionConflictError"
  }
}

export type OwnerRelayListResolutionState =
  | "declared"
  | "signed_empty"
  | "malformed"
  | "not_observed"
  | "lookup_partial"
  | "lookup_unavailable"

export interface OwnerRelayListObservation {
  sources?: import("./account-network-evidence").AccountNetworkReadEvidence["sources"]
  coverage: OwnerRelayListLookupCoverage
  attemptedRelayUrls: string[]
  successfulRelayUrls: string[]
  failedRelayUrls: string[]
  cappedRelayUrls: string[]
  eventId?: string
  eventSourceRelayUrls: string[]
}

export interface OwnerRelayListResolution {
  pubkey: NormalizedOwnerRelayListPubkey
  state: OwnerRelayListResolutionState
  /** Current preferences, or the retained non-malformed projection when malformed. */
  preferences: RelayPreference[]
  stale: boolean
  current?: OwnerRelayListEventEvidence
  lastUsable?: OwnerRelayListEventEvidence
  /** Exact staged kind-10002 work retained for independent retry/readback. */
  pendingDistribution?: PendingOwnerRelayListDistribution
  lookup: OwnerRelayListLookupEvidence
  observation: OwnerRelayListObservation
}

export function cloneOwnerEventEvidence(
  evidence: OwnerRelayListEventEvidence
): OwnerRelayListEventEvidence {
  return { ...structuredClone(evidence), signedEvent: evidence.signedEvent }
}

export function cloneOwnerPendingDistribution(
  pending: PendingOwnerRelayListDistribution
): PendingOwnerRelayListDistribution {
  return { ...structuredClone(pending), signedEvent: pending.signedEvent }
}

export function toSignedOwnerRelayListEvent(
  event: VerifiedNostrEvent,
  pubkey: NormalizedOwnerRelayListPubkey
): VerifiedNostrEvent | null {
  try {
    const signed = event
    return signed.pubkey === pubkey &&
      signed.kind === EVENT_KINDS.RELAY_LIST &&
      signed.id === signed.id.toLowerCase() &&
      signed.pubkey === signed.pubkey.toLowerCase() &&
      signed.sig === signed.sig.toLowerCase() &&
      isVerifiedNostrEvent(signed)
      ? signed
      : null
  } catch {
    return null
  }
}

export function newestEvent(
  events: readonly SignedPublicNostrEvent[]
): SignedPublicNostrEvent | undefined {
  return [...events].sort(
    (left, right) => -compareAccountNetworkRevisions(left, right)
  )[0]
}

export function resolutionFromRecord(
  record: OwnerRelayListEvidenceRecord,
  observation: OwnerRelayListObservation
): OwnerRelayListResolution {
  const current = record.current
  const facts = interpretAccountNetworkPreference({
    current: current && {
      eventId: current.signedEvent.id,
      state: current.state,
      completeObservedAt: current.completeObservedAt,
    },
    lastUsableEventId: record.lastUsable?.signedEvent.id,
    pendingEventId: record.pendingDistribution?.signedEvent.id,
    lookup: record.latestLookup,
  })
  const usable =
    current?.state === "declared"
      ? current
      : current?.state === "malformed"
        ? record.lastUsable
        : undefined
  return {
    pubkey: record.pubkey,
    state: facts.state,
    preferences: usable ? structuredClone(usable.preferences) : [],
    stale: facts.stale,
    current: current ? cloneOwnerEventEvidence(current) : undefined,
    lastUsable: record.lastUsable
      ? cloneOwnerEventEvidence(record.lastUsable)
      : undefined,
    pendingDistribution: record.pendingDistribution
      ? cloneOwnerPendingDistribution(record.pendingDistribution)
      : undefined,
    lookup: { ...record.latestLookup },
    observation,
  }
}
