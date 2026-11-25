/**
 * Known issues batch 8 (item 5): the saved order's relay delivery repository
 * (`platform-web/storage-dexie/order-relay-delivery-repository.ts`) wrote the
 * row back even when the update changed nothing, so every refused delivery
 * start or retry was a write. And when the buyer's session changed while a
 * delivery was starting, `beginOrderRelayDeliveryAttempt`
 * (`engine/runtime/order-relay-delivery.ts`) said "could not acquire its
 * staged relay plan" instead of saying the session changed. Unchanged rows
 * are no longer written, and the session change has its own message (the
 * one the same function already gave when the session had changed before
 * it started).
 *
 * The real repository on in-memory IndexedDB. Nothing is published.
 */
import { afterEach, expect, spyOn, test } from "bun:test"
import { IDBKeyRange, indexedDB } from "fake-indexeddb"
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools"
import { ConduitDB, type OrderLifecycle } from "../packages/core/src/db"
import { beginOrderRelayDeliveryAttempt } from "../packages/core/src/engine/runtime/order-relay-delivery"
import { createOrderRelayDeliveryRepository } from "../packages/core/src/platform-web/storage-dexie/order-relay-delivery-repository"

const merchant = getPublicKey(generateSecretKey())
const buyer = getPublicKey(generateSecretKey())
const relay = "wss://relay.conduit.market"
const now = 1_700_000_000_000
const databases: ConduitDB[] = []

afterEach(async () => {
  for (const database of databases.splice(0)) await database.delete()
})

function savedOrder(): OrderLifecycle {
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
    orderId: "order-1",
    buyerPubkey: buyer,
    buyerIdentityKind: "signed_in",
    merchantPubkey: merchant,
    orderDeliveryStatus: "pending",
    checkoutRecoveryPending: true,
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

async function savedOrderStore() {
  const database = new ConduitDB(`order-relay-${crypto.randomUUID()}`, {
    indexedDB,
    IDBKeyRange,
  })
  databases.push(database)
  await database.orderLifecycles.put(savedOrder())
  const put = spyOn(database.orderLifecycles, "put")
  return {
    repository: createOrderRelayDeliveryRepository(database),
    put,
    read: () => database.orderLifecycles.get("order-1"),
  }
}

const begin = (
  store: Awaited<ReturnType<typeof savedOrderStore>>,
  input: { buyerPubkey?: string; shouldContinue?: () => boolean } = {}
) =>
  beginOrderRelayDeliveryAttempt(
    {
      orderId: "order-1",
      buyerPubkey: input.buyerPubkey ?? buyer,
      leaseOwner: "this-tab",
      relayUrls: [relay],
      shouldContinue: input.shouldContinue,
    },
    { repository: store.repository, now: () => now }
  )

test("a refused delivery start writes nothing", async () => {
  const store = await savedOrderStore()
  const before = await store.read()

  await expect(
    begin(store, { buyerPubkey: getPublicKey(generateSecretKey()) })
  ).rejects.toThrow("could not acquire its staged relay plan")

  expect(store.put).not.toHaveBeenCalled()
  expect(await store.read()).toEqual(before)

  // The same saved order does start for its own buyer, and that is written.
  const begun = await begin(store)
  expect(begun.generationsByRelay[relay]).toBe(2)
  expect(store.put).toHaveBeenCalledTimes(1)
})

test("a session change while the delivery starts says so and writes nothing", async () => {
  const store = await savedOrderStore()
  let checks = 0
  // Current when the start is asked for; changed by the time the row is read.
  const shouldContinue = () => ++checks === 1

  await expect(begin(store, { shouldContinue })).rejects.toThrow(
    "Order delivery cancelled because the session changed."
  )
  expect(checks).toBe(2)
  expect(store.put).not.toHaveBeenCalled()
})
