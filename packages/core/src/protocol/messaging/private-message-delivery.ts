// Private message delivery rules: the prepared recipient delivery shape, self-copy status, relay-readiness errors and the counterparty rule.

import type {
  OrderDeliveryRoute,
  OrderRelayCompatibilityPlan,
  OrderRelayRoutingAuthority,
} from "../orders/model"
import { type SignedPublicNostrEvent } from "../kernel"

export interface PreparedPrivateMessageRecipientDelivery {
  rumorId: string
  wrappedToRecipient: SignedPublicNostrEvent
  deliveryRoute: OrderDeliveryRoute
  routingAuthority?: OrderRelayRoutingAuthority
  compatibilityPlan?: OrderRelayCompatibilityPlan
  relayPlan: Array<{
    relayUrl: string
    source: "declared" | "recipient_nip65" | "compatibility_registry"
  }>
}

export type PrivateMessageSelfDeliveryStatus =
  "zero_success" | "partial_success" | "full_success"

export type PrivateMessageRelayReadinessReason =
  | "sender_not_ready"
  | "recipient_not_ready"
  | "recipient_relays_excluded"
  | "recipient_lookup_failed"
  | "recipient_declaration_signed_empty"
  | "recipient_declaration_malformed"

const READINESS_MESSAGES: Record<PrivateMessageRelayReadinessReason, string> = {
  sender_not_ready:
    "Your current NIP-17 inbox declaration is not ready for direct messages.",
  recipient_not_ready:
    "No usable recipient NIP-17 inbox declaration was found on the relays checked.",
  recipient_relays_excluded:
    "Recipient inbox relays are excluded by your Network settings.",
  recipient_lookup_failed: "Recipient inbox relay discovery failed.",
  recipient_declaration_signed_empty:
    "Recipient's signed inbox declaration lists no relays.",
  recipient_declaration_malformed:
    "Recipient inbox relay declaration is unusable.",
}

export class PrivateMessageRelayReadinessError extends Error {
  readonly reason: PrivateMessageRelayReadinessReason

  constructor(reason: PrivateMessageRelayReadinessReason) {
    super(READINESS_MESSAGES[reason])
    this.name = "PrivateMessageRelayReadinessError"
    this.reason = reason
  }
}

/**
 * The exact message (the same rumor, so the same delivery row) is already
 * staged on this device: another tab, or an earlier attempt, saved it and
 * holds or held its delivery. Retrying the saved delivery sends it; staging
 * it again would not.
 */
export class PrivateDeliveryAlreadyStagedError extends Error {
  constructor() {
    super("Private message is already staged; retry the saved delivery")
    this.name = "PrivateDeliveryAlreadyStagedError"
  }
}

export function privateMessageCounterparty(
  principal: string,
  recipients: readonly string[]
): string {
  const peers = [
    ...new Set(recipients.map((p) => p.trim().toLowerCase())),
  ].filter((p) => p !== principal.trim().toLowerCase())
  if (peers.length !== 1 || !/^[0-9a-f]{64}$/.test(peers[0]!))
    throw new Error(
      "Invalid conversation participants: one explicit counterparty required"
    )
  return peers[0]!
}
