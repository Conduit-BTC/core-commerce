// Messaging types: stored private messages. Types only; db/ stores the
// record shapes declared here.

export interface StoredMessage {
  id: string
  senderPubkey: string
  recipientPubkey: string
  content: string
  decrypted?: string
  /** Typed provenance retained only for a validated pending order companion. */
  orderCompanion?: {
    orderId: string
    orderRumorId: string
  }
  kind: number
  createdAt: number
  read: 0 | 1
}

/** Plain event surface shared by envelopes, codecs and immutable delivery. */
export interface PrivateMessageEvent {
  id: string
  pubkey: string
  kind: number
  created_at?: number
  tags: string[][]
  content: string
  sig?: string
}
