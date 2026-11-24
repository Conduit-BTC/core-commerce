import type {
  AccountNetworkMutationRepository,
  AccountNetworkMutationSnapshot,
  AccountNetworkStagedCheckpoint,
  StageAccountNetworkMutationInput,
} from "../../engine/ports/account-network-mutation-repository"
import { EVENT_KINDS } from "../../protocol/kernel"
import type {
  AccountNetworkLocalState,
  InboxDeclarationEvidenceRecord,
  OwnerRelayListEvidenceRecord,
} from "../../protocol/network"
import { emptyAccountNetworkLocalState } from "../../protocol/network/account-network-local-state"
import {
  AccountNetworkMutationError,
  initialRelayOutcomes,
} from "../../protocol/network/account-network-mutation"
import {
  normalizeInboxDeclarationEvidencePubkey,
  type RestageInboxDeclarationDistributionInput,
} from "../../protocol/network/inbox-declaration-evidence-record"
import type { NetworkPreferenceDistributionOutcomeUpdate } from "../../protocol/network/network-preference-delivery"
import { normalizeOwnerRelayListPubkey } from "../../protocol/network/owner-relay-list-evidence-record"
import { db } from "./database"

export function createDexieAccountNetworkMutationRepository(helpers: {
  admitCurrentMutationSnapshot: (
    current: AccountNetworkMutationSnapshot,
    admittedBefore: AccountNetworkMutationSnapshot
  ) => AccountNetworkMutationSnapshot
  admitMutationSnapshot: (
    snapshot: AccountNetworkMutationSnapshot
  ) => Promise<AccountNetworkMutationSnapshot>
  admitStagedCheckpoints: (
    checkpoints: readonly AccountNetworkStagedCheckpoint[]
  ) => Promise<AccountNetworkStagedCheckpoint[]>
  applyInboxDeclarationDistributionOutcomes: (
    existing: InboxDeclarationEvidenceRecord,
    update: NetworkPreferenceDistributionOutcomeUpdate
  ) => InboxDeclarationEvidenceRecord
  applyInboxDeclarationDistributionRestage: (
    existing: InboxDeclarationEvidenceRecord,
    input: RestageInboxDeclarationDistributionInput
  ) => InboxDeclarationEvidenceRecord
  applyOwnerRelayListDistributionOutcomes: (
    existing: OwnerRelayListEvidenceRecord,
    update: NetworkPreferenceDistributionOutcomeUpdate
  ) => OwnerRelayListEvidenceRecord
  applyStageToSnapshot: (
    snapshot: AccountNetworkMutationSnapshot,
    input: StageAccountNetworkMutationInput
  ) => AccountNetworkMutationSnapshot
  cloneSnapshot: (
    snapshot: AccountNetworkMutationSnapshot
  ) => AccountNetworkMutationSnapshot
  inboxRestageRelayUrls: (
    localState: AccountNetworkLocalState,
    publishRelayUrls: readonly string[]
  ) => string[]
  normalizeAccountNetworkLocalState: (
    value: unknown,
    expectedPubkey?: string
  ) => AccountNetworkLocalState
  normalizePubkey: (pubkey: string) => string
}): AccountNetworkMutationRepository {
  const {
    admitCurrentMutationSnapshot,
    admitMutationSnapshot,
    admitStagedCheckpoints,
    applyInboxDeclarationDistributionOutcomes,
    applyInboxDeclarationDistributionRestage,
    applyOwnerRelayListDistributionOutcomes,
    applyStageToSnapshot,
    cloneSnapshot,
    inboxRestageRelayUrls,
    normalizeAccountNetworkLocalState,
    normalizePubkey,
  } = helpers
  return {
    async get(pubkey) {
      const normalized = normalizePubkey(pubkey)
      const ownerPubkey = normalizeOwnerRelayListPubkey(normalized)!
      const inboxPubkey = normalizeInboxDeclarationEvidencePubkey(normalized)!
      const [ownerRelayList, inboxDeclaration, local] = await Promise.all([
        db.ownerRelayListEvidence.get(ownerPubkey),
        db.inboxDeclarationEvidence.get(inboxPubkey),
        db.accountNetworkLocalState.get(normalized),
      ])
      return await admitMutationSnapshot({
        ownerRelayList,
        inboxDeclaration,
        localState: normalizeAccountNetworkLocalState(
          local ?? emptyAccountNetworkLocalState(normalized)
        ),
      })
    },
    async stage(input) {
      const normalized = normalizePubkey(input.pubkey)
      const checkpoints = await admitStagedCheckpoints(input.checkpoints)
      const admittedBeforeTransaction = await this.get(normalized)
      return await db.transaction(
        "rw",
        db.ownerRelayListEvidence,
        db.inboxDeclarationEvidence,
        db.accountNetworkLocalState,
        async () => {
          const [ownerRelayList, inboxDeclaration, local] = await Promise.all([
            db.ownerRelayListEvidence.get(
              normalizeOwnerRelayListPubkey(normalized)!
            ),
            db.inboxDeclarationEvidence.get(
              normalizeInboxDeclarationEvidencePubkey(normalized)!
            ),
            db.accountNetworkLocalState.get(normalized),
          ])
          const rawCurrent: AccountNetworkMutationSnapshot = {
            ownerRelayList,
            inboxDeclaration,
            localState: normalizeAccountNetworkLocalState(
              local ?? emptyAccountNetworkLocalState(normalized)
            ),
          }
          const current = admitCurrentMutationSnapshot(
            rawCurrent,
            admittedBeforeTransaction
          )
          const next = applyStageToSnapshot(current, {
            ...input,
            checkpoints,
            pubkey: normalized,
          })
          if (next.ownerRelayList) {
            await db.ownerRelayListEvidence.put(
              structuredClone(next.ownerRelayList)
            )
          }
          if (next.inboxDeclaration) {
            await db.inboxDeclarationEvidence.put(
              structuredClone(next.inboxDeclaration)
            )
          }
          await db.accountNetworkLocalState.put(
            structuredClone(next.localState)
          )
          return cloneSnapshot(next)
        }
      )
    },
    async restageInboxDistribution(input) {
      const normalized = normalizePubkey(input.pubkey)
      const admittedBeforeTransaction = await this.get(normalized)
      await db.transaction(
        "rw",
        db.inboxDeclarationEvidence,
        db.accountNetworkLocalState,
        async () => {
          const inboxPubkey =
            normalizeInboxDeclarationEvidencePubkey(normalized)!
          const [existing, storedLocalState] = await Promise.all([
            db.inboxDeclarationEvidence.get(inboxPubkey),
            db.accountNetworkLocalState.get(normalized),
          ])
          if (!existing) {
            throw new AccountNetworkMutationError(
              "evidence_changed",
              "The retained inbox declaration changed before redistribution."
            )
          }
          const current = admitCurrentMutationSnapshot(
            {
              inboxDeclaration: existing,
              localState: normalizeAccountNetworkLocalState(
                storedLocalState ?? emptyAccountNetworkLocalState(normalized)
              ),
            },
            {
              inboxDeclaration: admittedBeforeTransaction.inboxDeclaration,
              localState: admittedBeforeTransaction.localState,
            }
          )
          const publishRelayUrls = inboxRestageRelayUrls(
            storedLocalState ?? emptyAccountNetworkLocalState(normalized),
            input.publishRelayUrls
          )
          const next = applyInboxDeclarationDistributionRestage(
            current.inboxDeclaration!,
            {
              ...input,
              pubkey: normalized,
              publishRelayUrls,
              relayOutcomes: initialRelayOutcomes(publishRelayUrls),
              cachedAt: input.stagedAt,
            }
          )
          await db.inboxDeclarationEvidence.put(next)
        }
      )
      return await this.get(normalized)
    },
    async recordOutcomes(input) {
      const normalized = normalizePubkey(input.pubkey)
      const admittedBeforeTransaction = await this.get(normalized)
      return await db.transaction(
        "rw",
        db.ownerRelayListEvidence,
        db.inboxDeclarationEvidence,
        db.accountNetworkLocalState,
        async () => {
          const [ownerRelayList, inboxDeclaration, local] = await Promise.all([
            db.ownerRelayListEvidence.get(
              normalizeOwnerRelayListPubkey(normalized)!
            ),
            db.inboxDeclarationEvidence.get(
              normalizeInboxDeclarationEvidencePubkey(normalized)!
            ),
            db.accountNetworkLocalState.get(normalized),
          ])
          const rawCurrent: AccountNetworkMutationSnapshot = {
            ownerRelayList,
            inboxDeclaration,
            localState: normalizeAccountNetworkLocalState(
              local ?? emptyAccountNetworkLocalState(normalized)
            ),
          }
          const current = admitCurrentMutationSnapshot(
            rawCurrent,
            admittedBeforeTransaction
          )
          if (input.kind === EVENT_KINDS.RELAY_LIST) {
            const pending = current.ownerRelayList?.pendingDistribution
            if (pending?.signedEvent.id === input.signedEventId) {
              current.ownerRelayList = applyOwnerRelayListDistributionOutcomes(
                current.ownerRelayList!,
                input.update
              )
              await db.ownerRelayListEvidence.put(current.ownerRelayList)
            }
          } else {
            const pending = current.inboxDeclaration?.pendingDistribution
            if (pending?.signedEvent.id === input.signedEventId) {
              current.inboxDeclaration =
                applyInboxDeclarationDistributionOutcomes(
                  current.inboxDeclaration!,
                  input.update
                )
              await db.inboxDeclarationEvidence.put(current.inboxDeclaration)
            }
          }
          return cloneSnapshot(current)
        }
      )
    },
  }
}
