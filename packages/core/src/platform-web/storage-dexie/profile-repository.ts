import type { CachedProfile } from "../../protocol/identity"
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
