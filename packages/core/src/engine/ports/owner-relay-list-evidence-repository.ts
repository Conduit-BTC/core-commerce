import type { SignedPublicNostrEvent } from "../../protocol/kernel"
import type {
  NormalizedOwnerRelayListPubkey,
  OwnerRelayListEvidenceRecord,
  OwnerRelayListLookupCoverage,
} from "../../protocol/network"

export interface OwnerRelayListEventObservation {
  signedEvent: SignedPublicNostrEvent
  sourceRelayUrls?: readonly string[]
  observedAt?: number
  completeObservedAt?: number
}

export interface ReconcileOwnerRelayListEvidenceInput {
  pubkey: string
  observations?: readonly OwnerRelayListEventObservation[]
  lookup: {
    observedAt: number
    coverage: OwnerRelayListLookupCoverage
    hadEvent: boolean
    eventId?: string
    sources?: import("../../protocol/network/account-network-evidence").AccountNetworkReadEvidence["sources"]
  }
  cachedAt?: number
}

export interface OwnerRelayListEvidenceRepository {
  get(
    pubkey: NormalizedOwnerRelayListPubkey
  ): Promise<OwnerRelayListEvidenceRecord | undefined>
  reconcile(
    input: ReconcileOwnerRelayListEvidenceInput
  ): Promise<OwnerRelayListEvidenceRecord>
}
