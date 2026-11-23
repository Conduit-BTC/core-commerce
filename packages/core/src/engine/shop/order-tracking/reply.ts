// The buyer's reply to the merchant on an order: build the order message
// rumor and publish it to the merchant's inbox.
import type { PrivateMessageEvent } from "../../../protocol/messaging/model"
import { EVENT_KINDS } from "../../../protocol/kernel/kinds"
import { getAccountSigner } from "../../account/session-signer"
import { appendConduitClientTag } from "../../runtime/nip89-app-identity"
import { publishBuyerOrderMessage } from "../order-publish"
import type { BuyerOrderScope } from "./payment-actions"

export async function sendBuyerOrderReply(
  scope: BuyerOrderScope,
  text: string
) {
  if (scope.guestIdentity) throw new Error("Guest orders cannot send messages")
  if (!scope.signerReady) throw new Error("Reconnect your signer to send.")
  if (!text.trim()) throw new Error("Message is required")
  if (!getAccountSigner()) throw new Error("Signer not connected")

  const rumor: PrivateMessageEvent = {
    id: "",
    pubkey: scope.buyerPubkey,
    kind: 16,
    tags: [],
    content: "",
  }
  rumor.kind = EVENT_KINDS.ORDER
  rumor.created_at = Math.floor(Date.now() / 1000)
  rumor.tags = appendConduitClientTag(
    [
      ["p", scope.merchantPubkey],
      ["type", "message"],
      ["order", scope.orderId],
    ],
    "market"
  )
  rumor.content = JSON.stringify({
    note: text.trim(),
    orderId: scope.orderId,
    merchantPubkey: scope.merchantPubkey,
    buyerPubkey: scope.buyerPubkey,
    createdAt: Date.now(),
  })
  const delivery = await publishBuyerOrderMessage(
    rumor,
    scope.merchantPubkey,
    scope.buyerPubkey,
    {
      accountPubkey: scope.authenticatedPubkey ?? null,
      authenticatedPubkey: scope.authenticatedPubkey ?? null,
      shouldContinue: scope.shouldContinueBuyerSession,
    }
  )
  return {
    delivery,
    buyerPubkey: scope.buyerPubkey,
    merchantPubkey: scope.merchantPubkey,
    orderId: scope.orderId,
    draft: text,
    isCurrent: scope.shouldContinueBuyerSession,
  }
}
