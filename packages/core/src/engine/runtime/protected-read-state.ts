export type ProtectedReadPresentationState =
  "pending" | "complete" | "cached" | "partial" | "unavailable"

interface ProtectedReadPresentationInput {
  visibleCount: number
  pending?: boolean
  /**
   * The first read of this session is still running
   * (`isCommerceInboxFirstReadRunning`): what it has not read yet is not
   * missing, so this reads as pending, not as cached or partial. A read that
   * failed is not running.
   */
  firstReadRunning?: boolean
  error?: unknown
  meta?: {
    source?: "commerce" | "public" | "local_cache"
    stale?: boolean
    degraded?: boolean
    inbox?: {
      coverage?: "complete" | "partial" | "unavailable"
    }
  }
}

export interface ProtectedReadRefreshSourceState {
  refreshing: boolean
  stale: boolean
}

/** Prepare the exact sources owned by a protected-read refresh control. */
export function prepareProtectedReadRefreshState(input: {
  protectedReadState: ProtectedReadPresentationState
  protectedReadRefreshing: boolean
  protectedReadPaused?: boolean
  additionalSources?: readonly ProtectedReadRefreshSourceState[]
}): ProtectedReadRefreshSourceState {
  return {
    refreshing:
      input.protectedReadRefreshing ||
      (input.additionalSources?.some((source) => source.refreshing) ?? false),
    stale:
      input.protectedReadState !== "complete" ||
      !!input.protectedReadPaused ||
      (input.additionalSources?.some((source) => source.stale) ?? false),
  }
}

/**
 * Keep the rows from a completed live read paired with that read's metadata.
 * Protected live APIs already merge their cache before returning, so the
 * route-local cache is only a fallback while the live result is still absent.
 */
export function selectProtectedReadRows<T>(
  liveRows: T[] | undefined,
  cachedRows: T[] | undefined
): T[] {
  return liveRows ?? cachedRows ?? []
}

/**
 * Convert distributed inbox coverage into the four states UI surfaces need.
 * In particular, a non-throwing all-relay auth outage is unavailable, never an
 * authoritative empty or merely partial result.
 */
export function deriveProtectedReadPresentationState(
  input: ProtectedReadPresentationInput
): ProtectedReadPresentationState {
  if (input.firstReadRunning && !input.error) return "pending"
  const coverage = input.meta?.inbox?.coverage
  if (input.pending && !input.meta && !input.error) {
    return input.visibleCount > 0 ? "cached" : "pending"
  }
  if (input.visibleCount > 0) {
    if (
      input.error ||
      coverage === "unavailable" ||
      input.meta?.source === "local_cache" ||
      input.meta?.stale
    ) {
      return "cached"
    }
    if (coverage === "partial" || input.meta?.degraded) return "partial"
    return "complete"
  }

  if (input.error || coverage === "unavailable") return "unavailable"
  if (
    coverage === "partial" ||
    input.meta?.stale ||
    input.meta?.degraded ||
    input.meta?.source === "local_cache"
  ) {
    return "partial"
  }
  return "complete"
}

/** The commerce inbox has not finished its first read of this session. */
export function isCommerceInboxFirstReadRunning(
  snapshot: { diagnostics: { observedAt: number | null } } | null | undefined
): boolean {
  return !!snapshot && snapshot.diagnostics.observedAt === null
}

/**
 * While the inbox opens messages it just received (right after checkout, the
 * copies of what this tab just sent), the state from before the opening
 * stands: a message being opened is not a missing update. With none settled
 * yet it is pending. Once the opening ends, its outcome shows, failures too.
 */
export function holdProtectedReadStateWhileOpening(input: {
  opening: boolean
  settled: ProtectedReadPresentationState | null
  current: ProtectedReadPresentationState
}): ProtectedReadPresentationState {
  return input.opening ? (input.settled ?? "pending") : input.current
}
