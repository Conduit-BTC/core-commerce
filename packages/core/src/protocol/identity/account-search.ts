import type { ProfileSearchMatch } from "./profile-search-ranking"

export const ACCOUNT_SUGGESTION_LIMIT = 5

/** Caps a suggestion list after any surface-specific filtering. */
export function limitAccountMatches(
  matches: readonly ProfileSearchMatch[],
  limit: number = ACCOUNT_SUGGESTION_LIMIT
): ProfileSearchMatch[] {
  return matches.slice(0, limit)
}
