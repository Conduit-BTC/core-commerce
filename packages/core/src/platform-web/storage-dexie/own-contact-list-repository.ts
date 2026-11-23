import type {
  AdmittedOwnContactListSnapshot,
  CachedOwnContactListSnapshot,
} from "../../protocol/identity"
import { db } from "./database"

export function loadOwnContactListSnapshotRow(pubkey: string) {
  return db.ownContactListSnapshots.get(pubkey)
}

export function persistOwnContactListSnapshotTransaction(
  normalized: AdmittedOwnContactListSnapshot,
  chooseAfterBaseCheck: (
    current: CachedOwnContactListSnapshot | undefined
  ) => AdmittedOwnContactListSnapshot
) {
  return db.transaction("rw", db.ownContactListSnapshots, async () => {
    const current = await db.ownContactListSnapshots.get(normalized.pubkey)
    const next = chooseAfterBaseCheck(current)
    await db.ownContactListSnapshots.put(next)
    return next
  })
}
