/**
 * Money-path batch 37 (area 3): the order publishers and NIP-17 wrapping.
 * The scenario tests replace `publishBuyerOrderMessage`
 * (engine/shop/order-publish.ts) and `publishMerchantOrderMessage`
 * (engine/merchant/merchant-order-publish.ts) with fakes. Here both run for
 * real, down to the socket: the only stand-in is the relay network
 * (`support/in-process-relay.ts`), which stores what is written to it and
 * answers OK, or OK false for a relay told to refuse. The recipient's inbox
 * list is read from that network as a signed kind 10050.
 *
 * Each gift wrap is opened with the recipient's key by nostr-tools' NIP-44
 * directly, not by the app's unwrap code: wrap (kind 1059, a throwaway key),
 * then seal (kind 13, signed by the sender), then the rumor.
 */
import { describe, expect, it } from "bun:test"
import { getEventHash, verifyEvent } from "nostr-tools"
import {
  getProtectedReadAuthorization,
  type SignedPublicNostrEvent,
} from "../packages/core/src/internal"
import {
  getPaidInvoiceConfirmationRumor,
  publishMerchantOrderMessage,
} from "../packages/core/src/engine/merchant/merchant-order-publish"
import { publishMerchantWalletPaymentConfirmation } from "../packages/core/src/engine/merchant/merchant-payment-verification"
import {
  buildPaymentProofRumor,
  publishBuyerOrderMessage,
} from "../packages/core/src/engine/shop/order-publish"
import { serializeOrderRumorContent } from "../packages/core/src/protocol/orders/order-message"
import type { StagedOrderLifecycleInput } from "../packages/core/src/engine/runtime/order-relay-delivery"
import type { PrivateMessageEvent } from "../packages/core/src/protocol/messaging/model"
import { CommerceInboxStore } from "../packages/core/src/platform-web/storage-dexie/commerce-inbox-store"
import { getOrderLifecycle } from "../packages/core/src/platform-web/storage-dexie/order-lifecycle"
import { RelayPublishDiagnosticsError } from "../packages/core/src/engine/runtime/relay-publish"
import { BuyerOrderPublishError } from "../packages/core/src/protocol/orders/order-publish-rules"
import { invoiceFixture } from "./support/order-payment-fixture"
import {
  buyer,
  installOrderPublishWorld,
  merchant,
  openGiftWrap,
  signIn,
  type Party,
} from "./support/order-publish-world"

const world = installOrderPublishWorld()

/** The distinct gift wraps addressed to `to`, each with the relays it was written to. */
function wrapsTo(to: Party) {
  const byId = new Map<
    string,
    { wrap: SignedPublicNostrEvent; relays: string[] }
  >()
  for (const { relayUrl, event } of world.net().writes) {
    if (event.kind !== 1059 || event.tags[0]?.[1] !== to.pubkey) continue
    const entry = byId.get(event.id) ?? { wrap: event, relays: [] }
    entry.relays.push(relayUrl)
    byId.set(event.id, entry)
  }
  return [...byId.values()].map((entry) => ({
    ...entry,
    ...openGiftWrap(entry.wrap, to),
  }))
}

/** NIP-17/59 shape of one wrap, sealed by `sender`. */
function expectSealedAndWrapped(
  opened: ReturnType<typeof wrapsTo>[number],
  sender: Party,
  to: Party
) {
  const { wrap, seal, rumor } = opened
  expect(wrap.kind).toBe(1059)
  expect(wrap.tags).toEqual([["p", to.pubkey]])
  expect(verifyEvent(wrap as never)).toBe(true)
  // The wrap is signed by a throwaway key, never by either party.
  expect([sender.pubkey, to.pubkey]).not.toContain(wrap.pubkey)
  expect(seal.kind).toBe(13)
  expect(seal.pubkey).toBe(sender.pubkey)
  expect(seal.tags).toEqual([])
  expect(verifyEvent(seal as never)).toBe(true)
  expect(rumor.pubkey).toBe(sender.pubkey)
  expect(rumor.sig).toBeUndefined()
  expect(rumor.id).toBe(getEventHash(rumor))
}

function stripRumor(rumor: PrivateMessageEvent) {
  return {
    id: rumor.id,
    pubkey: rumor.pubkey,
    kind: rumor.kind,
    created_at: rumor.created_at!,
    tags: rumor.tags,
    content: rumor.content,
  }
}

const otherRelays = () =>
  world
    .net()
    .writes.map((write) => write.relayUrl)
    .filter((url) => ![...buyer.inbox, ...merchant.inbox].includes(url))

describe("publishMerchantOrderMessage, with only the relays faked", () => {
  async function confirmPaid(orderId: string) {
    const candidate = {
      orderId,
      buyerPubkey: buyer.pubkey,
      evidenceMessageId: "e".repeat(64),
      invoice: invoiceFixture(93),
      expectedAmountMsats: 100_000,
      orderCreatedAt: Date.now() - 60_000,
      delivery: "buyer_and_self" as const,
      order: null as never,
      accepted: true,
    }
    const result = await publishMerchantWalletPaymentConfirmation({
      merchantPubkey: merchant.pubkey,
      candidate,
      authenticatedPubkey: merchant.pubkey,
      shouldContinue: () => true,
    })
    return { candidate, result }
  }

  it("wraps once for the buyer, to the buyer's inbox relays, and once for the seller's own copy, to the seller's", async () => {
    signIn(merchant)
    const { candidate, result } = await confirmPaid("order-wrap")
    expect(result).toEqual({
      recipient: "accepted",
      selfCopy: "complete",
      localHistory: "saved",
      deliveryRoute: "declared_inbox",
    })

    const toBuyer = wrapsTo(buyer)
    const toSelf = wrapsTo(merchant)
    expect(toBuyer).toHaveLength(1)
    expect(toSelf).toHaveLength(1)
    expect(toBuyer[0]!.relays.sort()).toEqual([...buyer.inbox].sort())
    expect(toSelf[0]!.relays).toEqual(merchant.inbox)
    expect(otherRelays()).toEqual([])
    expectSealedAndWrapped(toBuyer[0]!, merchant, buyer)
    expectSealedAndWrapped(toSelf[0]!, merchant, merchant)
    // Two wraps, two throwaway keys, one rumor.
    expect(toBuyer[0]!.wrap.pubkey).not.toBe(toSelf[0]!.wrap.pubkey)
    expect(toSelf[0]!.rumor).toEqual(toBuyer[0]!.rumor)

    // The rumor the publisher built and saved is the one both wraps carry.
    const authorization = getProtectedReadAuthorization(merchant.pubkey)!
    const built = await getPaidInvoiceConfirmationRumor(
      {
        merchantPubkey: merchant.pubkey,
        buyerPubkey: buyer.pubkey,
        orderId: candidate.orderId,
        type: "status_update",
        tags: [["status", "paid"]],
        payload: { status: "paid", evidence: "merchant_wallet" },
        paidInvoiceConfirmation: {
          invoice: candidate.invoice,
          amountMsats: candidate.expectedAmountMsats,
        },
        delivery: "buyer_and_self",
      },
      new CommerceInboxStore(authorization),
      () => {}
    )
    expect(toBuyer[0]!.rumor).toEqual(stripRumor(built))
  })

  it("a buyer without an inbox (self_only): one wrap, to the seller's own relays; the rumor still names the buyer", async () => {
    signIn(merchant)
    const result = await publishMerchantOrderMessage({
      merchantPubkey: merchant.pubkey,
      buyerPubkey: buyer.pubkey,
      orderId: "order-self-only",
      type: "status_update",
      tags: [["status", "accepted"]],
      payload: { status: "accepted" },
      delivery: "self_only",
      signerInteraction: "external",
      authenticatedPubkey: merchant.pubkey,
      shouldContinue: () => true,
    })
    expect(result.recipient).toBe("accepted")
    expect(wrapsTo(buyer)).toEqual([])
    const toSelf = wrapsTo(merchant)
    expect(toSelf).toHaveLength(1)
    expect(toSelf[0]!.relays).toEqual(merchant.inbox)
    expectSealedAndWrapped(toSelf[0]!, merchant, merchant)
    expect(toSelf[0]!.rumor.tags[0]).toEqual(["p", buyer.pubkey])
  })

  it("every buyer inbox relay refusing: the publish throws the relay diagnostics, and no own copy is sent", async () => {
    signIn(merchant)
    for (const relay of buyer.inbox) world.net().refuse(relay, "blocked: test")
    const error = await publishMerchantOrderMessage({
      merchantPubkey: merchant.pubkey,
      buyerPubkey: buyer.pubkey,
      orderId: "order-refused",
      type: "status_update",
      tags: [["status", "shipped"]],
      payload: { status: "shipped" },
      delivery: "buyer_and_self",
      signerInteraction: "external",
      authenticatedPubkey: merchant.pubkey,
      shouldContinue: () => true,
    }).then(
      () => null,
      (cause: unknown) => cause
    )
    expect(error).toBeInstanceOf(RelayPublishDiagnosticsError)
    const diagnostics = error as RelayPublishDiagnosticsError
    expect(diagnostics.message).toBe(
      "Recipient delivery completed without a relay ACK."
    )
    expect(diagnostics.diagnostics.successfulRelayUrls).toEqual([])
    expect([...diagnostics.diagnostics.rejectedRelayUrls!].sort()).toEqual(
      [...buyer.inbox].sort()
    )
    expect(wrapsTo(merchant)).toEqual([])
    expect(otherRelays()).toEqual([])
  })

  it("one buyer inbox relay refusing: the other's acknowledgement is enough", async () => {
    signIn(merchant)
    world.net().refuse(buyer.inbox[0]!, "blocked: test")
    const result = await publishMerchantOrderMessage({
      merchantPubkey: merchant.pubkey,
      buyerPubkey: buyer.pubkey,
      orderId: "order-half-refused",
      type: "status_update",
      tags: [["status", "shipped"]],
      payload: { status: "shipped" },
      delivery: "buyer_and_self",
      signerInteraction: "external",
      authenticatedPubkey: merchant.pubkey,
      shouldContinue: () => true,
    })
    expect(result.recipient).toBe("accepted")
    expect(result.selfCopy).toBe("complete")
    expect(wrapsTo(buyer)).toHaveLength(1)
    expect(wrapsTo(merchant)).toHaveLength(1)
  })
})

describe("publishBuyerOrderMessage, with only the relays faked", () => {
  /** A digital order as checkout builds it (place-order.ts), and its staged snapshot. */
  function checkoutOrder(orderId: string) {
    const createdAt = Date.now()
    const item = {
      productId: `30402:${merchant.pubkey}:mug`,
      quantity: 1,
      priceAtPurchase: 100,
      currency: "SATS" as const,
      format: "digital" as const,
    }
    const rumor = {
      id: "",
      pubkey: buyer.pubkey,
      kind: 16,
      created_at: Math.floor(createdAt / 1000),
      tags: [
        ["p", merchant.pubkey],
        ["type", "order"],
        ["order", orderId],
        ["amount", "100"],
        ["currency", "SATS"],
        ["item", item.productId, "1"],
      ],
      content: serializeOrderRumorContent({
        id: orderId,
        merchantPubkey: merchant.pubkey,
        buyerPubkey: buyer.pubkey,
        buyerIdentityKind: "signed_in",
        items: [item],
        subtotal: 100,
        currency: "SATS",
        shippingCostSats: 0,
        shippingCostStatus: "not_required",
        createdAt,
      }),
    } as PrivateMessageEvent
    const orderLifecycle: StagedOrderLifecycleInput = {
      orderId,
      buyerPubkey: buyer.pubkey,
      buyerIdentityKind: "signed_in",
      merchantPubkey: merchant.pubkey,
      checkoutMode: "pay_later",
      items: [item],
      itemSubtotalSats: 100,
      shippingCostSats: 0,
      totalSats: 100,
      totalMsats: 100_000,
      currency: "SATS",
      createdAt,
    } as StagedOrderLifecycleInput
    return { rumor, orderLifecycle }
  }

  it("a checkout order: wrapped for the seller to the seller's inbox, saved, then the buyer's own copy", async () => {
    const session = signIn(buyer)
    const { rumor, orderLifecycle } = checkoutOrder("order-checkout")
    const sent = { ...rumor, tags: rumor.tags.map((tag) => [...tag]) }
    const result = await publishBuyerOrderMessage(
      rumor,
      merchant.pubkey,
      { kind: "signed_in", pubkey: buyer.pubkey, signer: session },
      {
        accountPubkey: buyer.pubkey,
        authenticatedPubkey: buyer.pubkey,
        orderLifecycle,
      }
    )
    expect(result.deliveryRoute).toBe("declared_inbox")

    // Before the post-acceptance work: only the seller's copy.
    const toSeller = wrapsTo(merchant)
    expect(toSeller).toHaveLength(1)
    expect(toSeller[0]!.relays).toEqual(merchant.inbox)
    expect(wrapsTo(buyer)).toEqual([])
    expectSealedAndWrapped(toSeller[0]!, buyer, merchant)
    expect(toSeller[0]!.rumor).toEqual(
      stripRumor({ ...sent, id: getEventHash(sent as never) })
    )
    // The wrap saved for retries is the one the relay holds.
    expect(result.orderRelayDelivery?.signedRecipientWrap.id).toBe(
      toSeller[0]!.wrap.id
    )
    expect(await getOrderLifecycle("order-checkout")).toMatchObject({
      orderDeliveryStatus: "sent",
    })

    const after = await result.startPostAcceptanceWork!()
    expect(after.buyerSelfCopyError).toBeNull()
    const toSelf = wrapsTo(buyer)
    expect(toSelf).toHaveLength(1)
    expect(toSelf[0]!.relays.sort()).toEqual([...buyer.inbox].sort())
    expectSealedAndWrapped(toSelf[0]!, buyer, buyer)
    expect(toSelf[0]!.rumor).toEqual(toSeller[0]!.rumor)
    // The advisory kind-14 notice to the seller is a separate rumor.
    expect(after.companionNotification).toBe("sent")
    const kinds = wrapsTo(merchant).map((opened) => opened.rumor.kind)
    expect(kinds.sort()).toEqual([14, 16])
    expect(otherRelays()).toEqual([])
  })

  it("a payment proof (no staged order): wrapped for the seller and for the buyer's own copy", async () => {
    const session = signIn(buyer)
    const rumor = buildPaymentProofRumor({
      merchantPubkey: merchant.pubkey,
      orderId: "order-proof",
      amountSats: 100,
      currency: "SATS",
      content: JSON.stringify({ orderId: "order-proof", note: "paid" }),
    })
    const result = await publishBuyerOrderMessage(
      rumor,
      merchant.pubkey,
      { kind: "signed_in", pubkey: buyer.pubkey, signer: session },
      { accountPubkey: buyer.pubkey, authenticatedPubkey: buyer.pubkey }
    )
    expect(result.buyerSelfCopyError).toBeNull()
    expect(await result.companionNotification).toBe("skipped_non_order")
    const toSeller = wrapsTo(merchant)
    const toSelf = wrapsTo(buyer)
    expect(toSeller).toHaveLength(1)
    expect(toSelf).toHaveLength(1)
    expect(toSeller[0]!.relays).toEqual(merchant.inbox)
    expect(toSelf[0]!.relays.sort()).toEqual([...buyer.inbox].sort())
    expectSealedAndWrapped(toSeller[0]!, buyer, merchant)
    expectSealedAndWrapped(toSelf[0]!, buyer, buyer)
    expect(toSeller[0]!.rumor).toEqual(stripRumor(rumor))
    expect(toSelf[0]!.rumor).toEqual(toSeller[0]!.rumor)
    expect(otherRelays()).toEqual([])
  })

  it("the seller's inbox refusing a checkout order: a staged-order error, the order left unsent, no own copy", async () => {
    const session = signIn(buyer)
    world.net().refuse(merchant.inbox[0]!, "blocked: test")
    const { rumor, orderLifecycle } = checkoutOrder("order-checkout-refused")
    const error = await publishBuyerOrderMessage(
      rumor,
      merchant.pubkey,
      { kind: "signed_in", pubkey: buyer.pubkey, signer: session },
      {
        accountPubkey: buyer.pubkey,
        authenticatedPubkey: buyer.pubkey,
        orderLifecycle,
      }
    ).then(
      () => null,
      (cause: unknown) => cause
    )
    expect(error).toBeInstanceOf(BuyerOrderPublishError)
    expect((error as BuyerOrderPublishError).phase).toBe("write_started")
    expect((error as BuyerOrderPublishError).message).toBe(
      `Could not publish to the required exclusive relay set. Attempted: ${merchant.inbox[0]}. ACKed: none. Failed: ${merchant.inbox[0]} (Relay rejected the event).`
    )
    expect(wrapsTo(buyer)).toEqual([])
    const saved = await getOrderLifecycle("order-checkout-refused")
    expect(saved?.orderDeliveryStatus).not.toBe("sent")
    // The wrap the seller's relay refused is the one kept for a retry.
    expect(saved?.orderRelayDelivery?.signedRecipientWrap.id).toBe(
      wrapsTo(merchant)[0]!.wrap.id
    )
  })
})
