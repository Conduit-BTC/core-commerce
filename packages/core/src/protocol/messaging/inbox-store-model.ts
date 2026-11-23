// Private-message inbox store model: the decode states, the device-encrypted row shapes of the inbox tables, the projection union, the transport-delivery row tests and the decode rules version.

import type { DecodedCommerceMessage } from "./commerce-message-codec"
import type { StoredMessage } from "./model"
import type { ParsedDirectMessage } from "./private-message"
import type { CachedOrderMessage } from "../orders/model"
import type { ParsedOrderMessage } from "../orders/order-message"

export type InboxDecodeState =
  | "queued"
  | "waiting_for_signer"
  | "opening"
  | "permission_declined"
  | "opened"
  | "unsupported"
  | "malformed"
  | "invalid_envelope"
  | "retryable_failure"
  | "provider_unavailable"
  | "unrelated"
  | "deleted"
  | "expired"
export interface InboxCipher {
  nonce: Uint8Array
  bytes: ArrayBuffer
}
export interface InboxDeletionRow {
  id: string
  accountPubkey: string
  logicalId: string
  author: string
  observedAt: number
}
export interface InboxDeviceKey {
  id: string
  key: CryptoKey
}

export type InboxProjection =
  | {
      kind: "quarantine"
      legacy: StoredMessage | CachedOrderMessage
      id: string
      senderPubkey: string
      createdAt: number
    }
  | { kind: "direct"; message: ParsedDirectMessage }
  | { kind: "order"; message: ParsedOrderMessage }
  | { kind: "record"; record: DecodedCommerceMessage }

export interface InboxProjectionRow {
  id: string
  accountPubkey: string
  logicalId: string
  wrapId?: string
  createdAt: number
  kind: InboxProjection["kind"]
  read: 0 | 1
  value: InboxCipher
  expiresAt?: number
  deleted?: true
}
export interface InboxRangeRow {
  id: string
  accountPubkey: string
  relayUrl: string
  until?: number
  /** A valid historical wrapper failed local admission on a completed page. */
  admissionRejected?: true
  /** Distinguishes an attempted older read from a recent-window cursor seed. */
  historyAttempted?: boolean
  /** Content-free fingerprint of the last recent window for this source/transport. */
  recentReadKey?: string
  /** Fences history commits against concurrent page progress or recent-window resets. */
  revision?: number
  status: "advanced" | "source_eose" | "partial" | "unavailable" | "capped"
  observedAt: number
  observedCount: number
  pageCount?: number
}
export interface InboxTransportDeliveryRow {
  id: string
  accountPubkey: string
  value: InboxCipher
  /** Older transport rows predate the explicit checkpoint discriminator. */
  kind?: "transport"
  state: "queued" | "partial" | "accepted" | "failed"
  updatedAt: number
  claim?: { owner: string; expiresAt: number }
}

/** Encrypted domain replay metadata, never a relay job or payment observation. */
export interface InboxDeliveryCheckpointRow {
  id: string
  accountPubkey: string
  value: InboxCipher
  kind: "merchant_paid_confirmation" | "merchant_stock_recovery"
  updatedAt: number
  /** Absent on checkpoints; keeps Dexie's non-distributive write type explicit. */
  state?: never
  claim?: never
}

export type InboxDeliveryRow =
  InboxTransportDeliveryRow | InboxDeliveryCheckpointRow

export function isInboxTransportDeliveryRow(
  row: InboxDeliveryRow
): row is InboxTransportDeliveryRow {
  return row.kind === undefined || row.kind === "transport"
}

export function assertInboxTransportDeliveryRow(
  row: InboxDeliveryRow | undefined
): asserts row is InboxTransportDeliveryRow | undefined {
  if (row && !isInboxTransportDeliveryRow(row))
    throw new Error("Saved private delivery is not a transport job")
}

export const INBOX_DECODE_RULES_VERSION = 5
