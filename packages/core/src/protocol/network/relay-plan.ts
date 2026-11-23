// Relay plan shapes: read and write intents, plan inputs and results, fanout defaults and public readback authority.
import type { RelayList } from "./cached-relay-list"
import type { RelaySettingsState } from "./relay-settings-model"
import type { AccountNetworkRoutingPolicy } from "./account-network-routing-policy"
import { EVENT_KINDS } from "../kernel"
import {
  mergeRelayTargets,
  type RelayGrant,
  type RelayTarget,
} from "./relay-authority"

export type RelayReadIntent =
  /** Marketplace listings — commerce + public fallback. */
  | "commerce_products"
  /** Author-scoped products: prefer author's write relays + commerce. */
  | "author_products"
  /** Profile metadata for one or more pubkeys (kind 0). */
  | "profiles"
  /** NIP-65 relay lists themselves. */
  | "relay_lists"
  /** Encrypted DMs for a recipient (NIP-17 inbox). */
  | "dm_inbox"
  /** Deprecated NIP-04 history, read-only. */
  | "legacy_dm"
  /** Aggregate social signals (reactions, zaps, comments) for a product. */
  | "product_card_social_summary"
  /** Top-N comments preview for a product card. */
  | "product_comments_preview"
  /** Full review/comment thread for a product detail surface. */
  | "product_reviews"
  /** A profile's recent social feed (kind 1 / kind 6 / kind 30023, etc.). */
  | "profile_social_feed"
  /** NIP-02 contact lists, routed to each author's write relays. */
  | "contact_lists"
  /** Bounded public evidence for the selected incoming-order shopper. */
  | "shopper_trust"
  /** Generic kind-fanout that has no author hint. */
  | "general"

export type RelayWriteIntent =
  /** General author-only event (e.g. profile or contact list). */
  | "author_event"
  /** Commerce author event routed through commerce-qualified App roles. */
  | "commerce_author_event"
  /** Recipient-aware event (e.g. NIP-17 gift wrap to one or more pubkeys). */
  | "recipient_event"

export interface RelayReadPlanInput {
  intent: RelayReadIntent
  /** Authors whose write relays should be added to the read set. */
  authors?: readonly string[]
  /** Recipients (e.g. inbox owners) whose read relays should be added. */
  recipients?: readonly string[]
  /** Cached relay lists keyed by pubkey. Missing keys fall back to defaults. */
  relayLists?: ReadonlyMap<string, RelayList>
  /** Authenticated pubkey whose own NIP-65 local relays may be used. */
  authenticatedPubkey?: string | null
  /**
   * Exact relay subset backed by that authenticated owner's durable Network
   * selection. Remote NIP-65 lists and relay hints must never populate this.
   */
  ownerSelectedRelayUrls?: readonly string[]
  /** Concurrent read attempts; does not truncate selected coverage. */
  maxRelays?: number
  /** Skip per-relay health filtering (test seam / last-resort retries). */
  skipHealthFilter?: boolean
  /** Override read settings (test seam). */
  settings?: RelaySettingsState
  /** Preserve an exact signed kind-10002 empty Read set (bound snapshots). */
  signedRelayListAuthoritative?: boolean
  /** Device-local switches for app-owned and personal NIP-65 relay layers. */
  routingPolicy?: Pick<
    AccountNetworkRoutingPolicy,
    "appRelaysEnabled" | "personalRelaysEnabled"
  >
  /** Now in ms (test seam). */
  now?: number
}

export interface RelayReadPlan {
  intent: RelayReadIntent
  /** Ordered candidates with every independent authority retained. */
  relayTargets: RelayTarget[]
  /** Complete ordered relay selection, independent of concurrency. */
  relayUrls: string[]
  /**
   * Full ordered, health-eligible selection. Final I/O rechecks live authority
   * for each candidate as a concurrency slot becomes available.
   */
  candidateRelayUrls: string[]
  /** Concurrent relay attempts. Omitted uses the reader's bounded default. */
  maxRelayAttempts?: number
  /** Relays that were parked by health and excluded. */
  parkedRelayUrls: string[]
  /** Relays that came from per-author NIP-65 hints. */
  hintRelayUrls: string[]
  /** Exact executable subset authorized by the authenticated owner. */
  ownerSelectedRelayUrls?: string[]
  /** Planned targets contributed by Conduit's transparent app layer. */
  appRelayUrls?: string[]
  /** Planned targets contributed by the authenticated owner's NIP-65 layer. */
  personalRelayUrls?: string[]
  /** Remote signed NIP-65 hints that remain authoritative across local switches. */
  independentRelayUrls: string[]
}

export interface RelayWritePlanInput {
  intent: RelayWriteIntent
  /** Author of the event being published. */
  authorPubkey?: string
  /** Recipients for `recipient_event` intent. */
  recipientPubkeys?: readonly string[]
  /** Cached relay lists keyed by pubkey. */
  relayLists?: ReadonlyMap<string, RelayList>
  /** Authenticated pubkey whose own NIP-65 local relays may be used. */
  authenticatedPubkey?: string | null
  /** Exact relay subset backed by that authenticated owner's Network choice. */
  ownerSelectedRelayUrls?: readonly string[]
  /** Primary write concurrency, independent of selected target count. */
  maxPrimaryRelays?: number
  /** Best-effort broadcast concurrency, independent of target count. */
  maxBroadcastRelays?: number
  /** Skip health filtering. */
  skipHealthFilter?: boolean
  /** Override write settings (test seam). */
  settings?: RelaySettingsState
  /** A reconciled signed owner projection supersedes the arbitrary-author cache. */
  signedRelayListAuthoritative?: boolean
  /** Device-local switches for app-owned and personal NIP-65 relay layers. */
  routingPolicy?: Pick<
    AccountNetworkRoutingPolicy,
    "appRelaysEnabled" | "personalRelaysEnabled"
  >
  /** Now in ms (test seam). */
  now?: number
}

export interface RelayWritePlan {
  /** Exact primary candidates and their independent write authorities. */
  primaryRelayTargets: RelayTarget[]
  /** Exact best-effort candidates and their independent write authorities. */
  broadcastRelayTargets: RelayTarget[]
  /** Fixed fallback candidates resolved before any publish I/O. */
  fallbackRelayUrls?: string[]
  intent: RelayWriteIntent
  /**
   * True when the authenticated author's usable signed NIP-65 projection
   * governs this plan. Code-owned author fallbacks must not broaden it.
   */
  signedRelayListAuthoritative?: boolean
  /**
   * Relays where the event MUST be accepted for the write to be considered
   * successful. For `recipient_event`, these are the union of recipients'
   * read relays. For author intents, these are the user's write relays plus
   * only the App write roles qualified for that intent.
   */
  primaryRelayUrls: string[]
  /** Full ordered candidates retained until final live-policy admission. */
  primaryCandidateRelayUrls?: string[]
  /** Primary concurrency; omission uses the writer's bounded default. */
  maxPrimaryRelayAttempts?: number
  /**
   * Best-effort broadcast targets. Failures here do not fail the publish.
   * Used to seed an event into the user's write relays even when the
   * primary set is recipient-driven.
   */
  broadcastRelayUrls: string[]
  /** Full ordered broadcast candidates retained until final admission. */
  broadcastCandidateRelayUrls?: string[]
  /** Broadcast concurrency; omission uses the writer's bounded default. */
  maxBroadcastRelayAttempts?: number
  /** Relays that were parked by health and excluded. */
  parkedRelayUrls: string[]
  /** Planned targets contributed by Conduit's transparent app layer. */
  appRelayUrls?: string[]
  /** Planned targets contributed by the authenticated owner's NIP-65 layer. */
  personalRelayUrls?: string[]
  /** Remote signed NIP-65 hints that remain authoritative across local switches. */
  independentRelayUrls: string[]
}

/**
 * Prepare read authority for verifying a public event after a write ACK.
 * Recipient and owner NIP-17 grants are deliberately omitted: private inbox
 * delivery authority does not authorize reading an author's public event.
 */
export function planPublicEventReadbackTargets(
  targets: readonly RelayTarget[]
): RelayTarget[] {
  const readback: RelayTarget[] = []
  for (const target of targets) {
    const grants: RelayGrant[] = []
    for (const grant of target.grants) {
      if (
        grant.kind === "owner_nip17" ||
        grant.kind === "recipient_nip17" ||
        grant.kind === "recovery" ||
        grant.kind === "retained_inbox" ||
        grant.kind === "compatibility"
      ) {
        continue
      }
      if (grant.operation === "read") {
        grants.push({ ...grant })
        continue
      }
      switch (grant.kind) {
        case "owner_nip65":
          if (grant.selection === "write") {
            grants.push({
              kind: "owner_nip65",
              operation: "read",
              ownerPubkey: grant.ownerPubkey,
              selection: "write",
            })
          }
          break
        case "remote_nip65":
          grants.push({
            kind: "remote_nip65",
            operation: "read",
            pubkey: grant.pubkey,
          })
          break
        case "app":
          if (
            grant.bucket === "general_write" ||
            grant.bucket === "commerce_write"
          ) {
            grants.push({
              kind: "app",
              operation: "read",
              bucket: "author_readback",
            })
          } else {
            // A successful public write ACK is direct evidence that this
            // secure relay can be queried for exact readback.
            grants.push({ kind: "public_hint", operation: "read" })
          }
          break
        case "discovery":
          grants.push({
            kind: "discovery",
            operation: "read",
            registry: grant.registry,
          })
          break
        case "source_delivery":
          grants.push({ kind: "public_hint", operation: "read" })
          break
        case "owner_selection":
          if (grant.eventKind === EVENT_KINDS.RELAY_LIST) {
            grants.push({
              kind: "owner_nip65",
              operation: "read",
              ownerPubkey: grant.ownerPubkey,
              selection: "write",
            })
          }
          break
      }
    }
    if (grants.length > 0) readback.push({ url: target.url, grants })
  }
  return mergeRelayTargets(readback)
}

export const DEFAULT_READ_FANOUT = 6
export const DEFAULT_PRIMARY_FANOUT = 4
export const DEFAULT_BROADCAST_FANOUT = 4
