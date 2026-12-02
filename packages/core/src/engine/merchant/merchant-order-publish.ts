import { getEventHash } from "nostr-tools"
import { sha256 } from "@noble/hashes/sha2.js"
import { bytesToHex } from "@noble/hashes/utils.js"
import { type PrivateMessageEvent } from "../../protocol/messaging/model"
import type { CommerceInboxStore } from "../../platform-web/storage-dexie/commerce-inbox-store"
import {
  getCommerceInboxDeliveryRow,
  getPaidInvoiceConfirmationRumorTransaction,
} from "../../platform-web/storage-dexie/commerce-inbox-delivery-repository"
import { cacheParsedOrderMessage } from "../catalog/commerce"
import {
  getCommerceInbox,
  type CommerceInbox,
} from "../messaging/commerce-inbox"
import { EVENT_KINDS } from "../../protocol/kernel"
import {
  createAcceptedInboxSendCheckpoint,
  type AccountInboxSendResult,
} from "../messaging/inbox-send"
import { getAccountSigner } from "../account/session-signer"
import { appendConduitClientTag } from "../runtime/nip89-app-identity"
import {
  parseOrderMessageRumorEvent,
  type ParsedOrderMessage,
} from "../../protocol/orders/order-message"
import type {
  MerchantOrderDelivery,
  PublishMerchantOrderMessageInput,
} from "../../protocol/orders/merchant-order-delivery"
import { createValidatedOrderRouteScope } from "../messaging/private-message-primitives"
import { publishPrivateMessage } from "../messaging/private-message-delivery"
import type { PrivateMessageDeliveryRoute } from "../../protocol/messaging/inbox-declaration-resolution"

export function buildMerchantOrderRumorTags(
  input: Pick<
    PublishMerchantOrderMessageInput,
    "buyerPubkey" | "orderId" | "type" | "tags"
  >
): string[][] {
  return appendConduitClientTag(
    [
      ["p", input.buyerPubkey],
      ["type", input.type],
      ["order", input.orderId],
      ...(input.tags ?? []),
    ],
    "merchant"
  )
}

async function cachePublishedMerchantOrderMessage(
  message: ParsedOrderMessage,
  owner: CommerceInbox,
  cacheMessage: typeof cacheParsedOrderMessage = cacheParsedOrderMessage
): Promise<boolean> {
  try {
    await cacheMessage(message, owner)
    return true
  } catch {
    console.warn("Published merchant order message could not be cached locally")
    return false
  }
}

function prepareMerchantRumor(
  rumor: PrivateMessageEvent,
  merchantPubkey: string
): void {
  rumor.pubkey = merchantPubkey
  if (!rumor.id)
    rumor.id = getEventHash({
      ...rumor,
      kind: rumor.kind!,
      created_at: rumor.created_at!,
    })
}

export interface PublishMerchantOrderMessageResult extends AccountInboxSendResult {
  /** Lane used for the critical recipient leg (route-lane provenance). */
  deliveryRoute: Exclude<PrivateMessageDeliveryRoute, "blocked">
}

function getMerchantOrderPublishTarget(
  input: Pick<
    PublishMerchantOrderMessageInput,
    "merchantPubkey" | "buyerPubkey" | "orderId" | "delivery"
  >,
  rumor: PrivateMessageEvent
) {
  const recipientPubkey =
    input.delivery === "self_only" ? input.merchantPubkey : input.buyerPubkey
  return {
    recipientPubkey,
    selfCopy: input.delivery === "buyer_and_self",
    validatedOrderScope: createValidatedOrderRouteScope({
      rumor,
      orderId: input.orderId,
      senderPubkey: input.merchantPubkey,
      recipientPubkey,
      rumorRecipientPubkey: input.buyerPubkey,
    }),
  }
}

function buildMerchantOrderRumor(
  input: PublishMerchantOrderMessageInput
): PrivateMessageEvent {
  const createdAt = input.inventoryAcceptanceAt ?? Date.now()
  if (
    input.inventoryAcceptanceAt !== undefined &&
    (!Number.isSafeInteger(createdAt) ||
      createdAt < 0 ||
      input.type !== "status_update" ||
      input.payload.status !== "accepted" ||
      !input.tags?.some((tag) => tag[0] === "status" && tag[1] === "accepted"))
  )
    throw new Error("Invalid inventory acceptance notification")
  const rumor = {
    id: "",
    pubkey: input.merchantPubkey,
    kind: EVENT_KINDS.ORDER,
    created_at: Math.floor(createdAt / 1000),
    tags: buildMerchantOrderRumorTags(input),
    content: JSON.stringify({
      ...input.payload,
      orderId: input.orderId,
      merchantPubkey: input.merchantPubkey,
      buyerPubkey: input.buyerPubkey,
      createdAt,
    }),
  } as PrivateMessageEvent
  prepareMerchantRumor(rumor, input.merchantPubkey)
  return rumor
}

const DELIVERY_RECIPIENTS: Record<MerchantOrderDelivery, string> = {
  buyer_and_self: "the buyer and your own records",
  self_only: "your own records only",
}

interface SavedPaidConfirmation {
  version: number
  intent: unknown
  delivery: MerchantOrderDelivery
  rumor: PrivateMessageEvent
}

function savedPaidUpdateRefused(reason: string): Error {
  return new Error(
    `This order's saved paid update ${reason}, so it was not sent again.`
  )
}

/**
 * The tags without the seller app's own labels: its NIP-89 `client` tags
 * (`["client", <app name>, <handler address>, <relay hint>]`), which
 * `buildMerchantOrderRumorTags` adds from the store name and the app's
 * NIP-89 settings. They say which app wrote the message, not what it says,
 * and change whenever those settings do.
 */
function withoutAppLabels(tags: string[][]): string[][] {
  return tags.filter((tag) => tag[0] !== "client")
}

/**
 * Why the saved confirmation cannot be sent for this input; null when it can.
 * A saved confirmation that differs only in the app's labels is sent as it
 * was saved, old labels included (owner decision D4, 2026-12-02): one paid
 * message, never signed again.
 */
function getSavedPaidConfirmationConflict(
  saved: SavedPaidConfirmation,
  intent: unknown[],
  input: PublishMerchantOrderMessageInput
): string | null {
  try {
    const rumor = saved.rumor
    const payload = JSON.parse(rumor.content)
    if (saved.version !== 1)
      return "was saved in a format this version cannot read"
    if (saved.delivery !== "buyer_and_self" && saved.delivery !== "self_only")
      return "could not be read"
    if (JSON.stringify(saved.intent) !== JSON.stringify(intent))
      return "is for a different order, invoice or amount"
    if (
      rumor.pubkey !== input.merchantPubkey ||
      rumor.kind !== EVENT_KINDS.ORDER ||
      !Number.isSafeInteger(rumor.created_at) ||
      !Number.isSafeInteger(payload.createdAt) ||
      payload.createdAt < 0 ||
      rumor.created_at !== Math.floor(payload.createdAt / 1000) ||
      rumor.id !==
        getEventHash({ ...rumor, kind: 16, created_at: rumor.created_at! })
    )
      return "is damaged"
    if (
      JSON.stringify(withoutAppLabels(rumor.tags)) !==
      JSON.stringify(withoutAppLabels(buildMerchantOrderRumorTags(input)))
    )
      return "has different tags from this update"
    if (
      JSON.stringify(payload) !==
      JSON.stringify({
        ...input.payload,
        orderId: input.orderId,
        merchantPubkey: input.merchantPubkey,
        buyerPubkey: input.buyerPubkey,
        createdAt: payload.createdAt,
      })
    )
      return "has different contents from this update"
    return null
  } catch {
    return "could not be read"
  }
}

/** Preserve one logical confirmation; the transport owner still stages/replays wraps. */
export async function getPaidInvoiceConfirmationRumor(
  input: PublishMerchantOrderMessageInput,
  store: CommerceInboxStore,
  assertCurrent: () => void
): Promise<PrivateMessageEvent> {
  const confirmation = input.paidInvoiceConfirmation!
  const invoice = confirmation.invoice.trim().toLowerCase()
  if (
    input.type !== "status_update" ||
    input.payload.status !== "paid" ||
    // Only the merchant's own wallet settles an invoice confirmation.
    input.payload.evidence !== "merchant_wallet" ||
    !input.tags?.some((tag) => tag[0] === "status" && tag[1] === "paid") ||
    !/^[0-9a-f]{64}$/.test(input.buyerPubkey) ||
    !input.orderId.trim() ||
    input.orderId.length > 128 ||
    !invoice ||
    invoice.length > 32_768 ||
    !Number.isSafeInteger(confirmation.amountMsats) ||
    confirmation.amountMsats <= 0
  )
    throw new Error("Invalid paid invoice confirmation intent")
  const intent = [
    input.merchantPubkey,
    input.buyerPubkey,
    input.orderId,
    invoice,
    confirmation.amountMsats,
  ]
  const logicalId = `merchant-paid-confirmation:${bytesToHex(
    sha256(new TextEncoder().encode(JSON.stringify(intent)))
  )}`
  assertCurrent()
  let row = await getCommerceInboxDeliveryRow(store, logicalId)
  assertCurrent()
  if (!row) {
    const value = await store.seal(
      {
        version: 1,
        intent,
        delivery: input.delivery,
        rumor: buildMerchantOrderRumor(input),
      },
      logicalId
    )
    assertCurrent()
    row = await getPaidInvoiceConfirmationRumorTransaction(
      store,
      assertCurrent,
      logicalId,
      value
    )
  }
  assertCurrent()
  if (row.kind !== "merchant_paid_confirmation")
    throw savedPaidUpdateRefused("is stored as a different kind of record")
  if (row.accountPubkey !== store.principal)
    throw savedPaidUpdateRefused("belongs to another account")
  const saved = await store
    .open<SavedPaidConfirmation>(row.value, logicalId)
    .catch(() => {
      assertCurrent()
      throw savedPaidUpdateRefused("could not be read")
    })
  assertCurrent()
  // Never replace an unreadable/conflicting operation with a fresh timestamp.
  const conflict = getSavedPaidConfirmationConflict(saved, intent, input)
  if (conflict) throw savedPaidUpdateRefused(conflict)
  // The mode follows the buyer's signed order, so it does not change for an
  // order, and the saved send is bound to the recipients it was staged for.
  // Another mode is refused: re-signing would be a second paid confirmation.
  if (saved.delivery !== input.delivery)
    throw new Error(
      `This order's paid update is saved for ${DELIVERY_RECIPIENTS[saved.delivery]}, not ${DELIVERY_RECIPIENTS[input.delivery]}, so it was not sent again.`
    )
  return saved.rumor
}

export async function publishMerchantOrderMessage(
  input: PublishMerchantOrderMessageInput
): Promise<PublishMerchantOrderMessageResult> {
  const signer = getAccountSigner()
  if (!signer) throw new Error("Signer not connected")
  let accountOwner: CommerceInbox | null = null
  try {
    accountOwner = getCommerceInbox(input.merchantPubkey)
  } catch {
    // Recipient delivery remains available; local history is reported after ACK.
  }

  const assertConfirmationAuthority = () => {
    if (
      !accountOwner ||
      signer.pubkey !== input.merchantPubkey ||
      input.authenticatedPubkey !== input.merchantPubkey ||
      getAccountSigner() !== signer ||
      input.shouldContinue?.() === false
    )
      throw new Error("Paid confirmation account session changed")
    accountOwner.store.assertCurrent()
  }
  let rumor: PrivateMessageEvent
  if (input.paidInvoiceConfirmation) {
    assertConfirmationAuthority()
    rumor = await getPaidInvoiceConfirmationRumor(
      input,
      accountOwner!.store,
      assertConfirmationAuthority
    )
  } else rumor = buildMerchantOrderRumor(input)
  const parsed = parseOrderMessageRumorEvent(rumor)
  const checkpoint = createAcceptedInboxSendCheckpoint(async () => {
    if (!accountOwner) throw new Error("Local order history unavailable")
    if (!(await cachePublishedMerchantOrderMessage(parsed, accountOwner)))
      throw new Error("Local order history unavailable")
  })

  const target = getMerchantOrderPublishTarget(input, rumor)
  const sent = await publishPrivateMessage({
    rumor,
    senderPubkey: input.merchantPubkey,
    accountPubkey: input.merchantPubkey,
    authenticatedPubkey: input.authenticatedPubkey,
    shouldContinue: input.paidInvoiceConfirmation
      ? () => {
          assertConfirmationAuthority()
          return true
        }
      : input.shouldContinue,
    recipientPubkey: target.recipientPubkey,
    signer,
    rumorKind: EVENT_KINDS.ORDER,
    selfCopy: target.selfCopy,
    deliveryStore: accountOwner?.store,
    signerInteraction: input.signerInteraction ?? "background_external",
    onRecipientAccepted: checkpoint.onRecipientAccepted,
    onRecipientDeliveryStarting: input.onRecipientDeliveryStarting,
    // Merchant replies, invoices, and proofs belong to a validated inbound
    // order lifecycle, so they qualify for compatibility routing (CND-208).
    validatedOrderScope: target.validatedOrderScope,
  })
  if (sent.selfCopyError) {
    console.warn("Merchant order self-copy publish failed")
  }

  return {
    ...(await checkpoint.complete(sent, target.selfCopy)),
    deliveryRoute: sent.deliveryRoute,
  }
}
