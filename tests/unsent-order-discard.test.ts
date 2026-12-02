/**
 * Known issues batch 33 (owner decision D8): when Retry on an unsent order
 * finds none of its saved relays usable ("Nothing was sent…"), the shopper
 * may discard the order and order again. Discard removes the order and its
 * staged delivery only when no relay ever accepted it and no payment touched
 * it, so the saved order no longer blocks the same cart ("A saved order must
 * be continued in Orders…").
 *
 * The real repository on in-memory IndexedDB. Nothing is published.
 */
import { afterEach, expect, test } from "bun:test"
import { IDBKeyRange, indexedDB } from "fake-indexeddb"
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools"
import { ConduitDB, type OrderLifecycle } from "../packages/core/src/db"
import {
  discardUnsentOrder,
  retryOrderRelayDelivery,
  UnsentOrderRelaysUnusableError,
} from "../packages/core/src/engine/runtime/order-relay-delivery"
import { findCheckoutOrderRecovery } from "../packages/core/src/engine/shop/checkout-order-attempt"
import { discardUnsentBuyerOrder } from "../packages/core/src/engine/shop/order-tracking/recovery-actions"
import type { BuyerOrderScope } from "../packages/core/src/engine/shop/order-tracking/payment-actions"
import { createOrderRelayDeliveryRepository } from "../packages/core/src/platform-web/storage-dexie/order-relay-delivery-repository"
import {
  listCheckoutOrderAttemptIds,
  rememberCheckoutOrderAttempt,
} from "../packages/core/src/platform-web/storage/checkout-order-attempt-store"

const merchant = getPublicKey(generateSecretKey())
const buyer = getPublicKey(generateSecretKey())
const relay = "wss://relay.conduit.market"
const now = 1_700_000_000_000
const mug = { productId: `30402:${merchant}:mug`, quantity: 1 }
const databases: ConduitDB[] = []

afterEach(async () => {
  for (const database of databases.splice(0)) await database.delete()
})

/** Staged by checkout; the one relay timed out, nothing was paid. */
function unsentOrder(orderId = crypto.randomUUID()): OrderLifecycle {
  const wrap = finalizeEvent(
    {
      kind: 1059,
      created_at: Math.floor(now / 1000),
      tags: [["p", merchant]],
      content: "sealed order",
    },
    generateSecretKey()
  )
  return {
    orderId,
    buyerPubkey: buyer,
    buyerIdentityKind: "signed_in",
    merchantPubkey: merchant,
    checkoutMode: "pay_later",
    items: [{ ...mug, priceAtPurchase: 100, currency: "SATS" }],
    itemSubtotalSats: 100,
    shippingCostSats: 0,
    totalSats: 100,
    totalMsats: 100_000,
    currency: "SATS",
    addressValidity: "not_required",
    shippingZoneEligibility: "not_required",
    orderDeliveryStatus: "pending",
    checkoutRecoveryPending: true,
    invoiceStatus: "not_requested",
    paymentStatus: "not_started",
    proofDeliveryStatus: "not_started",
    zapReceiptStatus: "not_applicable",
    phase: "pending",
    createdAt: now,
    updatedAt: now,
    orderRelayDelivery: {
      rumorId: "f".repeat(64),
      signedRecipientWrap: JSON.parse(JSON.stringify(wrap)),
      route: "declared_inbox",
      routingAuthority: {
        kind: 10_050,
        eventId: "e".repeat(64),
        eventCreatedAt: Math.floor(now / 1000) - 60,
        pubkey: merchant,
        relayUrls: [relay],
      },
      relayDelivery: [
        {
          relayUrl: relay,
          source: "declared",
          status: "timed_out",
          attemptCount: 1,
          attemptGeneration: 1,
        },
      ],
      deliveryAttemptCount: 1,
      deliveryAttemptGeneration: 1,
      retryCount: 0,
      createdAt: now,
      updatedAt: now,
      expiresAt: now + 24 * 60 * 60 * 1000,
    },
  } as unknown as OrderLifecycle
}

async function savedOrders(...orders: OrderLifecycle[]) {
  const database = new ConduitDB(`unsent-discard-${crypto.randomUUID()}`, {
    indexedDB,
    IDBKeyRange,
  })
  databases.push(database)
  await database.open()
  await database.orderLifecycles.bulkPut(orders)
  return { database, repository: createOrderRelayDeliveryRepository(database) }
}

/** Checkout's lookup for a saved order that blocks this cart's purchase. */
function savedOrderForCart(
  repository: ReturnType<typeof createOrderRelayDeliveryRepository>
) {
  return findCheckoutOrderRecovery(
    {
      purchase: { merchantPubkey: merchant, items: [mug] },
      accountPubkey: buyer,
      nowMs: now,
    },
    {
      listAttemptIds: (nowMs) => listCheckoutOrderAttemptIds(null, nowMs),
      listGuestIds: () => [],
      getGuestPubkey: () => null,
      getOrder: repository.get,
      listBuyerOrders: repository.list,
    }
  )
}

test("Retry with no usable relay throws the error that offers Discard", async () => {
  const order = unsentOrder()
  const { repository } = await savedOrders(order)
  const retry = retryOrderRelayDelivery(order.orderId, buyer, {
    repository,
    now: () => now,
    accountNetworkLocalStateRepository: { get: async () => undefined },
    inboxDeclarationEvidenceRepository: { get: async () => undefined },
  })
  await expect(retry).rejects.toBeInstanceOf(UnsentOrderRelaysUnusableError)
  await expect(retry).rejects.toThrow("Nothing was sent:")
})

test("Discard removes the unsent order, its staged delivery and checkout marker, and the cart can be ordered again", async () => {
  const order = unsentOrder()
  const { repository } = await savedOrders(order)
  rememberCheckoutOrderAttempt(order.orderId, now + 60_000, null)
  expect((await savedOrderForCart(repository))?.order.orderId).toBe(
    order.orderId
  )

  let refreshed = 0
  await discardUnsentBuyerOrder({
    orderId: order.orderId,
    buyerPubkey: buyer,
    guestIdentity: null,
    shouldContinueBuyerSession: () => true,
    refreshLifecycles: async () => {
      refreshed += 1
    },
    deps: {
      discardUnsentOrder: (orderId: string, buyerPubkey: string) =>
        discardUnsentOrder(orderId, buyerPubkey, {
          repository,
          now: () => now,
        }),
    },
  } as unknown as BuyerOrderScope)

  expect(await repository.get(order.orderId)).toBeUndefined()
  expect(listCheckoutOrderAttemptIds(null, now)).not.toContain(order.orderId)
  expect(await savedOrderForCart(repository)).toBeNull()
  expect(refreshed).toBe(1)
})

const refused: Array<[string, (order: OrderLifecycle) => void]> = [
  [
    "a relay accepted it",
    (order) => {
      order.orderRelayDelivery!.relayDelivery[0]!.status = "acked"
    },
  ],
  [
    "a relay's acceptance was recorded",
    (order) => {
      order.orderRelayDelivery!.relayDelivery[0]!.acknowledgedAt = now
    },
  ],
  [
    "it was marked sent",
    (order) => {
      order.orderDeliveryStatus = "sent"
    },
  ],
  [
    "a payment started",
    (order) => {
      order.paymentStatus = "paying"
    },
  ],
  [
    "an invoice was requested",
    (order) => {
      order.invoiceStatus = "requesting"
    },
  ],
  [
    "a payment was claimed",
    (order) => {
      order.paymentClaimId = "claim-1"
    },
  ],
  [
    "a send holds it now",
    (order) => {
      order.orderRelayDelivery!.deliveryLeaseOwner = "other-tab"
      order.orderRelayDelivery!.deliveryLeaseExpiresAt = now + 30_000
    },
  ],
  [
    "it belongs to another buyer",
    (order) => {
      order.buyerPubkey = getPublicKey(generateSecretKey())
    },
  ],
]

for (const [reason, change] of refused) {
  test(`Discard is refused, and the order kept, when ${reason}`, async () => {
    const order = unsentOrder()
    change(order)
    const { repository } = await savedOrders(order)
    await expect(
      discardUnsentOrder(order.orderId, buyer, {
        repository,
        now: () => now,
      })
    ).rejects.toThrow("This order can no longer be discarded.")
    expect(await repository.get(order.orderId)).toEqual(order)
  })
}

test("Discard is refused while a payment attempt is saved for the order", async () => {
  const order = unsentOrder()
  const { database, repository } = await savedOrders(order)
  await database.paymentAttempts.put({
    id: order.orderId,
    orderId: order.orderId,
    buyerPubkey: buyer,
    merchantPubkey: merchant,
  } as never)
  await expect(
    discardUnsentOrder(order.orderId, buyer, { repository, now: () => now })
  ).rejects.toThrow("This order can no longer be discarded.")
  expect(await repository.get(order.orderId)).toEqual(order)
})
