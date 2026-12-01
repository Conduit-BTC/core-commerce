// Cached product deletion tombstones: the selection of candidate rows that replace or extend the retained ones, shared with shipping tombstones.

import type { CachedProductTombstone } from "./model"

/** Trimmed, non-empty and unique, in first-seen order. */
export function uniqueTrimmedStrings(
  values: readonly (string | undefined | null)[]
): string[] {
  return Array.from(
    new Set(values.map((value) => value?.trim()).filter(Boolean) as string[])
  )
}

export function selectCachedProductTombstoneUpdates(
  rows: readonly CachedProductTombstone[],
  existingRows: readonly CachedProductTombstone[]
): CachedProductTombstone[] {
  return selectTombstoneUpdates(rows, existingRows, uniqueTrimmedStrings)
}

/**
 * The candidate rows that replace or extend the retained ones: the later
 * deletion wins (the lower event id on a tie) and source relays are merged
 * with the table's own rule.
 */
export function selectTombstoneUpdates(
  rows: readonly CachedProductTombstone[],
  existingRows: readonly CachedProductTombstone[],
  mergeSourceRelayUrls: (urls: readonly string[]) => string[]
): CachedProductTombstone[] {
  const selected = new Map(existingRows.map((row) => [row.id, row] as const))
  const changed = new Map<string, CachedProductTombstone>()

  for (const row of rows) {
    const existing = selected.get(row.id)
    if (!existing) {
      selected.set(row.id, row)
      changed.set(row.id, row)
      continue
    }

    const candidateWins =
      row.deletedAt > existing.deletedAt ||
      (row.deletedAt === existing.deletedAt &&
        row.deletionEventId <= existing.deletionEventId)
    const winner = candidateWins ? row : existing
    const sourceRelayUrls = mergeSourceRelayUrls([
      ...(existing.sourceRelayUrls ?? []),
      ...(row.sourceRelayUrls ?? []),
    ])
    const merged: CachedProductTombstone = {
      ...winner,
      sourceRelayUrls,
      observedLocally:
        existing.observedLocally === true || row.observedLocally === true,
      cachedAt: Math.max(existing.cachedAt, row.cachedAt),
    }
    if (
      candidateWins ||
      sourceRelayUrls.length !== (existing.sourceRelayUrls?.length ?? 0) ||
      merged.observedLocally !== existing.observedLocally
    ) {
      selected.set(row.id, merged)
      changed.set(row.id, merged)
    }
  }

  return Array.from(changed.values())
}
