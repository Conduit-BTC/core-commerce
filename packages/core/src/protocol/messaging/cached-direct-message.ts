import type { StoredMessage } from "./model"
import type { ParsedDirectMessage } from "./private-message"

export function parseCachedDirectMessage(
  row: StoredMessage
): ParsedDirectMessage {
  return {
    id: row.id,
    senderPubkey: row.senderPubkey,
    recipientPubkey: row.recipientPubkey,
    content: row.decrypted ?? row.content,
    createdAt: row.createdAt,
    transport: row.kind === 4 ? "nip04" : "nip17",
    orderCompanionIdentity: row.orderCompanion
      ? {
          ...row.orderCompanion,
          senderPubkey: row.senderPubkey,
          recipientPubkey: row.recipientPubkey,
        }
      : undefined,
  }
}
