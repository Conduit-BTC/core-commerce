// Inbox declaration evidence records: the account pubkey rule, the merge candidate and restage input shapes, and the verification-unavailable error.

import type { SignedPublicNostrEvent } from "../kernel"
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
