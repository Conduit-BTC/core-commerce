/**
 * Known issues batch 8 (item 4): saving cached products
 * (`engine/catalog/product-cache.ts`, `storeCachedProducts`) told the local
 * revision observers about the new revision inside the IndexedDB
 * transaction, before the row was written. An observer that read the row
 * when told found it missing, and if the write then failed it had already
 * been told of a revision that was not stored. Observers are now told once
 * the write has committed; a failed write still reaches them afterwards as
 * failed-save evidence, as before.
 *
 * Dexie on in-memory IndexedDB, an ordinary signed listing. No relay.
 */
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test"
import { IDBKeyRange, indexedDB } from "fake-indexeddb"
import { finalizeEvent, getPublicKey } from "nostr-tools"
import { ConduitDB } from "../packages/core/src/db"
import { db } from "../packages/core/src/platform-web/storage-dexie/database"
import {
  cacheSignedProductListingEvent,
  subscribeLocalProductRevisionChanges,
} from "../packages/core/src/engine/catalog/product-cache"
import type { CachedProduct } from "../packages/core/src/protocol/catalog"

const key = new Uint8Array(32).fill(11)
const author = getPublicKey(key)
const coordinate = `30402:${author}:lamp`
const testDb = new ConduitDB(`product-revision-${crypto.randomUUID()}`, {
  indexedDB,
  IDBKeyRange,
})
const originalProducts = db.products
let restoreTransaction: () => void

beforeAll(async () => {
  await testDb.open()
  db.products = testDb.products
  const transaction = spyOn(db, "transaction").mockImplementation(
    testDb.transaction.bind(testDb) as typeof db.transaction
  )
  restoreTransaction = () => transaction.mockRestore()
})

afterAll(async () => {
  restoreTransaction()
  db.products = originalProducts
  await testDb.delete()
})

test("an observer told of a new revision finds it stored", async () => {
  const event = finalizeEvent(
    {
      kind: 30402,
      created_at: 10,
      content: "",
      tags: [
        ["d", "lamp"],
        ["title", "Lamp"],
        ["price", "10", "SATS"],
        ["type", "simple", "physical"],
        ["image", "https://images.example/lamp.png"],
      ],
    },
    key
  )
  let markReady!: () => void
  const ready = new Promise<void>((resolve) => (markReady = resolve))
  const readsWhenTold: Promise<CachedProduct | undefined>[] = []
  const stop = subscribeLocalProductRevisionChanges(
    [coordinate],
    (snapshot) => {
      if (snapshot.status === "ready") markReady()
      if (snapshot.records.some((record) => record.eventId === event.id))
        readsWhenTold.push(testDb.products.get(coordinate))
    }
  )
  await ready

  await cacheSignedProductListingEvent(event)
  stop()

  expect(readsWhenTold.length).toBeGreaterThan(0)
  expect((await readsWhenTold[0])?.eventId).toBe(event.id)
})
