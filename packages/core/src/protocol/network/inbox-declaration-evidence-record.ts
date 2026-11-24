// Inbox declaration evidence records: the account pubkey rule, the merge candidate and restage input shapes, and the verification-unavailable error.

import type { SignedPublicNostrEvent } from "../kernel"
import { isVerifiedNostrEvent } from "../kernel"
import type {
  InboxDeclarationCutoverRecovery,
  InboxDeclarationEventEvidence,
  InboxDeclarationLookupEvidence,
  NetworkPreferenceRelayOutcome,
  NormalizedInboxDeclarationPubkey,
  PendingInboxDeclarationDistribution,
} from "./model"

const HEX_PUBKEY = /^[0-9a-f]{64}$/

export function normalizeInboxDeclarationEvidencePubkey(
  pubkey: string
): NormalizedInboxDeclarationPubkey | null {
  const normalized = pubkey.trim().toLowerCase()
  return HEX_PUBKEY.test(normalized)
    ? (normalized as NormalizedInboxDeclarationPubkey)
    : null
}

export interface InboxDeclarationEvidenceCandidate {
  pubkey: NormalizedInboxDeclarationPubkey
  current: InboxDeclarationEventEvidence
  pendingDistribution?: PendingInboxDeclarationDistribution
  cutoverRecoveries?: InboxDeclarationCutoverRecovery[]
  latestLookup?: InboxDeclarationLookupEvidence
  cachedAt: number
}

export interface RestageInboxDeclarationDistributionInput {
  pubkey: string
  signedEvent: SignedPublicNostrEvent
  expectedPublishRelayUrls: readonly string[]
  publishRelayUrls: readonly string[]
  relayOutcomes?: readonly NetworkPreferenceRelayOutcome[]
  /** Local wall-clock time when the replacement plan became restart-durable. */
  stagedAt?: number
  /** Local persistence time in milliseconds. */
  cachedAt?: number
}

export class InboxDeclarationEvidenceUnavailableError extends Error {
  readonly code = "evidence_unavailable" as const

  constructor() {
    super("Retained inbox declaration verification is unavailable")
    this.name = "InboxDeclarationEvidenceUnavailableError"
  }
}

export const INBOX_DECLARATION_CUTOVER_POLICY_VERSION = 1
export const INBOX_DECLARATION_CUTOVER_GRACE_MS = 7 * 24 * 60 * 60 * 1_000

export interface StageInboxDeclarationDistributionInput {
  pubkey: string
  signedEvent: SignedPublicNostrEvent
  publishRelayUrls: readonly string[]
  /** Canonical shared subset whose exact readback starts this cutover's grace. */
  confirmationRelayUrls?: readonly string[]
  relayOutcomes?: readonly NetworkPreferenceRelayOutcome[]
  /** Prior usable inboxes retained read-only until exact shared readback + grace. */
  previousRelayUrls?: readonly string[]
  /** Whole-relay exclusions terminate matching recovery at the local commit. */
  excludedRelayUrls?: readonly string[]
  cutoverPolicyVersion?: number
  cutoverGraceMs?: number
  /** Durable frontier observed before signing; null means no retained row. */
  expectedCurrentEventId: string | null
  /** Local wall-clock time when the exact event became restart-durable. */
  stagedAt?: number
  /** Local persistence time in milliseconds. */
  cachedAt?: number
}

export class InboxDeclarationDistributionConflictError extends Error {
  readonly code = "staged_event_lost_frontier" as const

  constructor() {
    super(
      "A newer inbox declaration was retained before this signed event could be staged"
    )
    this.name = "InboxDeclarationDistributionConflictError"
  }
}

export function cloneSignedEvent<T extends SignedPublicNostrEvent>(
  event: T
): T {
  return isVerifiedNostrEvent(event) ? event : structuredClone(event)
}

/** Return a mutation-safe copy suitable for route/read-state projection. */
export function cloneInboxDeclarationEventEvidence<
  T extends InboxDeclarationEventEvidence,
>(evidence: T): T {
  return {
    ...structuredClone(evidence),
    signedEvent: cloneSignedEvent(evidence.signedEvent),
  }
}

export function areSameSignedInboxDeclarationEvent(
  left: SignedPublicNostrEvent | undefined,
  right: SignedPublicNostrEvent | undefined
): boolean {
  return Boolean(
    left &&
    right &&
    left.id === right.id &&
    left.pubkey === right.pubkey &&
    left.created_at === right.created_at &&
    left.kind === right.kind &&
    left.content === right.content &&
    left.sig === right.sig &&
    JSON.stringify(left.tags) === JSON.stringify(right.tags)
  )
}
