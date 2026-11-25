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
  const tables = () => [
    db.ownerRelayListEvidence,
    db.inboxDeclarationEvidence,
    db.accountNetworkLocalState,
  ]
  const readRows = (pubkey: string) =>
    Promise.all([
      db.ownerRelayListEvidence.get(normalizeOwnerRelayListPubkey(pubkey)!),
      db.inboxDeclarationEvidence.get(
        normalizeInboxDeclarationEvidencePubkey(pubkey)!
      ),
      db.accountNetworkLocalState.get(pubkey),
    ])
  /** The three rows as stored, read in one transaction so they agree. */
  const readSnapshot = async (pubkey: string) => {
    const rows = await db.transaction("r", tables(), () => readRows(pubkey))
    const [ownerRelayList, inboxDeclaration, local] = rows
    const snapshot: AccountNetworkMutationSnapshot = {
      ownerRelayList,
      inboxDeclaration,
      localState: normalizeAccountNetworkLocalState(
        local ?? emptyAccountNetworkLocalState(pubkey)
      ),
    }
    return { rows, snapshot }
  }
  /**
   * Signatures are checked outside any transaction (the check cannot run
   * inside one). The write then runs in one transaction over the three
   * tables, only when no row has changed in any way since that read: the
   * owner and inbox repositories' rule.
   */
  const writeVerified = async <T>(
    pubkey: string,
    write: (current: AccountNetworkMutationSnapshot) => Promise<T>
  ): Promise<T> => {
    const before = await readSnapshot(pubkey)
    const admitted = await admitMutationSnapshot(before.snapshot)
    return await db.transaction("rw", tables(), async () => {
      if (
        JSON.stringify(await readRows(pubkey)) !== JSON.stringify(before.rows)
      ) {
        throw new AccountNetworkMutationError(
          "evidence_changed",
          "Durable Network evidence changed while it was being verified."
        )
      }
      return await write(cloneSnapshot(admitted))
    })
  }
  return {
    async get(pubkey) {
      const normalized = normalizePubkey(pubkey)
      return await admitMutationSnapshot(
        (await readSnapshot(normalized)).snapshot
      )
    },
    async stage(input) {
      const normalized = normalizePubkey(input.pubkey)
      const checkpoints = await admitStagedCheckpoints(input.checkpoints)
      return await writeVerified(normalized, async (current) => {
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
        await db.accountNetworkLocalState.put(structuredClone(next.localState))
        return cloneSnapshot(next)
      })
    },
    async restageInboxDistribution(input) {
      const normalized = normalizePubkey(input.pubkey)
      await writeVerified(normalized, async (current) => {
        if (!current.inboxDeclaration) {
          throw new AccountNetworkMutationError(
            "evidence_changed",
            "The retained inbox declaration changed before redistribution."
          )
        }
        const publishRelayUrls = inboxRestageRelayUrls(
          current.localState,
          input.publishRelayUrls
        )
        await db.inboxDeclarationEvidence.put(
          applyInboxDeclarationDistributionRestage(current.inboxDeclaration, {
            ...input,
            pubkey: normalized,
            publishRelayUrls,
            relayOutcomes: initialRelayOutcomes(publishRelayUrls),
            cachedAt: input.stagedAt,
          })
        )
      })
      return await this.get(normalized)
    },
    async recordOutcomes(input) {
      const normalized = normalizePubkey(input.pubkey)
      return await writeVerified(normalized, async (current) => {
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
      })
    },
  }
}
