/**
 * Known issues batch 8 (item 2): listing delivery checked that a listing was
 * still the device's current revision of its product only inside Dexie's
 * `claimReplayAttempt` (`platform-web/storage-dexie/product-listing-outbox-repository.ts`).
 * An injected outbox repository without that method went straight to
 * `update` and published an edited or deleted listing's older revision. The
 * check now runs in `engine/merchant/product-listing-delivery.ts` for every
 * repository; Dexie's claim still repeats it atomically.
 *
 * An in-memory outbox with no `claimReplayAttempt`; the product's local
 * revision comes from the real Dexie tables on in-memory IndexedDB, through
 * the default reader. Injected publisher; nothing is published.
 */
import { expect, test } from "bun:test"
import type { ProductListingDeliveryJob } from "../packages/core/src/db"
import type { ProductListingOutboxRepository } from "../packages/core/src/engine/ports/product-listing-outbox-repository"
import {
  deliverProductListingJob,
  prepareProductListingDeliveryJob,
  type ProductListingRelayPublisher,
} from "../packages/core/src/engine/merchant/product-listing-delivery"
import {
  coordinate,
  installMerchantInventoryTestDb,
  listing,
  merchant,
} from "./support/merchant-inventory-fixture"

const testDb = installMerchantInventoryTestDb([
  "products",
  "localProductWriteFrontiers",
])
// A configured app write relay (scripts/support/configure_core.ts).
const relayUrl = "wss://relay.conduit.market"

function outboxWithoutClaim(job: ProductListingDeliveryJob) {
  let stored = structuredClone(job)
  const repository: ProductListingOutboxRepository = {
    add: async () => {},
    get: async () => structuredClone(stored),
    listUndelivered: async () => [structuredClone(stored)],
    update: async (_id, updater) => {
      stored = updater(structuredClone(stored))
      return structuredClone(stored)
    },
  }
  return { repository, read: () => structuredClone(stored) }
}

async function deliverWithLocalRevision(currentEventId: string) {
  const sent = listing("widget", { createdAt: 100 })
  const job = prepareProductListingDeliveryJob({
    merchantPubkey: merchant,
    signedEvents: [sent],
    relayTargets: [{ relayUrl, ownerSelected: false, appRelay: true }],
  })
  await testDb.localProductWriteFrontiers.put({
    id: coordinate("widget"),
    merchantPubkey: merchant,
    eventId: currentEventId === "sent" ? sent.id : currentEventId,
    eventCreatedAt: currentEventId === "sent" ? 100 : 200,
    intentId: "local-write",
  })
  const outbox = outboxWithoutClaim(job)
  const published: string[] = []
  const publisher: ProductListingRelayPublisher = async ({ signedEvent }) => {
    published.push(signedEvent.id)
    return { status: "acked" }
  }
  await deliverProductListingJob(job.id, publisher, {
    repository: outbox.repository,
    accountNetworkLocalStateRepository: { get: async () => undefined },
    ownerRelayListEvidenceRepository: { get: async () => undefined },
  })
  return { sent, published, pair: outbox.read().relayDelivery[0]! }
}

test("an outbox without claimReplayAttempt does not publish a listing the seller has since edited", async () => {
  const newer = listing("widget", { createdAt: 200 })
  const { published, pair } = await deliverWithLocalRevision(newer.id)
  expect(published).toEqual([])
  expect(pair.status).toBe("pending")
  expect(pair.attemptCount).toBe(0)
})

test("the same outbox still publishes the current revision", async () => {
  const { sent, published, pair } = await deliverWithLocalRevision("sent")
  expect(published).toEqual([sent.id])
  expect(pair.status).toBe("acked")
})
