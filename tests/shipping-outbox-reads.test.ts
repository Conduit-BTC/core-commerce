/**
 * Known issues batch 12 (item 2): the shipping outbox snapshot
 * (`platform-web/storage-dexie/product-shipping-outbox-repository.ts`) read
 * each product frontier row twice, once for the frontier list and again
 * inside the current-revision read, and `listPendingIds` loaded the whole
 * outbox, finished jobs included, into one array. Each frontier row is now
 * read once, and only pending jobs are collected (the rows are still read
 * one at a time: no index tells finished jobs apart).
 *
 * The real Dexie tables on in-memory IndexedDB; the verification step is
 * injected so only the reads are under test. Nothing is published.
 */
import { expect, spyOn, test } from "bun:test"
import type { LocalProductShippingJob } from "../packages/core/src/protocol/shipping"
import { createDexieProductShippingOutboxRepository } from "../packages/core/src/platform-web/storage-dexie/product-shipping-outbox-repository"
import {
  coordinate,
  installMerchantInventoryTestDb,
  listing,
  merchant,
  merchantKey,
  plain,
} from "./support/merchant-inventory-fixture"

const testDb = installMerchantInventoryTestDb([
  "localProductShippingOutbox",
  "localProductWriteIntents",
  "localProductWriteFrontiers",
  "productListingOutbox",
  "products",
])
const repository = createDexieProductShippingOutboxRepository({
  verifiedContext: (context) => context,
})
const relay = "wss://relay.conduit.market"

function shippingJob(
  name: string,
  createdAt: number,
  acknowledged: boolean
): LocalProductShippingJob {
  const signedEvent = plain(
    {
      kind: 30406,
      created_at: createdAt,
      content: "",
      tags: [["d", name]],
    },
    merchantKey
  )
  return {
    id: signedEvent.id,
    merchantPubkey: merchant,
    signedEvent,
    relayUrls: [relay],
    acknowledgedRelayUrls: acknowledged ? [relay] : [],
    createdAt,
  }
}

test("the snapshot reads each frontier row once", async () => {
  const shipping = shippingJob("standard", 90, false)
  const events = [
    listing("widget", { createdAt: 100 }),
    listing("gadget", { createdAt: 100 }),
  ]
  const addressIds = [coordinate("widget"), coordinate("gadget")]
  await testDb.localProductShippingOutbox.put(shipping)
  await testDb.localProductWriteIntents.put({
    id: "intent-1",
    merchantPubkey: merchant,
    productAddressIds: addressIds,
    listingJobId: "listing-1",
    shippingEventIds: [shipping.id],
    committedAt: 100,
  })
  await testDb.productListingOutbox.put({
    id: "listing-1",
    merchantPubkey: merchant,
    signedEvents: events,
    relayTargets: [],
    relayDelivery: [],
    state: "pending",
    deliveryAttemptCount: 0,
    createdAt: 100,
    updatedAt: 100,
  })
  for (const [index, event] of events.entries()) {
    await testDb.localProductWriteFrontiers.put({
      id: addressIds[index]!,
      merchantPubkey: merchant,
      eventId: event.id,
      eventCreatedAt: 100,
      intentId: "intent-1",
    })
  }

  const frontiers = testDb.localProductWriteFrontiers
  const get = spyOn(frontiers, "get")
  const bulkGet = spyOn(frontiers, "bulkGet")
  try {
    const context = await repository.getCommitted(shipping.id)
    const rowsRead =
      get.mock.calls.length +
      bulkGet.mock.calls.reduce(
        (total, [keys]) => total + (keys as unknown[]).length,
        0
      )
    expect(rowsRead).toBe(2)
    expect(context?.currentFrontiers.map(({ id }) => id)).toEqual(addressIds)
    expect(context?.currentRevisions).toEqual(
      events.map((event, index) => ({
        addressId: addressIds[index],
        eventId: event.id,
        eventCreatedAt: 100,
        deletionCreatedAt: -1,
        exactEventDeleted: false,
      }))
    )
  } finally {
    get.mockRestore()
    bulkGet.mockRestore()
  }
})

test("pending ids leave finished jobs out of memory, oldest first", async () => {
  const later = shippingJob("later", 300, false)
  const finished = shippingJob("finished", 100, true)
  const earlier = shippingJob("earlier", 200, false)
  await testDb.localProductShippingOutbox.bulkPut([later, finished, earlier])

  const wholeTable = spyOn(testDb.localProductShippingOutbox, "toArray")
  try {
    expect(await repository.listPendingIds()).toEqual([earlier.id, later.id])
    expect(wholeTable).not.toHaveBeenCalled()
  } finally {
    wholeTable.mockRestore()
  }
})
