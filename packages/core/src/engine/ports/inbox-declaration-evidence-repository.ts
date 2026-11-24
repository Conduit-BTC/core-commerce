import type { SignedPublicNostrEvent } from "../../protocol/kernel"
import type {
  InboxDeclarationEvidenceRecord,
  InboxDeclarationLookupCoverage,
  NormalizedInboxDeclarationPubkey,
  PendingInboxDeclarationDistribution,
} from "../../protocol/network"
import type { NetworkPreferenceReadbackObservation } from "../../protocol/network/network-preference-delivery"

export interface MergeInboxDeclarationEvidenceInput {
  pubkey: string
  signedEvent: SignedPublicNostrEvent
  sourceRelayUrls?: readonly string[]
  /** Shared discovery sources that returned this exact signed event. */
  sharedSourceRelayUrls?: readonly string[]
  /** Existing exact pending work carried across process/durable reconciliation. */
  pendingDistribution?: PendingInboxDeclarationDistribution
  /** Local wall-clock observation time in milliseconds. */
  observedAt?: number
  /**
   * Local wall-clock time when the bounded discovery plan completed while
   * this exact event was the winning observed frontier.
   */
  completeObservedAt?: number
  /** Local persistence time in milliseconds. */
  cachedAt?: number
  /** Latest bounded network observation associated with this merge. */
  lookup?: {
    observedAt: number
    coverage: InboxDeclarationLookupCoverage
    hadEvent: boolean
    eventId?: string
    sources?: import("../../protocol/network/account-network-evidence").AccountNetworkReadEvidence["sources"]
  }
}

export interface RecordInboxDeclarationCutoverRecoveryReadbackInput {
  pubkey: string
  replacementEventId: string
  replacementEventSig: string
  readback: readonly NetworkPreferenceReadbackObservation[]
  observedAt: number
}

/**
 * The atomic persistence seam used by declaration discovery.
 *
 * Implementations must apply the NIP-01 replaceable frontier inside `merge`,
 * not as a separate read followed by a write.
 */
export interface InboxDeclarationEvidenceRepository {
  get(
    pubkey: NormalizedInboxDeclarationPubkey
  ): Promise<InboxDeclarationEvidenceRecord | undefined>
  merge(
    input: MergeInboxDeclarationEvidenceInput
  ): Promise<InboxDeclarationEvidenceRecord>
  /** Atomically merge a non-empty set of observations for one account. */
  mergeBatch(
    inputs: readonly MergeInboxDeclarationEvidenceInput[]
  ): Promise<InboxDeclarationEvidenceRecord>
  /** Atomically update readback on an existing locally planned recovery batch. */
  recordCutoverRecoveryReadback(
    input: RecordInboxDeclarationCutoverRecoveryReadbackInput
  ): Promise<InboxDeclarationEvidenceRecord>
}
