import { schnorr } from "@noble/curves/secp256k1.js"
import { config } from "../../config"
import { normalizePubkey } from "../../protocol/kernel/pubkey"
import { EVENT_KINDS } from "../../protocol/kernel"
import {
  fetchLnurlPayMetadata,
  fetchZapInvoice,
} from "../../wallets/lightning-address/lnurl"
import { validateLightningInvoiceForPayment } from "../wallet/lightning-network"
import type { LnurlPayMetadata } from "../../protocol/checkout"
import type {
  NostrEventSigner,
  UnsignedNostrEvent,
} from "../ports/nostr-event-signer"
import { validateProjectTipAmount } from "../../protocol/checkout"
import {
  isValidSignedPublicNostrEvent,
  type SignedPublicNostrEvent,
} from "../../protocol/kernel"

/**
 * The tip recipient from the app's `tips` settings. Throws when tips are off;
 * core refuses to start with tips on and no recipient.
 */
export function getProjectTipRecipient(): {
  lightningAddress: string
  recipientPubkey: string
  message: string
} {
  const { enabled, lightningAddress, recipientPubkey, message } = config.tips
  if (!enabled || !lightningAddress || !recipientPubkey)
    throw new Error("Tips are turned off.")
  return { lightningAddress, recipientPubkey, message }
}

function validateProjectTipMetadata(
  metadata: LnurlPayMetadata,
  amountMsats: number
): void {
  let validReceiptPubkey = false
  if (/^[0-9a-f]{64}$/i.test(metadata.nostrPubkey ?? "")) {
    try {
      schnorr.utils.lift_x(BigInt(`0x${metadata.nostrPubkey}`))
      validReceiptPubkey = true
    } catch {
      validReceiptPubkey = false
    }
  }
  if (!metadata.allowsNostr || !validReceiptPubkey) {
    throw new Error(
      `${config.app.name}'s Lightning address is not accepting public zaps.`
    )
  }
  if (
    amountMsats < metadata.minSendable ||
    amountMsats > metadata.maxSendable
  ) {
    throw new Error(
      "That tip amount is outside the Lightning provider's range."
    )
  }
}

function buildProjectTipRequest(input: {
  senderPubkey: string
  recipientPubkey: string
  message: string
  amountMsats: number
  lnurl: string
  relayUrls: readonly string[]
  createdAt?: number
}): UnsignedNostrEvent {
  const senderPubkey = normalizePubkey(input.senderPubkey)
  if (!senderPubkey || !/^[0-9a-f]{64}$/.test(senderPubkey)) {
    throw new Error("The tip signer is invalid.")
  }
  validateProjectTipAmount(input.amountMsats / 1_000, config.tips.minSats)
  if (!/^lnurl1[a-z0-9]+$/i.test(input.lnurl)) {
    throw new Error("The tip Lightning endpoint is invalid.")
  }
  if (input.relayUrls.length === 0 || input.relayUrls.length > 8) {
    throw new Error("Tip receipt relays are unavailable.")
  }
  const createdAt = input.createdAt ?? Math.floor(Date.now() / 1_000)
  return {
    kind: EVENT_KINDS.ZAP_REQUEST,
    pubkey: senderPubkey,
    created_at: createdAt,
    content: input.message,
    tags: [
      ["p", input.recipientPubkey],
      ["amount", String(input.amountMsats)],
      ["lnurl", input.lnurl],
      ["relays", ...input.relayUrls],
    ],
  }
}

function assertProjectTipSignature(
  signed: SignedPublicNostrEvent,
  draft: UnsignedNostrEvent
): void {
  if (
    !isValidSignedPublicNostrEvent(signed) ||
    signed.pubkey !== draft.pubkey ||
    signed.kind !== draft.kind ||
    signed.created_at !== draft.created_at ||
    signed.content !== draft.content ||
    JSON.stringify(signed.tags) !== JSON.stringify(draft.tags)
  ) {
    throw new Error("The signed tip request did not match the selected tip.")
  }
}

export type PreparedProjectTip = {
  invoice: string
  zapRequestId: string | null
  requestCreatedAt: number
  amountMsats: number
  lnurl: string
  lnurlNostrPubkey: string | null
  relayUrls: string[]
}

export async function prepareProjectTip(input: {
  amountSats: number
  signer: NostrEventSigner
}): Promise<PreparedProjectTip> {
  // The app's `tips` settings: off, no tip is prepared.
  const recipient = getProjectTipRecipient()
  const amountMsats = validateProjectTipAmount(
    input.amountSats,
    config.tips.minSats
  )
  const metadata = await fetchLnurlPayMetadata(recipient.lightningAddress)
  validateProjectTipMetadata(metadata, amountMsats)
  const senderPubkey = await input.signer.getPublicKey()
  const relayUrls = [...config.zapRelayUrls].slice(0, 8)
  const draft = buildProjectTipRequest({
    senderPubkey,
    recipientPubkey: recipient.recipientPubkey,
    message: recipient.message,
    amountMsats,
    lnurl: metadata.lnurl,
    relayUrls,
  })
  const signed = await input.signer.signEvent(draft)
  assertProjectTipSignature(signed, draft)
  const result = await fetchZapInvoice(
    metadata.callback,
    amountMsats,
    JSON.stringify(signed),
    metadata.lnurl
  )
  const payment = validateLightningInvoiceForPayment({
    invoice: result.invoice,
    expectedAmountMsats: amountMsats,
  })
  if (!payment.ok) throw new Error(payment.reason)
  return {
    invoice: result.invoice,
    zapRequestId: signed.id,
    requestCreatedAt: draft.created_at,
    amountMsats,
    lnurl: metadata.lnurl,
    lnurlNostrPubkey: metadata.nostrPubkey!.toLowerCase(),
    relayUrls,
  }
}
