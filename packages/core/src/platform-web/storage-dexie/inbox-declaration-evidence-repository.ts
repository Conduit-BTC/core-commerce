import type {
  InboxDeclarationEvidenceRepository,
  MergeInboxDeclarationEvidenceInput,
  RecordInboxDeclarationCutoverRecoveryReadbackInput,
} from "../../engine/ports/inbox-declaration-evidence-repository"
import type { InboxDeclarationEvidenceRecord } from "../../protocol/network"
import {
  InboxDeclarationEvidenceUnavailableError,
  normalizeInboxDeclarationEvidencePubkey,
  type InboxDeclarationEvidenceCandidate,
} from "../../protocol/network/inbox-declaration-evidence-record"
import type { NetworkPreferenceDistributionOutcomeUpdate } from "../../protocol/network/network-preference-delivery"
import { db } from "./database"

export function createDexieInboxDeclarationEvidenceRepository(
  helpers: {
    admitInboxRecord: (
      record: InboxDeclarationEvidenceRecord | undefined
    ) => Promise<InboxDeclarationEvidenceRecord | undefined>
    applyEvidenceMerge: (
      existing: InboxDeclarationEvidenceRecord | undefined,
      candidate: InboxDeclarationEvidenceCandidate
    ) => InboxDeclarationEvidenceRecord
    applyInboxDeclarationCutoverRecoveryReadback: (
      record: InboxDeclarationEvidenceRecord,
      input: RecordInboxDeclarationCutoverRecoveryReadbackInput
    ) => InboxDeclarationEvidenceRecord
    applyInboxDeclarationDistributionOutcomes: (
      existing: InboxDeclarationEvidenceRecord,
      update: NetworkPreferenceDistributionOutcomeUpdate
    ) => InboxDeclarationEvidenceRecord
    cloneInboxDeclarationEvidenceRecord: <
      T extends InboxDeclarationEvidenceRecord,
    >(
      record: T
    ) => T
    createMergeCandidates: (
      inputs: readonly MergeInboxDeclarationEvidenceInput[],
      now: () => number
    ) => InboxDeclarationEvidenceCandidate[]
  },
  now: () => number = Date.now
): InboxDeclarationEvidenceRepository {
  const {
    admitInboxRecord,
    applyEvidenceMerge,
    applyInboxDeclarationCutoverRecoveryReadback,
    applyInboxDeclarationDistributionOutcomes,
    cloneInboxDeclarationEvidenceRecord,
    createMergeCandidates,
  } = helpers
  const recordCutoverRecoveryReadback = async (
    input: RecordInboxDeclarationCutoverRecoveryReadbackInput
  ): Promise<InboxDeclarationEvidenceRecord> => {
    const pubkey = normalizeInboxDeclarationEvidencePubkey(input.pubkey)
    if (!pubkey) {
      throw new Error("Inbox declaration evidence requires a valid hex pubkey")
    }
    const before = await db.inboxDeclarationEvidence.get(pubkey)
    const admittedBefore = await admitInboxRecord(before)
    return db.transaction("rw", db.inboxDeclarationEvidence, async () => {
      const existing = await db.inboxDeclarationEvidence.get(pubkey)
      if (!existing || !admittedBefore) {
        throw new Error(
          "Inbox cutover readback requires an existing locally planned batch"
        )
      }
      if (JSON.stringify(existing) !== JSON.stringify(before)) {
        throw new Error("Inbox declaration changed during verification")
      }
      let finalRecord = applyInboxDeclarationCutoverRecoveryReadback(
        admittedBefore,
        input
      )
      const pending = finalRecord.pendingDistribution
      if (
        pending?.signedEvent.id === input.replacementEventId &&
        pending.signedEvent.sig === input.replacementEventSig
      ) {
        const publishRelayUrls = new Set(pending.publishRelayUrls)
        const readback = input.readback.filter((observation) =>
          publishRelayUrls.has(observation.relayUrl)
        )
        if (readback.length > 0) {
          finalRecord = applyInboxDeclarationDistributionOutcomes(finalRecord, {
            readback,
            observedAt: input.observedAt,
          })
        }
      }
      if (JSON.stringify(existing) !== JSON.stringify(finalRecord)) {
        await db.inboxDeclarationEvidence.put(
          cloneInboxDeclarationEvidenceRecord(finalRecord)
        )
      }
      return cloneInboxDeclarationEvidenceRecord(finalRecord)
    })
  }

  const mergeBatch = async (
    inputs: readonly MergeInboxDeclarationEvidenceInput[]
  ): Promise<InboxDeclarationEvidenceRecord> => {
    const candidates = createMergeCandidates(inputs, now)
    const before = await db.inboxDeclarationEvidence.get(candidates[0]!.pubkey)
    let admittedBefore: InboxDeclarationEvidenceRecord | undefined
    try {
      admittedBefore = await admitInboxRecord(before)
    } catch (error) {
      if (error instanceof InboxDeclarationEvidenceUnavailableError) throw error
      admittedBefore = undefined
    }
    return db.transaction("rw", db.inboxDeclarationEvidence, async () => {
      const existing = await db.inboxDeclarationEvidence.get(
        candidates[0]!.pubkey
      )
      if (JSON.stringify(existing) !== JSON.stringify(before)) {
        throw new Error("Inbox declaration changed during verification")
      }
      let finalRecord = admittedBefore
      for (const candidate of candidates) {
        finalRecord = applyEvidenceMerge(finalRecord, candidate)
      }
      if (
        !existing ||
        JSON.stringify(existing) !== JSON.stringify(finalRecord!)
      ) {
        await db.inboxDeclarationEvidence.put(
          cloneInboxDeclarationEvidenceRecord(finalRecord!)
        )
      }
      return cloneInboxDeclarationEvidenceRecord(finalRecord!)
    })
  }

  return {
    async get(pubkey) {
      const stored = await db.inboxDeclarationEvidence.get(pubkey)
      if (!stored) return undefined
      try {
        const admitted = await admitInboxRecord(stored)
        return admitted
          ? cloneInboxDeclarationEvidenceRecord(admitted)
          : undefined
      } catch (error) {
        if (error instanceof InboxDeclarationEvidenceUnavailableError)
          throw error
        return undefined
      }
    },

    merge: (input) => mergeBatch([input]),
    mergeBatch,
    recordCutoverRecoveryReadback,
  }
}
