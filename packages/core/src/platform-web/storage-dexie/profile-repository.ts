import type {
  CachedProfile,
  CachedProfileRetentionResult,
} from "../../protocol/identity"
import { compareProfileFrontiers } from "../../protocol/identity/profile-frontier"
import { getMerchantOrderPhase } from "../../protocol/orders/merchant-order-phase"
import { buildMerchantConversationSummaries } from "../../protocol/orders/order-conversation-projections"
import { readAuthSession } from "../storage/auth-session-store"
import { readRetainedInboxProjections } from "./commerce-inbox-store"
import { db, type ProfileFrontierRow } from "./database"

// Profiles kept when the cache is pruned: the caller's `cacheLimit`
// (`advanced.identity.profileCacheLimit`), else this. Pruning runs after a
// write leaves more rows than the limit plus PROFILE_CACHE_PRUNE_SLACK, so
// once per 500 new profiles rather than on every write.
const PROFILE_CACHE_LIMIT = 5_000
const PROFILE_CACHE_PRUNE_SLACK = 500

/**
 * Each account's stored profile, by pubkey (see `readStoredProfiles`): a
 * pruned account's kept frontier, without content, outranks an older row.
 */
export async function loadCachedProfileRowsByPubkey(
  pubkeys: readonly string[]
): Promise<Map<string, CachedProfile>> {
  if (pubkeys.length === 0) return new Map()
  const rows = await bulkGetCachedProfileRows([...pubkeys])
  return new Map(
    rows
      .filter((row): row is CachedProfile => !!row)
      .map((row) => [row.pubkey, row])
  )
}

/**
 * Visit every cached profile, newest `cachedAt` first (equal times in pubkey
 * order), in pages of `pageSize` rows, so a large cache is never held in
 * memory at once. The index is read a page of keys at a time, and each read
 * is its own transaction.
 */
export async function forEachCachedProfilePage(
  visit: (rows: CachedProfile[]) => void,
  pageSize = 1_000
): Promise<void> {
  const byTime = db.profiles.where("cachedAt")
  const queued: string[] = []
  const visitQueued = async (all: boolean) => {
    while (queued.length > 0 && (all || queued.length >= pageSize)) {
      const page = queued.splice(0, pageSize)
      const rows = (await db.profiles.bulkGet(page)).filter(
        (row): row is CachedProfile => row !== undefined
      )
      if (rows.length > 0) visit(rows)
    }
  }
  // Read newest first, the index lists equal times in descending pubkey
  // order. So each read of up to a page of keys queues only the times it
  // holds in full, sorted by pubkey, and the next read starts at the oldest
  // time it saw. A run of one time that fills a whole read is read on its
  // own, whole and in pubkey order: the rows of one profile read share a
  // time, so a run is as long as one read's batch.
  let range = db.profiles.orderBy("cachedAt")
  for (;;) {
    const keys: Array<{ cachedAt: number; pubkey: string }> = []
    await range
      .reverse()
      .limit(pageSize)
      .eachKey((cachedAt, cursor) => {
        keys.push({ cachedAt: Number(cachedAt), pubkey: cursor.primaryKey })
      })
    const oldest =
      keys.length === pageSize ? keys[keys.length - 1]!.cachedAt : undefined
    const whole =
      oldest === undefined
        ? keys
        : keys.filter(({ cachedAt }) => cachedAt !== oldest)
    whole.sort(
      (left, right) =>
        right.cachedAt - left.cachedAt ||
        (left.pubkey < right.pubkey ? -1 : left.pubkey > right.pubkey ? 1 : 0)
    )
    queued.push(...whole.map(({ pubkey }) => pubkey))
    if (oldest === undefined) break
    if (whole.length > 0) {
      range = byTime.belowOrEqual(oldest)
    } else {
      queued.push(...(await byTime.equals(oldest).primaryKeys()))
      range = byTime.below(oldest)
    }
    await visitQueued(false)
  }
  await visitQueued(true)
}

/** The signed kind-0 id and time a row holds, when it holds both. */
function profileFrontierOf(
  row: CachedProfile | undefined
): ProfileFrontierRow | undefined {
  return row?.eventId &&
    Number.isSafeInteger(row.eventCreatedAt) &&
    row.eventCreatedAt! >= 0
    ? {
        pubkey: row.pubkey,
        eventId: row.eventId,
        eventCreatedAt: row.eventCreatedAt!,
      }
    : undefined
}

/**
 * Each account's stored profile: its profile row, unless the newest kind-0
 * this device has seen for it is newer than the row's (the row was pruned,
 * or rewritten since by a tab running older code). Then only that event's id
 * and time, without content: it refuses an older profile, and it is neither
 * a profile to show nor an address to pay. Call inside a transaction over
 * both tables.
 */
export async function readStoredProfiles(pubkeys: string[]) {
  const rows = await db.profiles.bulkGet(pubkeys)
  const frontiers = await db.profileFrontiers.bulkGet(pubkeys)
  const selected = pubkeys.map((pubkey, index): CachedProfile | undefined => {
    const row = rows[index]
    const frontier = frontiers[index]
    if (
      !frontier ||
      (row &&
        compareProfileFrontiers(
          { createdAt: row.eventCreatedAt, eventId: row.eventId },
          { createdAt: frontier.eventCreatedAt, eventId: frontier.eventId }
        ) >= 0)
    ) {
      return row
    }
    return {
      pubkey,
      eventId: frontier.eventId,
      eventCreatedAt: frontier.eventCreatedAt,
      cachedAt: 0,
    }
  })
  return { rows, selected }
}

export function bulkGetCachedProfileRows(
  pubkeys: string[]
): Promise<Array<CachedProfile | undefined>> {
  return db.transaction("r", db.profiles, db.profileFrontiers, async () => {
    return (await readStoredProfiles(pubkeys)).selected
  })
}

export async function retainStrongestCachedProfilesTransaction(
  helpers: {
    reduceCachedProfileRows: (
      candidates: readonly CachedProfile[],
      currentRows: readonly (CachedProfile | undefined)[]
    ) => CachedProfileRetentionResult & { updates: CachedProfile[] }
    /** Profiles kept when the cache is pruned. Default PROFILE_CACHE_LIMIT. */
    cacheLimit?: number
  },
  candidates: readonly CachedProfile[],
  pubkeys: string[]
) {
  const { reduceCachedProfileRows } = helpers
  const cacheLimit = helpers.cacheLimit ?? PROFILE_CACHE_LIMIT
  let cachedProfiles = 0
  const retained = await db.transaction(
    "rw",
    db.profiles,
    db.profileFrontiers,
    async () => {
      // A pruned account's kept frontier counts as its current row, so an
      // older profile never takes the place of the newest one seen.
      const { rows: storedRows, selected: currentRows } =
        await readStoredProfiles(pubkeys)
      const { rows, updates, displacedPubkeys } = reduceCachedProfileRows(
        candidates,
        currentRows
      )
      if (updates.length > 0) await db.profiles.bulkPut(updates)
      // Only a new row grows the cache.
      if (storedRows.includes(undefined)) {
        cachedProfiles = await db.profiles.count()
      }
      return { rows, displacedPubkeys }
    }
  )
  if (cachedProfiles > cacheLimit + PROFILE_CACHE_PRUNE_SLACK) {
    // The write has committed; a failed prune is left for the next write.
    await pruneCachedProfiles(cacheLimit).catch(() => undefined)
  }
  return retained
}

/**
 * Buyers of the signed-in seller's received orders that are still open
 * (neither completed nor cancelled), from the inbox this device keeps for
 * the account, opened with the device key (no signer). Received orders have
 * no payment lifecycle on this device. Throws when the inbox cannot be read.
 */
async function readOpenReceivedOrderBuyers(
  principal: string
): Promise<string[]> {
  const projections = await readRetainedInboxProjections(
    principal,
    () => readAuthSession()?.userPubkey === principal,
    db,
    ["order"]
  )
  const messages = projections.flatMap(({ projection }) =>
    projection.kind === "order" ? [projection.message] : []
  )
  return buildMerchantConversationSummaries(messages, principal)
    .filter(({ status }) => {
      const phase = getMerchantOrderPhase(status)
      return phase !== "completed" && phase !== "cancelled"
    })
    .map(({ buyerPubkey }) => buyerPubkey)
}

/**
 * Keep `cacheLimit` profiles and delete the rest, in one transaction.
 * Never deleted, and counted first: the signed-in account's profile, both
 * parties to every order lifecycle not completed or cancelled, and the buyer
 * of every open order the signed-in seller received. The rows left are the
 * newest others by `cachedAt` (when the stored kind-0 was last fetched or
 * seen again). A prune so ends at the limit, below the pruning threshold,
 * unless the never-deleted rows alone pass the limit; then only they remain.
 * A deleted row's signed kind-0 id and time stay in `profileFrontiers`.
 */
async function pruneCachedProfiles(cacheLimit: number): Promise<void> {
  // Session, order and profile pubkeys are all lowercase hex.
  const kept = new Set<string>()
  const ownPubkey = readAuthSession()?.userPubkey
  if (ownPubkey) {
    kept.add(ownPubkey)
    // Read before the transaction, which cannot wait on the inbox's
    // decryption. An inbox that cannot be read stops this prune.
    for (const buyer of await readOpenReceivedOrderBuyers(ownPubkey)) {
      kept.add(buyer)
    }
  }
  await db.transaction(
    "rw",
    db.profiles,
    db.profileFrontiers,
    db.orderLifecycles,
    async () => {
      const newestFirst = await db.profiles
        .orderBy("cachedAt")
        .reverse()
        .primaryKeys()
      if (newestFirst.length <= cacheLimit) return
      await db.orderLifecycles
        .where("phase")
        .noneOf(["completed", "cancelled"])
        .each((order) => {
          kept.add(order.buyerPubkey)
          kept.add(order.merchantPubkey)
        })
      // The kept rows take their places first; the newest others fill the
      // rest of the limit.
      let room =
        cacheLimit - newestFirst.filter((pubkey) => kept.has(pubkey)).length
      const pruned = newestFirst.filter(
        (pubkey) => !kept.has(pubkey) && room-- <= 0
      )
      // The display data goes; the newest signed profile's id and time stay,
      // so an older profile a relay returns later is still refused.
      const { selected } = await readStoredProfiles(pruned)
      await db.profileFrontiers.bulkPut(
        selected.flatMap((row) => profileFrontierOf(row) ?? [])
      )
      await db.profiles.bulkDelete(pruned)
    }
  )
}
