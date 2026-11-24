// Private message route shapes: the inbox read plan, the delivery route selection and the read-coverage rule.

import { type RelayTarget } from "../network/relay-authority"
import { interpretAccountNetworkRead } from "../network/account-network-evidence"
import {
  type InboxReadCoverage,
  type InboxReadSource,
  type PrivateMessageDeliveryRoute,
  type CompatibilityOrderRelaySource,
  type InboxDeclarationResolution,
} from "./inbox-declaration-resolution"

export interface InboxReadPlan {
  relayTargets: RelayTarget[]
  relayUrls: string[]
  /**
   * Derived owner-selected subset for diagnostics. Executable authority is
   * carried by relayTargets and revalidated at final I/O.
   */
  ownerSelectedRelayUrls: string[]
  /** Per-relay provenance for diagnostics (content-free). */
  relaySources: Record<string, Exclude<InboxReadSource, "mixed">>
  /** Aggregate provenance of the plan. */
  source: InboxReadSource
}

export interface PlanInboxReadRelaysInput {
  declaration: InboxDeclarationResolution
  /** Exact authenticated inbox owner whose private/local relays may be read. */
  authenticatedPubkey?: string | null
  /** Bounded compatibility reads; defaults to config.commerceDmFallbackRelayUrls. */
  compatibilityRelayUrls?: readonly string[]
  /**
   * Compatibility write targets the app must also poll. Defaults to the
   * operator-approved order registry and may only select from the read set.
   */
  requiredCompatibilityRelayUrls?: readonly string[]
  /**
   * Total fanout target for optional compatibility reads. Current,
   * retained, recovery, and required compatibility targets are
   * never truncated to satisfy this target.
   */
  maxRelays?: number
}

/** Derive read coverage from fanout diagnostics. */
export function deriveInboxReadCoverage(diagnostics: {
  successfulRelayUrls: readonly string[]
  failedRelayUrls: readonly string[]
  cappedRelayUrls?: readonly string[]
}): InboxReadCoverage {
  return interpretAccountNetworkRead(
    [
      ...diagnostics.successfulRelayUrls,
      ...diagnostics.failedRelayUrls,
      ...(diagnostics.cappedRelayUrls ?? []),
    ],
    {
      events: [],
      successfulRelayUrls: [...diagnostics.successfulRelayUrls],
      failedRelayUrls: [...diagnostics.failedRelayUrls],
      cappedRelayUrls: [...(diagnostics.cappedRelayUrls ?? [])],
    }
  ).coverage
}

export interface DeliveryRouteSelection {
  relayTargets: RelayTarget[]
  route: PrivateMessageDeliveryRoute
  /** Exclusive write targets for the selected route; empty when blocked. */
  relayUrls: string[]
  /** Derived diagnostic subset; relayTargets carries executable authority. */
  ownerSelectedRelayUrls: string[]
  /** Content-free per-target routing evidence. */
  relaySources: Record<string, "declared" | CompatibilityOrderRelaySource>
  truncated: boolean
  /** Content-free reason for a blocked route. */
  blockedReason?:
    | "recipient_not_ready"
    | "recipient_lookup_failed"
    | "declaration_signed_empty"
    | "declaration_malformed"
}

export interface SelectDeliveryRouteInput {
  rumorKind: number
  declaration: InboxDeclarationResolution
  /**
   * True only for a validated kind-16 order lifecycle: locally created
   * checkout/order or a validated inbound order with matching order identity
   * and counterparty. General kind-14 DMs must pass false.
   */
  validatedOrder: boolean
  /** Deployment-profile-controlled compatibility flag; defaults to config. */
  compatibilityEnabled?: boolean
  /** Operator-approved compatibility registry; defaults to config. */
  compatibilityRelayUrls?: readonly string[]
  /** Signed recipient NIP-65 read relays may rank, but never widen, the pool. */
  recipientReadRelayUrls?: readonly string[]
  maxCompatibilityRelays?: number
  /** Authenticated account allowed to authorize its own self-copy targets. */
  authenticatedOwnerPubkey?: string | null
  /** Exact targets explicitly selected by that authenticated owner. */
  ownerSelectedRelayUrls?: readonly string[]
}
