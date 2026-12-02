import { finalizeEvent, getPublicKey } from "nostr-tools"
import { makeBoundBolt11Fixture } from "./bolt11-fixture"

const lnurl = "lnurl1zapreceiptfixture"
const relayUrl = "wss://receipts.zap-receipt-fixture.net"
const buyerKey = new Uint8Array(32).fill(3)

/**
 * A public zap for `recipientPubkey`: the signed zap request, its bound
 * 500-sat invoice, the LNURL server's signed receipt (by `receiptKey`), and
 * the order record fields that describe them.
 */
export function makeZapReceiptFixture(
  recipientPubkey: string,
  receiptKey = new Uint8Array(32).fill(4)
) {
  const zapRequestCreatedAt = Math.floor(Date.now() / 1_000) - 30
  const zapRequest = finalizeEvent(
    {
      kind: 9734,
      created_at: zapRequestCreatedAt,
      content: "",
      tags: [
        ["p", recipientPubkey],
        ["amount", "50000"],
        ["lnurl", lnurl],
        ["relays", relayUrl],
      ],
    },
    buyerKey
  )
  const description = JSON.stringify(zapRequest)
  const invoice = makeBoundBolt11Fixture(description)
  const receipt = finalizeEvent(
    {
      kind: 9735,
      created_at: zapRequestCreatedAt + 10,
      content: "",
      tags: [
        ["p", recipientPubkey],
        ["bolt11", invoice],
        ["description", description],
      ],
    },
    receiptKey
  )
  return {
    receipt,
    record: {
      totalSats: 50,
      totalMsats: 50_000,
      invoice,
      zapRequestId: zapRequest.id,
      zapRequestCreatedAt,
      zapLnurl: lnurl,
      zapReceiptPubkey: getPublicKey(receiptKey),
      zapReceiptRelayUrls: [relayUrl],
      zapReceiptObservationDeadline: (zapRequestCreatedAt + 3_600) * 1_000,
    },
  }
}
