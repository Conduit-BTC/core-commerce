import type { EVENT_KINDS } from "../kernel"
// Shipping types: addresses and options, shipping option frontiers, shipping
// settings evidence and the shipping publication outbox. Types only; db/
// stores the record shapes declared here.

import type { SignedPublicNostrEvent } from "../kernel"

/**
 * Strongest validated kind-30406 revision(s) observed for one coordinate.
 * Equal-timestamp conflicts remain together so relay omission cannot turn an
 * ambiguous frontier into an older or arbitrarily selected payable option.
 */
export interface CachedShippingOptionFrontier {
  coordinate: string
  pubkey: string
  dTag: string
  strongestCreatedAt: number
  signedEvents: SignedPublicNostrEvent[]
  cachedAt: number
}

/** Account-scoped signed settings evidence; relay omission cannot erase it. */
export interface StoredMerchantShippingSettingsEvidence {
  pubkey: string
  signedEvent: SignedPublicNostrEvent
}

/** Exact signed shipping prerequisite; delivery and ACK handling remain separate. */
export interface LocalProductShippingJob {
  id: string
  merchantPubkey: string
  signedEvent: SignedPublicNostrEvent
  relayUrls: string[]
  acknowledgedRelayUrls: string[]
  createdAt: number
}

export interface ShippingAddress {
  name: string
  street: string
  city: string
  state?: string
  postalCode: string
  country: string
}

export interface ShippingOption {
  id: string
  name: string
  price: number
  currency: string
  estimatedDays?: string
  regions: string[]
}

/** An unsigned shipping option event (kind 30406) ready for signing. */
export interface ShippingOptionEventDraft {
  kind: typeof EVENT_KINDS.SHIPPING_OPTION
  content: string
  tags: string[][]
}
