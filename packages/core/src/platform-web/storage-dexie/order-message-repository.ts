import { db } from "./database"

export function loadReceivedOrSentOrderMessageRows(pubkey: string) {
  return db.orderMessages
    .where("recipientPubkey")
    .equals(pubkey)
    .or("senderPubkey")
    .equals(pubkey)
    .toArray()
}
