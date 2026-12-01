/**
 * Known issues batch 7 (item 2): when product deletion delivery lost its
 * lease while a relay was publishing (`engine/merchant/product-deletion-delivery.ts`),
 * a rejection or timeout from that relay was dropped. The attempt had already
 * been counted and the relay marked pending, so it stayed pending with no
 * outcome, and a scheduled retry skipped the rejection backoff. The outcome
 * of a counted attempt is now kept unless another worker has started a newer
 * attempt on the same relay.
 *
 * In-memory outbox, injected publisher; nothing is published.
 */
import { expect, test } from "bun:test"
import type { ProductDeletionDeliveryJob } from "../packages/core/src/db"
import type { ProductDeletionOutboxRepository } from "../packages/core/src/engine/ports/product-deletion-outbox-repository"
import {
  deliverProductDeletionJob,
  prepareProductDeletionDeliveryJob,
  type ProductDeletionRelayPublisher,
} from "../packages/core/src/engine/merchant/product-deletion-delivery"
import {
  coordinate,
  merchantKey,
  plain,
} from "./support/merchant-inventory-fixture"

// A configured app write relay (scripts/support/configure_core.ts).
const appRelay = "wss://relay.conduit.market"

function memoryOutbox() {
  let stored: ProductDeletionDeliveryJob | undefined
  const repository: ProductDeletionOutboxRepository = {
    add: async (job) => {
      stored = structuredClone(job)
    },
    get: async () => structuredClone(stored),
    listUndelivered: async () => (stored ? [structuredClone(stored)] : []),
    update: async (_id, updater) => {
      stored = updater(structuredClone(stored!))
      return structuredClone(stored)
    },
  }
  return { repository, read: () => structuredClone(stored!) }
}

test("a rejection that arrives after the lease was lost is kept, and the backoff applies", async () => {
  const signedEvent = plain(
    {
      kind: 5,
      created_at: 1_700_000_100,
      content: "",
      tags: [
        ["a", coordinate("widget")],
        ["k", "30402"],
      ],
    },
    merchantKey
  )
  const job = await prepareProductDeletionDeliveryJob({
    signedEvent,
    currentWriteRelayUrls: [],
    currentAppRelayUrls: [appRelay],
    sourceRelayUrls: [],
    canonicalConduitRelayUrl: appRelay,
  })
  const outbox = memoryOutbox()
  await outbox.repository.add(job)

  let clock = 1_000_000
  const leaseMs = 1_000
  const retryDelayMs = 60_000
  let publishes = 0
  const publisher: ProductDeletionRelayPublisher = async () => {
    publishes += 1
    if (publishes === 1) {
      // The relay is slow: the lease runs out and another tab takes it over.
      clock += leaseMs + 1
      await outbox.repository.update(job.id, (current) => ({
        ...current,
        deliveryLeaseOwner: "other-tab",
        deliveryLeaseExpiresAt: clock + leaseMs,
      }))
    }
    return { status: "rejected" }
  }
  const options = {
    repository: outbox.repository,
    now: () => clock,
    retryDelayMs,
    deliveryLeaseMs: leaseMs,
    deliveryLeaseOwner: "this-tab",
    respectRejectionBackoff: true,
    accountNetworkLocalStateRepository: { get: async () => undefined },
    ownerRelayListEvidenceRepository: { get: async () => undefined },
  }

  await deliverProductDeletionJob(job.id, publisher, options)

  expect(publishes).toBe(1)
  const relay = outbox.read().relayDelivery[0]!
  // The counted attempt carries its outcome.
  expect(relay.attemptCount).toBe(1)
  expect(relay.status).toBe("rejected")
  expect(relay.consecutiveRejections).toBe(1)

  // The other tab's lease runs out; a scheduled retry inside the backoff
  // window publishes nothing.
  clock += leaseMs + 1
  await deliverProductDeletionJob(job.id, publisher, options)
  expect(publishes).toBe(1)
  expect(outbox.read().relayDelivery[0]!.attemptCount).toBe(1)
})

test("a late outcome never overwrites a newer attempt another tab started", async () => {
  const signedEvent = plain(
    {
      kind: 5,
      created_at: 1_700_000_200,
      content: "",
      tags: [
        ["a", coordinate("gadget")],
        ["k", "30402"],
      ],
    },
    merchantKey
  )
  const job = await prepareProductDeletionDeliveryJob({
    signedEvent,
    currentWriteRelayUrls: [],
    currentAppRelayUrls: [appRelay],
    sourceRelayUrls: [],
    canonicalConduitRelayUrl: appRelay,
  })
  const outbox = memoryOutbox()
  await outbox.repository.add(job)
  let clock = 1_000_000
  const publisher: ProductDeletionRelayPublisher = async () => {
    // Another tab takes the lease and starts its own attempt on this relay.
    clock += 2_000
    await outbox.repository.update(job.id, (current) => ({
      ...current,
      deliveryLeaseOwner: "other-tab",
      deliveryLeaseExpiresAt: clock + 1_000,
      relayDelivery: current.relayDelivery.map((delivery) => ({
        ...delivery,
        status: "pending",
        attemptCount: delivery.attemptCount + 1,
        lastAttemptAt: clock,
      })),
    }))
    return { status: "rejected" }
  }

  await deliverProductDeletionJob(job.id, publisher, {
    repository: outbox.repository,
    now: () => clock,
    deliveryLeaseMs: 1_000,
    deliveryLeaseOwner: "this-tab",
    accountNetworkLocalStateRepository: { get: async () => undefined },
    ownerRelayListEvidenceRepository: { get: async () => undefined },
  })

  const relay = outbox.read().relayDelivery[0]!
  expect(relay.attemptCount).toBe(2)
  expect(relay.status).toBe("pending")
  expect(relay.consecutiveRejections).toBeUndefined()
})
