// Network types: relay configuration and lists, read evidence, owner relay
// list and inbox declaration evidence, and account network state. Types only;
// db/ stores the record shapes declared here.

import type { SignedPublicNostrEvent } from "../kernel"
import type { AccountNetworkRoutingPolicy } from "./account-network-routing-policy"
import type { RelayScanResult } from "./relay-settings-model"

/** Account Network meaning, independent of transport, persistence and UI. */
export type AccountNetworkCoverage = "complete" | "partial" | "unavailable"
export type AccountNetworkReadAvailability =
  | "complete"
  | "partial"
  | "auth_required"
  | "timed_out"
  | "verification_unavailable"
  | "unavailable"
  | "policy_blocked"
  | "cancelled"

export interface AccountNetworkReadEvidence {
  coverage: AccountNetworkCoverage
  sources: Array<{
    relayUrl: string
    availability: AccountNetworkReadAvailability
  }>
  attemptedRelayUrls: string[]
  successfulRelayUrls: string[]
  failedRelayUrls: string[]
  cappedRelayUrls: string[]
  /** Coverage is scoped to admitted targets; policy-blocked targets remain explicit. */
  scopeRelayUrls: string[]
}

/**
 * NIP-65 relay list cache entry for an arbitrary pubkey.
 *
 * Used by the relay planner to route reads at an author's write relays
 * and writes at a recipient's read/inbox relays. Distinct from the
 * local user's relay-settings preferences (`RelaySettingsState`), which
 * describe what the user has configured rather than what is observed
 * for other pubkeys.
 */
export interface CachedRelayList {
  pubkey: string
  /** Relays the pubkey reads from (NIP-65 marker `read` or unmarked). */
  readRelayUrls: string[]
  /** Relays the pubkey writes to (NIP-65 marker `write` or unmarked). */
  writeRelayUrls: string[]
  /** `created_at` of the kind-10002 event in seconds. */
  eventCreatedAt: number
  /** Event id used to resolve equal-timestamp replaceable events per NIP-01. */
  eventId?: string
  /** Relays the kind-10002 event was observed on, if known. */
  sourceRelayUrls?: string[]
  /** Local cache time in milliseconds. */
  cachedAt: number
}

/** A validated, lowercase 32-byte Nostr public key for owner relay evidence. */
declare const normalizedOwnerRelayListPubkeyBrand: unique symbol
export type NormalizedOwnerRelayListPubkey = string & {
  readonly [normalizedOwnerRelayListPubkeyBrand]: true
}

export type OwnerRelayListEvidenceState =
  "declared" | "signed_empty" | "malformed"

export type OwnerRelayListLookupCoverage =
  "complete" | "partial" | "unavailable"

export interface OwnerRelayListLookupEvidence {
  sources?: AccountNetworkReadEvidence["sources"]
  observedAt: number
  coverage: OwnerRelayListLookupCoverage
  /** True only when this lookup returned a valid, owner-authored kind-10002. */
  hadEvent: boolean
  eventId?: string
}

/**
 * Exact signed NIP-65 frontier for the authenticated owner.
 *
 * This is deliberately separate from `CachedRelayList`: arbitrary-author
 * routing hints are prunable, while an owner's signed preference frontier is
 * account state and must survive cache-scope changes and pruning.
 */
export interface OwnerRelayListEventEvidence {
  state: OwnerRelayListEvidenceState
  signedEvent: SignedPublicNostrEvent
  preferences: Array<{
    url: string
    readEnabled: boolean
    writeEnabled: boolean
  }>
  sourceRelayUrls: string[]
  observedAt: number
  completeObservedAt?: number
  invalidRelayTagCount: number
  duplicateRelayTagCount: number
}

export type NetworkPreferencePublishStatus =
  | "pending"
  | "acked"
  | "rejected"
  | "timed_out"
  | "auth_required"
  | "cancelled"
  | "policy_blocked"
  | "error"

export type NetworkPreferenceReadbackStatus =
  | "pending"
  | "observed"
  | "absent"
  | "timed_out"
  | "auth_required"
  | "verification_unavailable"
  | "unavailable"
  | "policy_blocked"
  | "cancelled"

/** Content-free delivery evidence for one immutable signed-event target. */
export interface NetworkPreferenceRelayOutcome {
  relayUrl: string
  publishStatus: NetworkPreferencePublishStatus
  publishAttemptCount: number
  publishAttemptedAt?: number
  readbackStatus: NetworkPreferenceReadbackStatus
  readbackAttemptCount: number
  readbackAttemptedAt?: number
  observedAt?: number
}

/** Exact signed NIP-65 work retained until shared readback or supersession. */
export interface PendingOwnerRelayListDistribution {
  signedEvent: SignedPublicNostrEvent
  publishRelayUrls: string[]
  relayOutcomes: NetworkPreferenceRelayOutcome[]
  stagedAt: number
}

export interface OwnerRelayListEvidenceRecord {
  pubkey: NormalizedOwnerRelayListPubkey
  /** Canonical NIP-01 frontier, including signed-empty or malformed events. */
  current?: OwnerRelayListEventEvidence
  /** Latest non-malformed signed projection retained when `current` is malformed. */
  lastUsable?: OwnerRelayListEventEvidence
  pendingDistribution?: PendingOwnerRelayListDistribution
  latestLookup: OwnerRelayListLookupEvidence
  cachedAt: number
}

/** A validated, lowercase 32-byte Nostr public key. */
declare const normalizedInboxDeclarationPubkeyBrand: unique symbol
export type NormalizedInboxDeclarationPubkey = string & {
  readonly [normalizedInboxDeclarationPubkeyBrand]: true
}

export type InboxDeclarationEvidenceState =
  "declared" | "signed_empty" | "malformed"

export type InboxDeclarationLookupCoverage =
  "complete" | "partial" | "unavailable"

/**
 * Most recent bounded declaration lookup for this account. This is stored
 * independently from the signed frontier so an incomplete or conflicting
 * observation cannot disappear after a process restart.
 */
export interface InboxDeclarationLookupEvidence {
  sources?: AccountNetworkReadEvidence["sources"]
  observedAt: number
  coverage: InboxDeclarationLookupCoverage
  /** True when the lookup returned an event, including unusable evidence. */
  hadEvent: boolean
  /** Valid signed event selected by that lookup, when one was available. */
  eventId?: string
}

interface InboxDeclarationEventEvidenceBase {
  state: InboxDeclarationEvidenceState
  /** Exact, signature-validated kind-10050 event observed from the network. */
  signedEvent: SignedPublicNostrEvent
  /** Secure normalized relay tags, preserving their signed event order. */
  secureRelayUrls: string[]
  /** Secure normalized relays on which this exact event was observed. */
  sourceRelayUrls: string[]
  /**
   * Shared discovery relays that returned this exact event. Optional for
   * records written before shared-source confirmation was persisted.
   */
  sharedSourceRelayUrls?: string[]
  /** Most recent local observation time in milliseconds. */
  observedAt: number
  /**
   * Most recent time a bounded discovery plan completed while this exact
   * event was the winning observed frontier. Partial reads never advance it.
   */
  completeObservedAt?: number
}

export interface DeclaredInboxDeclarationEventEvidence extends InboxDeclarationEventEvidenceBase {
  state: "declared"
}

export interface SignedEmptyInboxDeclarationEventEvidence extends InboxDeclarationEventEvidenceBase {
  state: "signed_empty"
  secureRelayUrls: []
}

export interface MalformedInboxDeclarationEventEvidence extends InboxDeclarationEventEvidenceBase {
  state: "malformed"
  secureRelayUrls: []
}

export type InboxDeclarationEventEvidence =
  | DeclaredInboxDeclarationEventEvidence
  | SignedEmptyInboxDeclarationEventEvidence
  | MalformedInboxDeclarationEventEvidence

/**
 * Exact signed declaration staged durably before its first network attempt.
 * The immutable publish plan lets a later process retry the same bytes without
 * asking the signer to create a second replaceable event.
 */
export interface PendingInboxDeclarationDistribution {
  signedEvent: SignedPublicNostrEvent
  publishRelayUrls: string[]
  /** Canonical shared subset used to confirm a locally owned recovery batch. */
  confirmationRelayUrls?: string[]
  /** Older exact checkpoints may omit per-relay outcomes until first retry. */
  relayOutcomes?: NetworkPreferenceRelayOutcome[]
  stagedAt: number
}

/** One immutable shared-set readback attempt for an inbox recovery batch. */
export interface InboxDeclarationCutoverConfirmationAttempt {
  relayUrls: string[]
  completedRelayUrls?: string[]
  observedRelayUrls?: string[]
  stagedAt?: number
}

/**
 * Hidden read-only inboxes retained while stale senders adopt a replacement.
 * The seven-day clock starts only after exact shared-set readback.
 */
export interface InboxDeclarationCutoverRecovery {
  policyVersion: number
  replacementEventId: string
  relayUrls: string[]
  /** Signature of the exact locally staged replacement event. */
  replacementEventSig?: string
  /** Immutable shared-set attempts; exact completion of any one starts grace. */
  confirmationAttempts?: InboxDeclarationCutoverConfirmationAttempt[]
  /** @deprecated Legacy singleton confirmation plan accepted for up-conversion. */
  confirmationRelayUrls?: string[]
  /** @deprecated Legacy singleton completion evidence. */
  completedRelayUrls?: string[]
  /** @deprecated Legacy singleton exact-observation evidence. */
  observedRelayUrls?: string[]
  /** Prior-relay or confirmation-attempt URLs blocked by whole removal. */
  policyBlockedRelayUrls?: string[]
  readbackObservedAt?: number
  expiresAt?: number
}

/**
 * Account-scoped, monotonic NIP-17 inbox-declaration evidence.
 *
 * `current` follows the NIP-01 replaceable-event frontier. `lastUsable` keeps
 * the latest validated declaration when a newer signed empty or malformed
 * replacement becomes current, so reads can remain recoverable without
 * misrepresenting the current write route.
 */
export interface InboxDeclarationEvidenceRecord {
  pubkey: NormalizedInboxDeclarationPubkey
  current: InboxDeclarationEventEvidence
  lastUsable?: DeclaredInboxDeclarationEventEvidence
  pendingDistribution?: PendingInboxDeclarationDistribution
  /** Canonical independent recovery batches, keyed by replacement event id. */
  cutoverRecoveries?: InboxDeclarationCutoverRecovery[]
  /** @deprecated Legacy singleton accepted only for durable up-conversion. */
  cutoverRecovery?: InboxDeclarationCutoverRecovery
  latestLookup?: InboxDeclarationLookupEvidence
  cachedAt: number
}

export interface AccountNetworkFrontierReference {
  eventId: string | null
  createdAt: number | null
}

/** A local whole-relay cutoff tied to the signed frontiers it followed. */
export interface AccountNetworkRelayExclusion {
  relayUrl: string
  committedAt: number
  relayListFrontier: AccountNetworkFrontierReference
  inboxDeclarationFrontier: AccountNetworkFrontierReference
}

/**
 * Compact local policy shared by every Conduit surface using this database.
 * It is not signed authority and contains no desired role representation.
 */
export interface AccountNetworkLocalState {
  pubkey: string
  version: number
  routingPolicy: AccountNetworkRoutingPolicy
  exclusions: AccountNetworkRelayExclusion[]
  preferredRelayOrder: string[]
  /** Existing capability vocabulary; observations are never signed authority. */
  relayScans: RelayScanResult[]
  updatedAt: number
}

export interface RelayConfig {
  url: string
  read: boolean
  write: boolean
}
