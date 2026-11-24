// Private message rules: order companion markers, unwrap outcomes, seal metadata, direct-message parsing and NIP-44 capability types.

import { type DecodedCommerceMessage } from "./commerce-message-codec"
import { EVENT_KINDS } from "../kernel"
import type { ConduitAppId } from "../kernel"
import type { PrivateMessageEvent } from "./model"
import {
  buildMerchantOrderReviewUrl,
  type ConduitAppOrigins,
} from "../kernel/app-links"

export type PrivateMessageCategory = "order" | "direct"

export interface ValidatedOrderRouteScope {
  readonly rumorId: string
  readonly orderId: string
  readonly senderPubkey: string
  readonly recipientPubkey: string
}

export interface ValidatedGuestOrderCompanionScope {
  readonly rumorId: string
  readonly orderRumorId: string
  readonly orderId: string
  readonly subject: string
  readonly senderPubkey: string
  readonly recipientPubkey: string
}

export const ORDER_COMPANION_NOTIFICATION_SUBJECT = "conduit-order-notification"
export const ORDER_COMPANION_NOTIFICATION_MARKER = "order-companion"
export const ORDER_COMPANION_NOTIFICATION_VERSION = "1"

export function buildOrderCompanionNotificationMarkerTag(
  authoritativeOrderId: string
): string[] {
  const orderRumorId = authoritativeOrderId.trim()
  if (!orderRumorId) {
    throw new Error(
      "Order companion marker requires an authoritative event id."
    )
  }
  return [
    "conduit",
    ORDER_COMPANION_NOTIFICATION_MARKER,
    ORDER_COMPANION_NOTIFICATION_VERSION,
    orderRumorId,
  ]
}

export interface OrderCompanionNotificationIdentity {
  orderId: string
  orderRumorId: string
  senderPubkey: string
  recipientPubkey: string
}

/** Coarse, content-free decrypt-failure reason. */
export type DecryptFailureReason =
  "nip44_failed" | "nip04_failed" | "timeout" | "malformed"

/** Content-free record of a gift wrap that could not be turned into a message. */
export interface DecryptFailure {
  wrapId: string
  reason: DecryptFailureReason
}

export type UnwrapOutcome =
  | {
      status: "ok"
      wrapId: string
      rumor: PrivateMessageEvent
      category: PrivateMessageCategory
    }
  | {
      status: "external"
      wrapId: string
      rumor: PrivateMessageEvent
      category: "order"
      record: DecodedCommerceMessage
    }
  | { status: "ignored"; wrapId: string; kind: number | undefined }
  | { status: "decrypt_failed"; wrapId: string; reason: DecryptFailureReason }
/** Named read-only exception for authenticated client metadata on seals.
 * Canonical writes still emit empty tags. Routing/domain tags never qualify.
 */
export function acceptsAuthenticatedSealMetadata(
  tags: readonly (readonly string[])[]
): boolean {
  return (
    tags.length === 0 ||
    (tags.length === 1 &&
      tags[0]?.[0] === "client" &&
      tags[0].length >= 2 &&
      tags[0].length <= 4 &&
      tags[0].slice(1).every((value) => value.length <= 512))
  )
}

export type PrivateMessageWrappingOperation =
  | "identity"
  | "preparation"
  | "encryption"
  | "seal_signing"
  | "seal_validation"
  | "local_wrap"
/** Map an inner rumor kind to its conversation type, or null when unrelated. */
export function classifyPrivateMessageKind(
  kind: number | undefined
): PrivateMessageCategory | null {
  if (kind === EVENT_KINDS.ORDER) return "order"
  if (kind === EVENT_KINDS.DIRECT_MESSAGE) return "direct"
  return null
}

export interface BuildDirectMessageRumorInput {
  senderPubkey: string
  recipientPubkey: string
  content: string
  appId: ConduitAppId
  subject?: string
  replyTo?: string
  createdAt?: number
}

export interface ParsedDirectMessage {
  id: string
  senderPubkey: string
  recipientPubkey: string
  content: string
  /** Present only for an exact canonical companion awaiting order evidence. */
  orderCompanionIdentity?: OrderCompanionNotificationIdentity
  /** Milliseconds, matching ParsedOrderMessage.createdAt. */
  createdAt: number
  transport: DirectMessageTransport
  participants?: string[]
  conversationId?: string
  replyTo?: string
  file?: Extract<DecodedCommerceMessage, { category: "file" }>
}

export type DirectMessageTransport = "nip17" | "nip04"

export type LegacyDmFailureReason =
  "nip04_unavailable" | "decrypt_failed" | "timeout" | "malformed"

export interface LegacyDmDecryptFailure {
  eventId: string
  reason: LegacyDmFailureReason
  retryable: boolean
}

export type LegacyDmDecryptOutcome =
  | { status: "ok"; message: ParsedDirectMessage }
  | { status: "ignored"; eventId: string }
  | { status: "decrypt_failed"; failure: LegacyDmDecryptFailure }

export type LegacyDmDecrypt = (
  counterpartyPubkey: string,
  ciphertext: string
) => Promise<string>

/** Parse an unwrapped kind-14 rumor into a general direct message. */
export function parseDirectMessageRumor(
  rumor: PrivateMessageEvent
): ParsedDirectMessage {
  const recipientPubkey =
    (rumor.tags ?? []).find((tag) => tag[0] === "p")?.[1] ?? ""
  return {
    id: rumor.id,
    senderPubkey: rumor.pubkey,
    recipientPubkey,
    content: rumor.content ?? "",
    createdAt: (rumor.created_at ?? 0) * 1000,
    transport: "nip17",
    participants: [
      ...new Set([
        rumor.pubkey,
        ...rumor.tags.filter((tag) => tag[0] === "p").map((tag) => tag[1]!),
      ]),
    ].sort(),
    conversationId: `nip17:${[...new Set([rumor.pubkey, ...rumor.tags.filter((tag) => tag[0] === "p").map((tag) => tag[1]!)])].sort().join(":")}`,
    replyTo: rumor.tags.filter((tag) => tag[0] === "e").at(-1)?.[1],
  }
}

export type Nip44Version = "v2" | "v3"

export interface Nip44Capabilities {
  hasNip44: boolean
  hasNip44V3: boolean
  /** Versions the app will actually use for sending, most-capable first. */
  supportedVersions: Nip44Version[]
  /** Current wire default. Stays v2 until v3 is source-gated on. */
  defaultVersion: Nip44Version
}

/**
 * NIP-44 v3 stays OFF as a send default until public draft/client references,
 * library support, and recipient capability detection are in place (CND-119).
 * The seam parses/negotiates so v3 can be enabled later without a rewrite.
 */
export const NIP44_V3_SEND_ENABLED = false

export type OwnPrivateMessageRelayReadiness =
  | {
      state: "ready"
      eventId: string
      relayUrls: string[]
      stale: boolean
      distributionRepairable: boolean
    }
  | {
      state: "signed_empty"
      eventId: string
      stale: boolean
      distributionRepairable: boolean
      retainedRelayUrls: string[]
    }
  | { state: "not_observed" }
  | {
      state: "malformed"
      eventId: string
      stale: boolean
      distributionRepairable: boolean
      retainedRelayUrls: string[]
    }
  | { state: "lookup_partial" }
  | { state: "lookup_unavailable" }

/**
 * What marks the buyer app's order notifications: the app's name (in the
 * client tag and the text), its NIP-89 d-tag, and where the seller app is
 * deployed (the review link must point there).
 */
export interface OrderCompanionRules {
  marketName: string
  marketDTag: string
  appOrigins: ConduitAppOrigins
}

/** The fixed text of an order notification, before its review link. */
export function getOrderCompanionCopy(
  buyerIdentityKind: "signed_in" | "guest_ephemeral",
  marketName: string
): string {
  return buyerIdentityKind === "guest_ephemeral"
    ? `A new guest order was sent to you through ${marketName}.\n` +
        "This buyer does not receive Nostr replies. Review the order and follow up using the email or phone provided there."
    : `A new order was sent to you through ${marketName}.`
}

export function getOrderCompanionNotificationContentOrderId(
  content: string,
  rules: OrderCompanionRules
): string | null {
  for (const copy of [
    getOrderCompanionCopy("guest_ephemeral", rules.marketName),
    getOrderCompanionCopy("signed_in", rules.marketName),
  ]) {
    const prefix = `${copy}\nReview it at: `
    if (!content.startsWith(prefix)) continue
    const reviewUrl = content.slice(prefix.length)
    if (!reviewUrl || reviewUrl.includes("\n")) return null
    try {
      const parsed = new URL(reviewUrl)
      const orderIds = parsed.searchParams.getAll("order")
      const orderId = orderIds.length === 1 ? orderIds[0]?.trim() : null
      if (!orderId) return null
      return buildMerchantOrderReviewUrl(
        parsed.origin,
        orderId,
        rules.appOrigins
      ) === reviewUrl
        ? orderId
        : null
    } catch {
      return null
    }
  }
  return null
}

/**
 * Identify the exact app-level marker used for advisory order notifications.
 * Transport remains generic: callers can still unwrap the rumor, while the
 * app's inbox projection can keep this machine notification out of human
 * conversation threads.
 */
export function getOrderCompanionNotificationIdentity(
  rumor: PrivateMessageEvent,
  rules: OrderCompanionRules
): OrderCompanionNotificationIdentity | null {
  if (rumor.kind !== EVENT_KINDS.DIRECT_MESSAGE) return null
  const subjects = rumor.tags.filter((tag) => tag[0] === "subject")
  const orders = rumor.tags.filter((tag) => tag[0] === "order")
  const recipients = rumor.tags.filter((tag) => tag[0] === "p")
  const clients = rumor.tags.filter((tag) =>
    isConduitMarketClientTag(tag, rules)
  )
  const markers = rumor.tags.filter(
    (tag) =>
      tag[0] === "conduit" && tag[1] === ORDER_COMPANION_NOTIFICATION_MARKER
  )
  const isCanonical =
    rumor.tags.length === 5 &&
    subjects.length === 1 &&
    subjects[0]?.length === 2 &&
    subjects[0]?.[1] === ORDER_COMPANION_NOTIFICATION_SUBJECT &&
    orders.length === 1 &&
    orders[0]?.length === 2 &&
    Boolean(orders[0]?.[1]?.trim()) &&
    recipients.length === 1 &&
    recipients[0]?.length === 2 &&
    Boolean(recipients[0]?.[1]?.trim()) &&
    markers.length === 1 &&
    markers[0]?.length === 4 &&
    markers[0]?.[2] === ORDER_COMPANION_NOTIFICATION_VERSION &&
    Boolean(markers[0]?.[3]?.trim()) &&
    clients.length === 1 &&
    getOrderCompanionNotificationContentOrderId(rumor.content, rules) ===
      orders[0]?.[1]?.trim()
  if (!isCanonical) return null

  return {
    orderId: orders[0]![1]!.trim(),
    orderRumorId: markers[0]![3]!.trim(),
    senderPubkey: rumor.pubkey.trim().toLowerCase(),
    recipientPubkey: recipients[0]![1]!.trim().toLowerCase(),
  }
}

export function isOrderCompanionNotificationRumor(
  rumor: PrivateMessageEvent,
  rules: OrderCompanionRules
): boolean {
  return getOrderCompanionNotificationIdentity(rumor, rules) !== null
}

/** A `client` tag of the buyer app: its name, or its NIP-89 address. */
export function isConduitMarketClientTag(
  tag: string[],
  rules: Pick<OrderCompanionRules, "marketName" | "marketDTag">
): boolean {
  return (
    tag[0] === "client" &&
    (tag[1] === rules.marketName ||
      tag[2]?.endsWith(`:${rules.marketDTag}`) === true)
  )
}
