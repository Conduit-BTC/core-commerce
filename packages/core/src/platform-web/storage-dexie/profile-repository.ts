import type {
  CachedProfile,
  CachedProfileRetentionResult,
} from "../../protocol/identity"
import { readAuthSession } from "../storage/auth-session-store"
import { db } from "./database"

/** Profiles kept when the cache is pruned. */
const PROFILE_CACHE_LIMIT = 5_000
// Pruning runs after a write leaves more rows than this, so once per 500 new
// profiles rather than on every write.
const PROFILE_CACHE_PRUNE_AT = 5_500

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
 * Visit every cached profile, newest `cachedAt` first (equal times in pubkey
 * order), one page at a time, so a large cache is never held in memory at
 * once. The order is read from the index alone; each page is its own read.
 */
export async function forEachCachedProfilePage(
  visit: (rows: CachedProfile[]) => void,
  pageSize = 1_000
): Promise<void> {
  const order: Array<{ pubkey: string; cachedAt: number }> = []
  await db.profiles.orderBy("cachedAt").eachKey((cachedAt, cursor) => {
    order.push({ pubkey: cursor.primaryKey, cachedAt: Number(cachedAt) })
  })
  // The sort is stable, so equal times keep the index's pubkey order.
  order.sort((left, right) => right.cachedAt - left.cachedAt)
  for (let start = 0; start < order.length; start += pageSize) {
    const page = order.slice(start, start + pageSize)
    const rows = (
      await db.profiles.bulkGet(page.map(({ pubkey }) => pubkey))
    ).filter((row): row is CachedProfile => row !== undefined)
    if (rows.length > 0) visit(rows)
  }
}

export function bulkGetCachedProfileRows(pubkeys: string[]) {
  return db.profiles.bulkGet(pubkeys)
}

export async function retainStrongestCachedProfilesTransaction(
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
  let cachedProfiles = 0
  const retained = await db.transaction("rw", db.profiles, async () => {
    const currentRows = await db.profiles.bulkGet(pubkeys)
    const { rows, updates, displacedPubkeys } = reduceCachedProfileRows(
      candidates,
      currentRows
    )
    if (updates.length > 0) await db.profiles.bulkPut(updates)
    // Only a new row grows the cache.
    if (currentRows.includes(undefined)) {
      cachedProfiles = await db.profiles.count()
    }
    return { rows, displacedPubkeys }
  })
  if (cachedProfiles > PROFILE_CACHE_PRUNE_AT) {
    // The write has committed; a failed prune is left for the next write.
    await pruneCachedProfiles().catch(() => undefined)
  }
  return retained
}

/**
 * Keep the newest PROFILE_CACHE_LIMIT profiles by `cachedAt` (when the stored
 * kind-0 was last fetched or seen again) and delete the rest, in one
 * transaction. Never deleted: the signed-in account's profile and both
 * parties to every order not completed or cancelled.
 */
function pruneCachedProfiles(): Promise<void> {
  // Session, order and profile pubkeys are all lowercase hex.
  const kept = new Set<string>()
  const ownPubkey = readAuthSession()?.userPubkey
  if (ownPubkey) kept.add(ownPubkey)
  return db.transaction("rw", db.profiles, db.orderLifecycles, async () => {
    const older = await db.profiles
      .orderBy("cachedAt")
      .reverse()
      .offset(PROFILE_CACHE_LIMIT)
      .primaryKeys()
    if (older.length === 0) return
    await db.orderLifecycles
      .where("phase")
      .noneOf(["completed", "cancelled"])
      .each((order) => {
        kept.add(order.buyerPubkey)
        kept.add(order.merchantPubkey)
      })
    await db.profiles.bulkDelete(older.filter((pubkey) => !kept.has(pubkey)))
  })
}
