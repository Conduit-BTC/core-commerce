import type { EVENT_KINDS, SignedPublicNostrEvent } from "../../protocol/kernel"
import type {
  AccountNetworkLocalState,
  InboxDeclarationEvidenceRecord,
  OwnerRelayListEvidenceRecord,
} from "../../protocol/network"
import type { NetworkPreferenceDistributionOutcomeUpdate } from "../../protocol/network/network-preference-delivery"

export type AccountNetworkSignedKind =
  typeof EVENT_KINDS.RELAY_LIST | typeof EVENT_KINDS.PRIVATE_MESSAGE_RELAYS

export interface AccountNetworkMutationSnapshot {
  ownerRelayList?: OwnerRelayListEvidenceRecord
  inboxDeclaration?: InboxDeclarationEvidenceRecord
  localState: AccountNetworkLocalState
}

export interface AccountNetworkStagedCheckpoint {
  kind: AccountNetworkSignedKind
  signedEvent: SignedPublicNostrEvent
  publishRelayUrls: string[]
  /** Kind-10050 only: canonical shared subset that owns cutover confirmation. */
  confirmationRelayUrls?: string[]
}

export interface StageAccountNetworkMutationInput {
  pubkey: string
  expectedRelayListEventId: string | null
  expectedInboxDeclarationEventId: string | null
  /** Compare-and-swap guard for signer-free whole-relay cutoffs. */
  expectedExcludedRelayUrls: readonly string[]
  checkpoints: readonly AccountNetworkStagedCheckpoint[]
  previousInboxRelayUrls: readonly string[]
  removedRelayUrls: readonly string[]
  stagedAt: number
}

export interface AccountNetworkMutationRepository {
  get(pubkey: string): Promise<AccountNetworkMutationSnapshot>
  stage(
    input: StageAccountNetworkMutationInput
  ): Promise<AccountNetworkMutationSnapshot>
  /** Atomically replace only the exact retained kind-10050 delivery plan. */
  restageInboxDistribution(input: {
    pubkey: string
    signedEvent: SignedPublicNostrEvent
    expectedPublishRelayUrls: readonly string[]
    publishRelayUrls: readonly string[]
    stagedAt: number
  }): Promise<AccountNetworkMutationSnapshot>
  recordOutcomes(input: {
    pubkey: string
    kind: AccountNetworkSignedKind
    signedEventId: string
    update: NetworkPreferenceDistributionOutcomeUpdate
  }): Promise<AccountNetworkMutationSnapshot>
}
