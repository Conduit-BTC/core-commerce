/**
 * The Products page's "Check safe repair"
 * (`engine/merchant/product-staged-repair.ts`): an unattempted listing-only
 * stage is retired once a newer delivered, acknowledged revision is the
 * selected one. The merchant key is compared the way the saved job and the
 * storage step hold it (trimmed, lowercase hex). Real Dexie schema over
 * in-memory IndexedDB; no relay.
 */
import { afterAll, beforeAll, expect, test } from "bun:test"
import { prepareProductListingDeliveryJob } from "../packages/core/src/engine/merchant/product-listing-delivery"
import { repairSupersededStagedProductWrite } from "../packages/core/src/engine/merchant/product-staged-repair"
import {
  coordinate,
  installMerchantInventoryTestDb,
  listing,
  merchant,
} from "./support/merchant-inventory-fixture"

const testDb = installMerchantInventoryTestDb([
  "productListingOutbox",
  "productDeletionOutbox",
  "localProductWriteIntents",
  "localProductWriteFrontiers",
  "products",
])

// The stock and product-write locks are Web Locks, and pending stock
// deliveries live in localStorage; bun has neither.
const globals = globalThis as unknown as {
  navigator: { locks?: unknown }
  localStorage?: unknown
}
const originalLocks = Object.getOwnPropertyDescriptor(
  globals.navigator,
  "locks"
)
beforeAll(() => {
  Object.defineProperty(globals.navigator, "locks", {
    configurable: true,
    value: {
      request: async (name: string, callback: (lock: object) => unknown) =>
        callback({ name }),
    },
  })
  const items = new Map<string, string>()
  globals.localStorage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
    removeItem: (key: string) => items.delete(key),
  }
})
afterAll(() => {
  if (originalLocks) {
    Object.defineProperty(globals.navigator, "locks", originalLocks)
  } else delete globals.navigator.locks
  delete globals.localStorage
})

const relayTargets = [
  {
    relayUrl: "wss://relay.conduit.market",
    ownerSelected: false,
    appRelay: true,
  },
]

test("a listing-only stage superseded by a delivered newer revision is retired, whatever the key's case and spacing", async () => {
  const older = listing("widget", { createdAt: 1_700_000_000 })
  const newer = listing("widget", { createdAt: 1_700_000_100 })
  // The stuck stage: signed, saved, never armed or attempted.
  const staged = prepareProductListingDeliveryJob({
    merchantPubkey: merchant,
    signedEvents: [older],
    relayTargets,
    readyForDelivery: false,
  })
  // The newer revision, delivered and acknowledged by a relay.
  const delivered = prepareProductListingDeliveryJob({
    merchantPubkey: merchant,
    signedEvents: [newer],
    relayTargets,
  })
  delivered.state = "delivered"
  delivered.relayDelivery = delivered.relayDelivery.map((pair) => ({
    ...pair,
    status: "acked",
    attemptCount: 1,
    acknowledgedAt: 1_700_000_200,
  }))
  await testDb.productListingOutbox.bulkPut([staged, delivered])
  // The newer revision is the one the local catalog selected.
  await testDb.products.put({
    id: coordinate("widget"),
    pubkey: merchant,
    eventId: newer.id,
    eventCreatedAt: newer.created_at,
  } as never)

  await repairSupersededStagedProductWrite({
    merchantPubkey: ` ${merchant.toUpperCase()} `,
    listingJobId: staged.id,
  })

  expect((await testDb.productListingOutbox.get(staged.id))?.state).toBe(
    "superseded_unpublished"
  )
  expect((await testDb.productListingOutbox.get(delivered.id))?.state).toBe(
    "delivered"
  )
})
