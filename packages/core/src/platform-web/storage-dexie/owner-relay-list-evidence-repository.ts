import type {
  OwnerRelayListEvidenceRepository,
  ReconcileOwnerRelayListEvidenceInput,
} from "../../engine/ports/owner-relay-list-evidence-repository"
import type { OwnerRelayListEvidenceRecord } from "../../protocol/network"
import {
  OwnerRelayListEvidenceUnavailableError,
  cloneRecord,
  normalizeOwnerRelayListPubkey,
} from "../../protocol/network/owner-relay-list-evidence-record"
import { db } from "./database"

export function createDexieOwnerRelayListEvidenceRepository(helpers: {
  admitOwnerRecord: (
    record: OwnerRelayListEvidenceRecord | undefined
  ) => Promise<OwnerRelayListEvidenceRecord | undefined>
  applyRepositoryReconciliation: (
    existing: OwnerRelayListEvidenceRecord | undefined,
    input: ReconcileOwnerRelayListEvidenceInput
  ) => OwnerRelayListEvidenceRecord
}): OwnerRelayListEvidenceRepository {
  const { admitOwnerRecord, applyRepositoryReconciliation } = helpers
  return {
    async get(pubkey) {
      const record = await db.ownerRelayListEvidence.get(pubkey)
      try {
        return await admitOwnerRecord(record)
      } catch (error) {
        if (error instanceof OwnerRelayListEvidenceUnavailableError) throw error
        return undefined
      }
    },
    async reconcile(input) {
      const pubkey = normalizeOwnerRelayListPubkey(input.pubkey)
      if (!pubkey) {
        throw new Error("Owner relay-list evidence requires a valid hex pubkey")
      }
      const before = await db.ownerRelayListEvidence.get(pubkey)
      let admittedBefore: OwnerRelayListEvidenceRecord | undefined
      try {
        admittedBefore = await admitOwnerRecord(before)
      } catch (error) {
        if (error instanceof OwnerRelayListEvidenceUnavailableError) throw error
        admittedBefore = undefined
      }
      return await db.transaction("rw", db.ownerRelayListEvidence, async () => {
        const existing = await db.ownerRelayListEvidence.get(pubkey)
        if (JSON.stringify(existing) !== JSON.stringify(before)) {
          throw new Error(
            "Owner relay-list evidence changed during verification"
          )
        }
        const record = applyRepositoryReconciliation(admittedBefore, input)
        if (!existing || JSON.stringify(existing) !== JSON.stringify(record)) {
          await db.ownerRelayListEvidence.put(cloneRecord(record))
        }
        return cloneRecord(record)
      })
    },
  }
}
