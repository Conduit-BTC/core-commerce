/**
 * Known issues batch 10 (item 1): a listing job became "delivered" once one
 * relay had every event (`engine/merchant/product-listing-delivery.ts`), and
 * the pending list only took pending and partial jobs, so a relay that had
 * timed out on the first run was never tried again. The job still shows as
 * delivered (the listing is live) while its other relay pairs are retried
 * until each settles.
 *
 * The real Dexie outbox on in-memory IndexedDB; injected publisher, nothing
 * is published.
 */
import { expect, test } from "bun:test"
import {
  deliverProductListingJob,
  getPendingProductListingDeliveries,
  getProductListingDelivery,
  persistProductListingDelivery,
  type ProductListingRelayPublisher,
} from "../packages/core/src/engine/merchant/product-listing-delivery"
import {
  coordinate,
  installMerchantInventoryTestDb,
  listing,
  merchant,
} from "./support/merchant-inventory-fixture"

const testDb = installMerchantInventoryTestDb([
  "productListingOutbox",
  "products",
  "localProductWriteFrontiers",
])
// Two of the configured app write relays (scripts/support/configure_core.ts).
const fastRelay = "wss://relay.conduit.market"
const slowRelay = "wss://relay.ditto.pub"

test("a relay that timed out is retried after another relay made the listing live", async () => {
  const event = listing("widget", { createdAt: 100 })
  const job = await persistProductListingDelivery({
    merchantPubkey: merchant,
    signedEvents: [event],
    relayTargets: [fastRelay, slowRelay].map((relayUrl) => ({
      relayUrl,
      ownerSelected: false,
      appRelay: true,
    })),
  })
  // The listing is the device's current revision of its product.
  await testDb.localProductWriteFrontiers.put({
    id: coordinate("widget"),
    merchantPubkey: merchant,
    eventId: event.id,
    eventCreatedAt: 100,
    intentId: "local-write",
  })
  let slowRelayUp = false
  const published: string[] = []
  const publisher: ProductListingRelayPublisher = async ({ relayUrl }) => {
    published.push(relayUrl)
    return relayUrl === slowRelay && !slowRelayUp
      ? { status: "timed_out" }
      : { status: "acked" }
  }
  const options = {
    accountNetworkLocalStateRepository: { get: async () => undefined },
    ownerRelayListEvidenceRepository: { get: async () => undefined },
  }

  const first = await deliverProductListingJob(job.id, publisher, options)
  expect(first.state).toBe("delivered")
  expect(
    first.relayDelivery.map(({ relayUrl, status }) => [relayUrl, status])
  ).toEqual([
    [fastRelay, "acked"],
    [slowRelay, "timed_out"],
  ])
  // Still in the pending list, due on the next pass (was: dropped out).
  expect(first.nextRetryAt).toBeNumber()
  const later = () => Date.now() + 60_000
  expect(
    (
      await getPendingProductListingDeliveries({
        ...options,
        dueOnly: true,
        now: later,
      })
    ).map((pending) => pending.id)
  ).toEqual([job.id])

  slowRelayUp = true
  published.length = 0
  // The next pass, once the pair's retry delay has passed.
  const second = await deliverProductListingJob(job.id, publisher, {
    ...options,
    now: later,
  })
  expect(published).toEqual([slowRelay])
  expect(second.state).toBe("delivered")
  expect(second.relayDelivery.map(({ status }) => status)).toEqual([
    "acked",
    "acked",
  ])
  expect(second.nextRetryAt).toBeUndefined()
  expect(await getPendingProductListingDeliveries({ now: later })).toEqual([])
  expect((await getProductListingDelivery(job.id))?.state).toBe("delivered")
})
