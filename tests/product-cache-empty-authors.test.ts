/**
 * Known issues batch 8 (item 3): reading cached products or product
 * deletions for an empty author list (`engine/catalog/product-cache.ts`)
 * returned every stored row, as if no author list had been given. An empty
 * list now selects nothing. The marketplace reads already answered an empty
 * author list with nothing before reaching the cache; the one reader where an
 * empty list means every author (the progressive relay read in
 * `engine/catalog/commerce.ts`) now asks for every deletion explicitly.
 *
 * Known issues batch 23 (Devin's review of batch 8): deletions kept only in
 * memory (their storage write failed) were still all returned for an empty
 * author list. They follow the same rule now.
 *
 * Dexie on in-memory IndexedDB, ordinary signed listings and deletions.
 * No relay.
 */
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test"
import { IDBKeyRange, indexedDB } from "fake-indexeddb"
import { finalizeEvent, getPublicKey } from "nostr-tools"
import { ConduitDB } from "../packages/core/src/db"
import { db } from "../packages/core/src/platform-web/storage-dexie/database"
import {
  cacheSignedProductDeletionEvent,
  cacheSignedProductListingEvent,
  getCachedProductRecords,
  getLocalProductDeletionTimestamps,
} from "../packages/core/src/engine/catalog/product-cache"

const key = new Uint8Array(32).fill(9)
const author = getPublicKey(key)
const testDb = new ConduitDB(`product-cache-authors-${crypto.randomUUID()}`, {
  indexedDB,
  IDBKeyRange,
})
const originalProducts = db.products
const originalTombstones = db.productTombstones
let restoreTransaction: () => void

beforeAll(async () => {
  await testDb.open()
  db.products = testDb.products
  db.productTombstones = testDb.productTombstones
  const transaction = spyOn(db, "transaction").mockImplementation(
    testDb.transaction.bind(testDb) as typeof db.transaction
  )
  restoreTransaction = () => transaction.mockRestore()
})

afterAll(async () => {
  restoreTransaction()
  db.products = originalProducts
  db.productTombstones = originalTombstones
  await testDb.delete()
})

const listing = (name: string) =>
  finalizeEvent(
    {
      kind: 30402,
      created_at: 10,
      content: "",
      tags: [
        ["d", name],
        ["title", name],
        ["price", "10", "SATS"],
        ["type", "simple", "digital"],
        ["image", "https://images.example/product.png"],
      ],
    },
    key
  )

test("an empty author list reads no cached products and no stored deletions", async () => {
  await cacheSignedProductListingEvent(listing("kept"))
  await cacheSignedProductDeletionEvent(
    finalizeEvent(
      {
        kind: 5,
        created_at: 11,
        content: "",
        tags: [["a", `30402:${author}:gone`]],
      },
      key
    )
  )
  const everything = { includeStale: true, includeMarketHidden: true }

  // The author's own list still reads its rows.
  expect(
    (await getCachedProductRecords(undefined, everything, [author])).map(
      (record) => record.dTag
    )
  ).toEqual(["kept"])
  expect(
    (await getLocalProductDeletionTimestamps(undefined, [author])).byAddressId
      .size
  ).toBe(1)

  expect(await getCachedProductRecords(undefined, everything, [])).toEqual([])
  const none = await getLocalProductDeletionTimestamps(undefined, [])
  expect(none.byAddressId.size).toBe(0)
  expect(none.byEventId.size).toBe(0)
})

test("known issues 23: an empty author list reads no deletion kept only in memory either (was: every one)", async () => {
  const put = spyOn(testDb.productTombstones, "bulkPut").mockImplementation(
    (() => Promise.reject(new Error("The disk is full"))) as never
  )
  try {
    await cacheSignedProductDeletionEvent(
      finalizeEvent(
        {
          kind: 5,
          created_at: 12,
          content: "",
          tags: [["a", `30402:${author}:unsaved`]],
        },
        key
      )
    ).catch(() => {})
  } finally {
    put.mockRestore()
  }
  const mine = await getLocalProductDeletionTimestamps(undefined, [author])
  expect(mine.byAddressId.has(`a:30402:${author}:unsaved`)).toBe(true)

  const none = await getLocalProductDeletionTimestamps(undefined, [])
  expect(none.byAddressId.size).toBe(0)
  expect(none.byEventId.size).toBe(0)
})
