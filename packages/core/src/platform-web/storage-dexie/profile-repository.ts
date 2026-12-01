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

/**
 * Visit every cached profile, one page at a time in pubkey order, so a large
 * cache is never held in memory at once. Each page is its own short read.
 */
export async function forEachCachedProfilePage(
  visit: (rows: CachedProfile[]) => void,
  pageSize = 1_000
): Promise<void> {
  let after: string | undefined
  for (;;) {
    const rows = await (
      after === undefined
        ? db.profiles.limit(pageSize)
        : db.profiles.where("pubkey").above(after).limit(pageSize)
    ).toArray()
    if (rows.length > 0) visit(rows)
    if (rows.length < pageSize) return
    after = rows[rows.length - 1]!.pubkey
  }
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
