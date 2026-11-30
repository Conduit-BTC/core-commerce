/**
 * Known issues batch 7 (item 3): retrying a saved order delivery took the
 * lease and counted a retry before it checked whether any saved relay could
 * still be used (`engine/runtime/order-relay-delivery.ts`). With none left it
 * attempted nothing, yet the order showed one more retry, and the buyer was
 * told "No merchant relay acknowledged the saved order yet". The retry now
 * checks first; with no usable relay it leaves the saved order untouched and
 * says why.
 *
 * Known issues batch 23 (Devin's review of batch 7): when every relay left
 * was blocked by the buyer's relay settings or retired, the check was
 * skipped and the buyer was again told to retry later. It says why now too.
 *
 * In-memory order repository, injected publisher; nothing is published.
 */
import { expect, test } from "bun:test"
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools"
import type { OrderLifecycle } from "../packages/core/src/db"
import type { OrderRelayDeliveryRepository } from "../packages/core/src/engine/ports/order-relay-delivery-repository"
import { retryOrderRelayDelivery } from "../packages/core/src/engine/runtime/order-relay-delivery"
import { mergeInboxDeclarationEvidenceInMemory } from "../packages/core/src/engine/messaging/private-message-retained-evidence"
import { admitPublicEvent } from "../packages/core/src/platform-web/relay/public-event-verification"

const merchantKey = generateSecretKey()
const merchant = getPublicKey(merchantKey)
const buyer = getPublicKey(generateSecretKey())
const relay = "wss://relay.conduit.market"
const now = 1_700_000_000_000

function savedOrder(
  authority = {
    eventId: "e".repeat(64),
    eventCreatedAt: Math.floor(now / 1000) - 60,
  }
): OrderLifecycle {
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
        ...authority,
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

function memoryRepository(record: OrderLifecycle) {
  let stored = structuredClone(record)
  let writes = 0
  const repository: OrderRelayDeliveryRepository = {
    get: async () => structuredClone(stored),
    list: async () => [structuredClone(stored)],
    update: async (_orderId, updater) => {
      writes += 1
      stored = updater(structuredClone(stored))
      return structuredClone(stored)
    },
  }
  return {
    repository,
    read: () => structuredClone(stored),
    writes: () => writes,
  }
}

test("a retry with no usable relay takes no lease, counts no retry and says why", async () => {
  const saved = memoryRepository(savedOrder())
  let publishes = 0

  await expect(
    retryOrderRelayDelivery("order-1", buyer, {
      repository: saved.repository,
      now: () => now,
      leaseOwner: "this-tab",
      publisher: async () => {
        publishes += 1
        return "acked"
      },
      accountNetworkLocalStateRepository: { get: async () => undefined },
      // No retained seller inbox list admits the saved relay.
      inboxDeclarationEvidenceRepository: { get: async () => undefined },
    })
  ).rejects.toThrow(
    "Nothing was sent: none of the relays this order was saved for can be used now."
  )

  expect(publishes).toBe(0)
  expect(saved.writes()).toBe(0)
  const delivery = saved.read().orderRelayDelivery!
  expect(delivery.retryCount).toBe(0)
  expect(delivery.deliveryLeaseOwner).toBeUndefined()
  expect(delivery.relayDelivery[0]!.attemptCount).toBe(1)
})

test("known issues 23: a retry whose relays left are all blocked by relay settings says why, and takes no lease (was: 'retry later')", async () => {
  const order = savedOrder()
  order.orderRelayDelivery!.relayDelivery[0]!.status = "policy_blocked"
  const saved = memoryRepository(order)
  let publishes = 0

  await expect(
    retryOrderRelayDelivery("order-1", buyer, {
      repository: saved.repository,
      now: () => now,
      leaseOwner: "this-tab",
      publisher: async () => {
        publishes += 1
        return "acked"
      },
      accountNetworkLocalStateRepository: { get: async () => undefined },
      inboxDeclarationEvidenceRepository: { get: async () => undefined },
    })
  ).rejects.toThrow(
    "Nothing was sent: none of the relays this order was saved for can be used now."
  )
  expect(publishes).toBe(0)
  expect(saved.read().orderRelayDelivery!.deliveryLeaseOwner).toBeUndefined()
})

test("a retry with a usable relay still takes the lease, counts the retry and sends", async () => {
  // The seller's signed inbox list naming the saved relay, as a read keeps it.
  const admission = await admitPublicEvent(
    JSON.parse(
      JSON.stringify(
        finalizeEvent(
          {
            kind: 10_050,
            created_at: Math.floor(now / 1000) - 60,
            tags: [["relay", relay]],
            content: "",
          },
          merchantKey
        )
      )
    )
  )
  if (admission.status !== "verified") throw new Error("Fixture not admitted")
  const declaration = admission.event
  const evidence = mergeInboxDeclarationEvidenceInMemory(
    { pubkey: merchant, signedEvent: declaration, observedAt: now },
    () => now
  )
  const saved = memoryRepository(
    savedOrder({
      eventId: declaration.id,
      eventCreatedAt: declaration.created_at,
    })
  )
  const published: string[] = []

  const result = await retryOrderRelayDelivery("order-1", buyer, {
    repository: saved.repository,
    now: () => now,
    leaseOwner: "this-tab",
    publisher: async ({ relayUrl }) => {
      published.push(relayUrl)
      return "acked"
    },
    accountNetworkLocalStateRepository: { get: async () => undefined },
    inboxDeclarationEvidenceRepository: { get: async () => evidence },
  })

  expect(published).toEqual([relay])
  expect(result?.orderDeliveryStatus).toBe("sent")
  const delivery = saved.read().orderRelayDelivery!
  expect(delivery.retryCount).toBe(1)
  expect(delivery.deliveryLeaseOwner).toBeUndefined()
  expect(delivery.relayDelivery[0]!.status).toBe("acked")
})
