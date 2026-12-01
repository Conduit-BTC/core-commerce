/**
 * Known issues batch 11 (item 1): since batch 10 a live ("delivered")
 * listing retries the relay pairs that missed it, but every 30 s with no cap
 * (`engine/merchant/product-listing-delivery.ts`), so a relay that stayed
 * down was tried for every live listing on every pass, and a relay the
 * account no longer writes to kept the job due. Each missed pair now waits a
 * doubling delay (30 s, 1 min, 2 min, ... at most 30 min, as the deletion
 * outbox does) and is settled after 10 attempts; it keeps its timed-out
 * status, so the listing still reads as not delivered to that relay. A relay
 * that is no longer allowed never makes the job due.
 *
 * The real Dexie outbox on in-memory IndexedDB; injected clock and
 * publisher, nothing is published.
 */
import { expect, test } from "bun:test"
import { emptyAccountNetworkLocalState } from "../packages/core/src/internal"
import {
  deliverProductListingJob,
  getPendingProductListingDeliveries,
  getProductListingDelivery,
  persistProductListingDelivery,
  type ProductListingDeliveryOptions,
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
const liveRelay = "wss://relay.conduit.market"
const downRelay = "wss://relay.ditto.pub"
const WORKER_PASS_MS = 15_000

/** A listing family on both relays, the device's current revision. */
async function stageListing() {
  const event = listing("widget", { createdAt: 100 })
  const job = await persistProductListingDelivery({
    merchantPubkey: merchant,
    signedEvents: [event],
    relayTargets: [liveRelay, downRelay].map((relayUrl) => ({
      relayUrl,
      ownerSelected: false,
      appRelay: true,
    })),
  })
  await testDb.localProductWriteFrontiers.put({
    id: coordinate("widget"),
    merchantPubkey: merchant,
    eventId: event.id,
    eventCreatedAt: 100,
    intentId: "local-write",
  })
  return job
}

function downRelayPublisher(published: string[]): ProductListingRelayPublisher {
  return async ({ relayUrl }) => {
    published.push(relayUrl)
    return { status: relayUrl === downRelay ? "timed_out" : "acked" }
  }
}

const dueIds = async (options: ProductListingDeliveryOptions) =>
  (await getPendingProductListingDeliveries({ ...options, dueOnly: true })).map(
    (job) => job.id
  )

test("a relay that stays down is retried with a doubling delay, then settled", async () => {
  const job = await stageListing()
  let clock = 1_800_000_000_000
  const published: string[] = []
  const publisher = downRelayPublisher(published)
  const options = {
    accountNetworkLocalStateRepository: { get: async () => undefined },
    ownerRelayListEvidenceRepository: { get: async () => undefined },
    now: () => clock,
  }

  const first = await deliverProductListingJob(job.id, publisher, options)
  expect(first.state).toBe("delivered")

  // The worker's passes, until nothing is pending (bounded: before the fix
  // the pair never settled).
  const gaps: number[] = []
  let lastAttemptAt = clock
  for (let pass = 0; pass < 1_000; pass += 1) {
    if ((await getPendingProductListingDeliveries(options)).length === 0) break
    clock += WORKER_PASS_MS
    if ((await dueIds(options)).length === 0) continue
    gaps.push(clock - lastAttemptAt)
    lastAttemptAt = clock
    await deliverProductListingJob(job.id, publisher, options)
  }

  expect(gaps).toEqual([
    30_000, 60_000, 120_000, 240_000, 480_000, 960_000, 1_800_000, 1_800_000,
    1_800_000,
  ])
  expect(published.filter((url) => url === downRelay)).toHaveLength(10)
  expect(published.filter((url) => url === liveRelay)).toHaveLength(1)
  const settled = await getProductListingDelivery(job.id)
  expect(settled?.state).toBe("delivered")
  // Still shown as not delivered to the relay that missed it.
  expect(
    settled?.relayDelivery.map(({ relayUrl, status }) => [relayUrl, status])
  ).toEqual([
    [liveRelay, "acked"],
    [downRelay, "timed_out"],
  ])
  expect(settled?.nextRetryAt).toBeUndefined()
  clock += 24 * 60 * 60_000
  expect(await dueIds(options)).toEqual([])
})

test("a relay the account no longer writes to never makes the live listing due", async () => {
  const job = await stageListing()
  let clock = 1_800_000_000_000
  const network = emptyAccountNetworkLocalState(merchant)
  const options = {
    accountNetworkLocalStateRepository: { get: async () => network },
    ownerRelayListEvidenceRepository: { get: async () => undefined },
    now: () => clock,
  }
  await deliverProductListingJob(job.id, downRelayPublisher([]), options)

  // The merchant stops writing to the relay that missed the listing.
  network.exclusions = [
    {
      relayUrl: downRelay,
      committedAt: 1,
      relayListFrontier: { eventId: null, createdAt: null },
      inboxDeclarationFrontier: { eventId: null, createdAt: null },
    },
  ]
  clock += 24 * 60 * 60_000
  expect(await dueIds(options)).toEqual([])
  // The pair is kept, so allowing the relay again resumes it.
  expect(
    (await getPendingProductListingDeliveries(options)).map(({ id }) => id)
  ).toEqual([job.id])
  network.exclusions = []
  expect(await dueIds(options)).toEqual([job.id])
})
