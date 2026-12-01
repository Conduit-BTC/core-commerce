/**
 * Listing delivery runs its relay pairs concurrently
 * (`engine/merchant/product-listing-delivery.ts`). When one pair fails, the
 * job must still wait for the others before it reports and releases its
 * lock: otherwise a pair keeps publishing and writing its outcome after the
 * caller saw the error, and a second run can publish the same pair again.
 * In-memory outbox, injected publisher; nothing is published.
 */
import { expect, test } from "bun:test"
import type { ProductListingDeliveryJob } from "../packages/core/src/db"
import type { ProductListingOutboxRepository } from "../packages/core/src/engine/ports/product-listing-outbox-repository"
import {
  deliverProductListingJob,
  prepareProductListingDeliveryJob,
  type ProductListingRelayPublisher,
} from "../packages/core/src/engine/merchant/product-listing-delivery"
import { startedDeliveryAttempt } from "../packages/core/src/protocol/catalog/product-listing-delivery-job"
import type { SignedPublicNostrEvent } from "../packages/core/src/protocol/kernel"
import { listing, merchant } from "./support/merchant-inventory-fixture"

// Two of the configured app write relays (scripts/support/configure_core.ts).
const healthyRelay = "wss://relay.conduit.market"
const failingRelay = "wss://relay.ditto.pub"

function memoryOutbox(job: ProductListingDeliveryJob, log: string[]) {
  let stored = structuredClone(job)
  const repository: ProductListingOutboxRepository = {
    add: async () => {},
    get: async () => structuredClone(stored),
    listUndelivered: async () => [structuredClone(stored)],
    claimReplayAttempt: async (_id, eventId, relayUrl, timestamp) => {
      // The failing pair's storage write throws.
      if (relayUrl === failingRelay) throw new Error("storage write failed")
      stored = startedDeliveryAttempt(stored, eventId, relayUrl, timestamp)
      return structuredClone(stored)
    },
    update: async (_id, updater) => {
      const before = stored.relayDelivery.map((pair) => pair.status)
      stored = updater(structuredClone(stored))
      stored.relayDelivery.forEach((pair, index) => {
        if (pair.status !== before[index]) {
          log.push(`${pair.relayUrl} ${pair.status}`)
        }
      })
      return structuredClone(stored)
    },
  }
  return { repository, read: () => structuredClone(stored) }
}

test("one failing relay pair waits for the others before the job reports and releases", async () => {
  const job = prepareProductListingDeliveryJob({
    merchantPubkey: merchant,
    signedEvents: [listing("widget")],
    relayTargets: [healthyRelay, failingRelay].map((relayUrl) => ({
      relayUrl,
      ownerSelected: false,
      appRelay: true,
    })),
  })
  const log: string[] = []
  const outbox = memoryOutbox(job, log)
  let finishPublish!: () => void
  let publishStarted!: () => void
  const started = new Promise<void>((resolve) => (publishStarted = resolve))
  let publishCalls = 0
  const publisher: ProductListingRelayPublisher = async ({ relayUrl }) => {
    publishCalls += 1
    log.push(`publish ${relayUrl}`)
    publishStarted()
    await new Promise<void>((resolve) => (finishPublish = resolve))
    return { status: "acked" }
  }
  const options = {
    repository: outbox.repository,
    accountNetworkLocalStateRepository: { get: async () => undefined },
    ownerRelayListEvidenceRepository: { get: async () => undefined },
    // The listing is the device's current revision.
    readCurrentListingRevision: async (event: SignedPublicNostrEvent) => ({
      eventId: event.id,
      eventCreatedAt: event.created_at,
      deletionCreatedAt: -1,
      exactEventDeleted: false,
    }),
  }

  const run = deliverProductListingJob(job.id, publisher, options).then(
    () => log.push("job resolved"),
    (error: Error) => log.push(`job rejected: ${error.message}`)
  )
  await started
  // Let the failing pair throw and anything it triggers run.
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve()
  await new Promise((resolve) => setTimeout(resolve, 10))

  // The job has not reported while a pair is still publishing, and its lock
  // is still held: a second run publishes nothing more.
  expect(log).toEqual([`publish ${healthyRelay}`])
  const second = deliverProductListingJob(job.id, publisher, options).catch(
    () => {}
  )
  await new Promise((resolve) => setTimeout(resolve, 10))
  expect(publishCalls).toBe(1)

  finishPublish()
  await run
  await second
  // The healthy pair's outcome is written before the job reports the failure.
  expect(log).toEqual([
    `publish ${healthyRelay}`,
    `${healthyRelay} acked`,
    "job rejected: storage write failed",
  ])
  const pairs = outbox.read().relayDelivery
  expect(pairs.find((pair) => pair.relayUrl === healthyRelay)?.status).toBe(
    "acked"
  )
  // The failing pair stays retryable.
  expect(pairs.find((pair) => pair.relayUrl === failingRelay)?.status).toBe(
    "pending"
  )
  expect(publishCalls).toBe(1)
})
