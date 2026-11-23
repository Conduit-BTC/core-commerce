import type {
  CachedProfile,
  CachedProfileRetentionResult,
} from "../../protocol/identity"
import { db } from "./database"

export async function loadCachedProfileRowsByPubkey(
  pubkeys: readonly string[]
): Promise<Map<string, CachedProfile>> {
  if (pubkeys.length === 0) return new Map()
  const rows = await db.profiles.bulkGet([...pubkeys])
  return new Map(
    rows
      .filter((row): row is CachedProfile => !!row)
      .map((row) => [row.pubkey, row])
  )
}

export function loadCachedProfileRowsUpTo(limit: number) {
  return db.profiles.limit(limit).toArray()
}

export function bulkGetCachedProfileRows(pubkeys: string[]) {
  return db.profiles.bulkGet(pubkeys)
}

export function retainStrongestCachedProfilesTransaction(
  helpers: {
    reduceCachedProfileRows: (
      candidates: readonly CachedProfile[],
      currentRows: readonly (CachedProfile | undefined)[]
    ) => CachedProfileRetentionResult & { updates: CachedProfile[] }
  },
  candidates: readonly CachedProfile[],
  pubkeys: string[]
) {
  const { reduceCachedProfileRows } = helpers
  return db.transaction("rw", db.profiles, async () => {
    const currentRows = await db.profiles.bulkGet(pubkeys)
    const { rows, updates, displacedPubkeys } = reduceCachedProfileRows(
      candidates,
      currentRows
    )
    if (updates.length > 0) await db.profiles.bulkPut(updates)
    return { rows, displacedPubkeys }
  })
}
