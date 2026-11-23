// Inbox declaration resolution: lookup states, read and delivery route types, relay limits, the kind-10050 parser and the declaration event rules.

import {
  interpretAccountNetworkPreference,
  compareAccountNetworkRevisions,
} from "../network/account-network-evidence"
import type {
  InboxDeclarationEvidenceRecord,
  NetworkPreferenceRelayOutcome,
} from "../network/model"
import { EVENT_KINDS } from "../kernel"
import { isVerifiedNostrEvent, type VerifiedNostrEvent } from "../kernel"

/** Typed result of a kind-10050 declaration lookup. */
export type InboxDeclarationState =
  | "declared"
  | "signed_empty"
  | "not_observed"
  | "lookup_partial"
  | "lookup_unavailable"
  | "malformed"

/** How much of a fanout read actually completed. */
export type InboxReadCoverage = "complete" | "partial" | "unavailable"

/** Where a private-message read relay came from. */
export type InboxReadSource =
  "declared" | "cutover_recovery" | "compatibility" | "mixed" | "cache"

/** Delivery lane for an outgoing private message. */
export type PrivateMessageDeliveryRoute =
  "declared_inbox" | "compatibility_order" | "blocked"

export type CompatibilityOrderRelaySource =
  "recipient_nip65" | "compatibility_registry"

export interface CompatibilityOrderRelayPlan {
  relayUrls: string[]
  relaySources: Record<string, CompatibilityOrderRelaySource>
  truncated: boolean
}

export const MAX_COMPATIBILITY_ORDER_RELAYS = 3
export const MAX_DECLARED_INBOX_WRITE_RELAYS = 3
export const MAX_SHARED_INBOX_DISCOVERY_RELAYS = 5
export const MAX_INBOX_DISCOVERY_RELAYS = 8
// Preserve the former limit-one read's raw-event budget without a query limit
// that makes every positive replaceable declaration look potentially capped.
export const MAX_INBOX_DECLARATION_READ_EVENTS = 256

export interface PrivateMessageRelays {
  pubkey: string
  relayUrls: string[]
}

/**
 * Parse a kind-10050 private-message relay list into recipient inbox relays.
 * An absent or unusable declaration means the recipient is not NIP-17 ready;
 * general relay lists and configured relays are not delivery fallbacks.
 */
export function parsePrivateMessageRelays(event: {
  kind?: number
  pubkey?: string
  tags?: string[][]
}): PrivateMessageRelays | null {
  if (event.kind !== EVENT_KINDS.PRIVATE_MESSAGE_RELAYS) return null
  const seen = new Set<string>()
  const relayUrls: string[] = []
  for (const tag of event.tags ?? []) {
    if (tag[0] !== "relay" || typeof tag[1] !== "string") continue
    const url = tag[1].trim()
    if (!url || seen.has(url)) continue
    seen.add(url)
    relayUrls.push(url)
  }
  return { pubkey: event.pubkey ?? "", relayUrls }
}

export interface InboxDeclarationResolution {
  evidence?: import("../network/account-network-evidence").AccountNetworkPreferenceFacts
  pubkey: string
  state: InboxDeclarationState
  /** Context-eligible declared inbox relays; empty unless state is "declared". */
  relayUrls: string[]
  /** Last usable declaration retained only for permissive inbox reads. */
  retainedReadRelayUrls?: string[]
  /** Previous inboxes retained read-only during a confirmed cutover grace. */
  cutoverRecoveryRelayUrls?: string[]
  recovery?: import("../network/account-network-evidence").AccountNetworkInboxRecovery[]
  /** True when served from cache past its freshness window. */
  stale: boolean
  fetchedAt: number
  /** Signed event identity when a declaration was resolved or primed. */
  eventId?: string
  /** Signed event replaceable frontier, when evidence exists. */
  eventCreatedAt?: number
  /** Relays that have yielded the exact current signed event over time. */
  sourceRelayUrls?: string[]
  /** Shared discovery relays that returned the exact current event. */
  sharedSourceRelayUrls?: string[]
  /** Usable relay tags in the staged declaration; never write-authorizing. */
  pendingRelayUrls?: string[]
  /** Immutable targets for retrying the exact staged event. */
  pendingPublishRelayUrls?: string[]
  /** Per-target truth for the exact staged event; absent on legacy rows. */
  pendingRelayOutcomes?: NetworkPreferenceRelayOutcome[]
  /** Exact shared-set confirmation retained for restart-safe recovery cleanup. */
  cutoverRecoveryReadbackObservedAt?: number
  cutoverRecoveryExpiresAt?: number
  /** Current exact event needs a fresh signer-free shared-set attempt. */
  cutoverRecoveryNeedsRedistribution?: boolean
  /** Diagnostics for this invocation's network observation. */
  observation?: InboxDeclarationObservation
}

export interface InboxDeclarationObservation {
  sources?: import("../network/account-network-evidence").AccountNetworkReadEvidence["sources"]
  coverage: InboxReadCoverage
  attemptedRelayUrls: string[]
  successfulRelayUrls: string[]
  failedRelayUrls: string[]
  /** Exact event observed during this invocation, before frontier merging. */
  eventId?: string
  /** Relays that returned the exact event during this invocation. */
  eventSourceRelayUrls: string[]
}

/** Positive declarations stay fresh for this long before a re-fetch. */
export const INBOX_DECLARATION_FRESHNESS_MS = 5 * 60_000

export function hasCurrentCompleteLookup(
  record: InboxDeclarationEvidenceRecord
): boolean {
  const facts = interpretAccountNetworkPreference({
    current: {
      eventId: record.current.signedEvent.id,
      state: record.current.state,
      completeObservedAt: record.current.completeObservedAt,
    },
    lookup: record.latestLookup,
  })
  return facts.currentObserved && facts.coverage === "complete"
}

export function currentEvidenceWasObservedAt(
  resolution: InboxDeclarationResolution
): number {
  return resolution.fetchedAt
}

export function cacheKey(pubkey: string): string {
  return pubkey.trim().toLowerCase()
}

export function allowsLocalRelayUrls(
  pubkey: string,
  allowLocalRelayUrlsForPubkey: string | null | undefined
): boolean {
  const allowedOwner = cacheKey(allowLocalRelayUrlsForPubkey ?? "")
  return !!allowedOwner && allowedOwner === cacheKey(pubkey)
}

export function declarationEventsNewestFirst(
  events: readonly VerifiedNostrEvent[],
  pubkey: string
): VerifiedNostrEvent[] {
  return events
    .filter(
      (event) =>
        event.kind === EVENT_KINDS.PRIVATE_MESSAGE_RELAYS &&
        event.pubkey?.trim().toLowerCase() === pubkey
    )
    .sort((left, right) => -compareAccountNetworkRevisions(left, right))
}

export function toSignedDeclarationEvent(
  event: VerifiedNostrEvent,
  pubkey: string
): VerifiedNostrEvent | null {
  try {
    const signed = event
    const canonical =
      signed.pubkey === pubkey &&
      signed.pubkey === signed.pubkey.toLowerCase() &&
      signed.id === signed.id.toLowerCase() &&
      signed.sig === signed.sig.toLowerCase() &&
      /^[0-9a-f]{64}$/.test(signed.pubkey) &&
      /^[0-9a-f]{64}$/.test(signed.id) &&
      /^[0-9a-f]{128}$/.test(signed.sig)
    return canonical && isVerifiedNostrEvent(signed) ? signed : null
  } catch {
    return null
  }
}
