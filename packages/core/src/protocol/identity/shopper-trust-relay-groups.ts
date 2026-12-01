// Fair relay selection for shopper trust: take relays from each group in turn
// so one long relay list cannot crowd the others out of a capped plan.

export function interleaveRelayGroups(
  groups: readonly (readonly string[])[],
  limit: number
): string[] {
  const selected: string[] = []
  const seen = new Set<string>()
  const maxLength = Math.max(0, ...groups.map((group) => group.length))

  for (let index = 0; index < maxLength; index += 1) {
    for (const group of groups) {
      const relayUrl = group[index]
      if (!relayUrl || seen.has(relayUrl)) continue
      seen.add(relayUrl)
      selected.push(relayUrl)
      if (selected.length >= limit) return selected
    }
  }

  return selected
}
