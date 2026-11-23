// The commerce read relay plan shape and the broad author hint limit.
import type { RelayTarget } from "./relay-authority"
import type { RelayList } from "./cached-relay-list"

export const BROAD_AUTHOR_HINT_LIMIT = 16

/**
 * Resolve a planner-driven relay URL list for a commerce read intent.
 * Pulls cached NIP-65 relay lists for any author/recipient hints so
 * fanout includes the author's write/read relays alongside user settings.
 * Public commerce discovery keeps its bounded app fallback; authoritative
 * signed account state leaves generic reads empty when no relay is enabled.
 */
export type CommerceReadRelayPlan = {
  relayUrls: string[]
  relayTargets: RelayTarget[]
  /** Ordered candidates retained until the final live-policy admission gate. */
  candidateRelayUrls: string[]
  /** Maximum candidates that may reach relay I/O after policy filtering. */
  maxRelayAttempts?: number
  parkedRelayUrls: string[]
  /** Complete NIP-65 hint set before the executable fanout cap. */
  hintRelayUrls: string[]
  /** Exact planned subset backed by this authenticated owner's settings. */
  ownerSelectedRelayUrls: string[]
  /** Exact executable subset contributed by Conduit's app-owned layer. */
  appRelayUrls: string[]
  /** Exact executable subset contributed by the owner's NIP-65 layer. */
  personalRelayUrls: string[]
  /** Exact candidates with signed remote or retained source authority. */
  independentRelayUrls: string[]
  /** Resolved once so per-family plans do not repeat the NIP-65 lookup. */
  relayLists: ReadonlyMap<string, RelayList>
}
