import type {
  CachedProfile,
  CachedProfileRetentionResult,
  Profile,
} from "../../protocol/identity/model"
import {
  bulkGetCachedProfileRows,
  retainStrongestCachedProfilesTransaction,
} from "../../platform-web/storage-dexie/profile-repository"
import {
  compareCachedProfileFrontiers,
  hasKnownProfileFrontier,
  hasValidProfileEventContent,
  projectProfileContent,
  projectProfilePaymentAuthority,
  reduceCachedProfileRows,
  retainStrongestCachedProfileRow,
  type SelectedProfileContext,
} from "../../protocol/identity/profile-frontier"
import { config } from "../../config"

/**
 * Atomically retain the kind-0 winner against the row current at commit time.
 * IndexedDB serializes overlapping read/write transactions across tabs.
 */
async function retainStrongestCachedProfiles(
  candidates: readonly CachedProfile[]
): Promise<CachedProfileRetentionResult> {
  if (candidates.length === 0) {
    return { rows: [], displacedPubkeys: new Set() }
  }

  const pubkeys = Array.from(
    new Set(candidates.map((candidate) => candidate.pubkey))
  )
  return retainStrongestCachedProfilesTransaction(
    {
      reduceCachedProfileRows,
      cacheLimit: config.advanced.identity.profileCacheLimit,
    },
    candidates,
    pubkeys
  )
}

type ProfileCacheTestOverrides = {
  getCachedProfiles?: (
    pubkeys: string[]
  ) => Promise<Array<CachedProfile | undefined>>
  putCachedProfiles?: (rows: CachedProfile[]) => Promise<void>
}
let profileCacheTestOverrides: ProfileCacheTestOverrides = {}
let profileCacheWriteLock: Promise<void> = Promise.resolve()
// Failed writes remain until equal or stronger durable evidence is confirmed.
const unpersistedProfileRows = new Map<string, CachedProfile>()

function selectRetainedProfileRow(
  pubkey: string,
  durable: CachedProfile | undefined
): CachedProfile | undefined {
  const pending = unpersistedProfileRows.get(pubkey)
  if (!pending) return durable
  if (
    hasKnownProfileFrontier(durable) &&
    compareCachedProfileFrontiers(durable, pending) >= 0
  ) {
    unpersistedProfileRows.delete(pubkey)
  }
  // A pruned account's kept frontier (an id and time, no content) still
  // outranks an older row this session failed to store.
  return retainStrongestCachedProfileRow(durable, pending)
}

export function __setProfileCacheTestOverrides(
  overrides: ProfileCacheTestOverrides
): void {
  profileCacheTestOverrides = { ...profileCacheTestOverrides, ...overrides }
}

export function __resetProfileCacheTestOverrides(): void {
  profileCacheTestOverrides = {}
  profileCacheWriteLock = Promise.resolve()
  unpersistedProfileRows.clear()
}

/** Build projection, exact frontier, and provenance from one selected row. */
export function createSelectedProfileContext(input: {
  pubkey: string
  row?: CachedProfile
  profile?: Profile
  observed?: boolean
  readComplete?: boolean
  storageAvailable?: boolean
  persistence?: SelectedProfileContext["persistence"]
}): SelectedProfileContext {
  const { row } = input
  const known = hasKnownProfileFrontier(row)
  const pending = unpersistedProfileRows.get(input.pubkey)
  return {
    profile:
      known && hasValidProfileEventContent(row.rawContent)
        ? projectProfileContent(row.pubkey, row.rawContent)
        : row
          ? projectProfilePaymentAuthority(row)
          : (input.profile ?? { pubkey: input.pubkey }),
    ...(known
      ? {
          frontier: {
            eventId: row.eventId,
            eventCreatedAt: row.eventCreatedAt,
            rawContent: row.rawContent,
            validity: hasValidProfileEventContent(row.rawContent)
              ? ("valid" as const)
              : ("malformed" as const),
          },
        }
      : row?.eventId &&
          Number.isSafeInteger(row.eventCreatedAt) &&
          row.eventCreatedAt! >= 0
        ? {
            unheldFrontier: {
              eventId: row.eventId,
              eventCreatedAt: row.eventCreatedAt!,
            },
          }
        : {}),
    freshness: known
      ? input.observed
        ? "observed"
        : "retained"
      : "unobserved",
    persistence:
      input.persistence ??
      (known
        ? pending && compareCachedProfileFrontiers(pending, row) >= 0
          ? "session"
          : "durable"
        : input.storageAvailable === false
          ? "unavailable"
          : "unknown"),
    readComplete: input.readComplete ?? false,
  }
}

/**
 * Select the exact durable or session-retained kind-0 owner synchronously.
 *
 * Callers that already hold an IndexedDB transaction over `db.profiles` and
 * `db.profileFrontiers` can read the stored profile there with
 * `readStoredProfiles` (so a kept frontier is not lost), then use this helper
 * without opening another async boundary that could separate the durable row
 * from the session frontier.
 */
export function createRetainedSelectedProfileContext(
  pubkey: string,
  durable: CachedProfile | undefined
): SelectedProfileContext {
  return createSelectedProfileContext({
    pubkey,
    row: selectRetainedProfileRow(pubkey, durable),
    storageAvailable: true,
  })
}

/** Read the same selected owner context without adding a network availability gate. */
export async function loadSelectedProfileContext(
  pubkey: string
): Promise<SelectedProfileContext> {
  const snapshot = await loadProfileCacheSnapshot([pubkey])
  if (!snapshot.storageAvailable && !snapshot.rows[0]) {
    throw new Error("Retained profile context is unavailable.")
  }
  return createSelectedProfileContext({
    pubkey,
    row: snapshot.rows[0],
    storageAvailable: snapshot.storageAvailable,
  })
}

export async function loadProfileCacheSnapshot(pubkeys: string[]): Promise<{
  rows: Array<CachedProfile | undefined>
  storageAvailable: boolean
}> {
  let storageAvailable = true
  let rows: Array<CachedProfile | undefined>
  try {
    rows = profileCacheTestOverrides.getCachedProfiles
      ? await profileCacheTestOverrides.getCachedProfiles(pubkeys)
      : await bulkGetCachedProfileRows(pubkeys)
  } catch {
    storageAvailable = false
    rows = []
  }
  const selected = pubkeys.map((pubkey, index) =>
    selectRetainedProfileRow(pubkey, rows[index])
  )
  return { rows: selected, storageAvailable }
}

async function loadRetainedProfileRows(
  pubkeys: string[]
): Promise<Array<CachedProfile | undefined>> {
  return (await loadProfileCacheSnapshot(pubkeys)).rows
}

export async function retainSelectedProfileRows(
  rows: CachedProfile[]
): Promise<CachedProfileRetentionResult & { persistenceFailed?: boolean }> {
  let retention: CachedProfileRetentionResult
  let persistenceFailed = false
  try {
    retention = await persistCachedProfiles(rows)
    for (const row of retention.rows) {
      const pending = unpersistedProfileRows.get(row.pubkey)
      if (
        pending &&
        hasKnownProfileFrontier(row) &&
        compareCachedProfileFrontiers(row, pending) >= 0
      ) {
        unpersistedProfileRows.delete(row.pubkey)
      }
    }
  } catch {
    persistenceFailed = true
    // A failed cache write must not erase signed evidence already received.
    // Reconcile once more in case another reader committed a stronger row.
    const current = await loadRetainedProfileRows(rows.map((row) => row.pubkey))
    retention = reduceCachedProfileRows(rows, current)
    for (const row of retention.rows) {
      if (hasKnownProfileFrontier(row)) {
        unpersistedProfileRows.set(
          row.pubkey,
          retainStrongestCachedProfileRow(
            unpersistedProfileRows.get(row.pubkey),
            row
          )
        )
      }
    }
  }
  // An overlapping failed write can outlive this request's durable write.
  const effective = reduceCachedProfileRows(
    retention.rows,
    retention.rows.map((row) => unpersistedProfileRows.get(row.pubkey))
  )
  return {
    rows: effective.rows,
    displacedPubkeys: new Set([
      ...retention.displacedPubkeys,
      ...effective.displacedPubkeys,
    ]),
    persistenceFailed,
  }
}

async function persistCachedProfiles(
  rows: CachedProfile[]
): Promise<CachedProfileRetentionResult> {
  if (rows.length === 0) {
    return { rows: [], displacedPubkeys: new Set() }
  }

  if (
    profileCacheTestOverrides.getCachedProfiles ||
    profileCacheTestOverrides.putCachedProfiles
  ) {
    const previous = profileCacheWriteLock
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    profileCacheWriteLock = previous.catch(() => undefined).then(() => gate)

    await previous.catch(() => undefined)
    try {
      const pubkeys = Array.from(new Set(rows.map((row) => row.pubkey)))
      const currentRows = profileCacheTestOverrides.getCachedProfiles
        ? await profileCacheTestOverrides.getCachedProfiles(pubkeys)
        : pubkeys.map(() => undefined)
      const retention = reduceCachedProfileRows(rows, currentRows)
      if (
        retention.updates.length > 0 &&
        profileCacheTestOverrides.putCachedProfiles
      ) {
        await profileCacheTestOverrides.putCachedProfiles(retention.updates)
      }
      return {
        rows: retention.rows,
        displacedPubkeys: retention.displacedPubkeys,
      }
    } finally {
      release()
    }
  }

  return await retainStrongestCachedProfiles(rows)
}
