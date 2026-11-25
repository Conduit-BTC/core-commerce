/**
 * Known issues batch 8 (item 1): the shipping deletion write
 * (`platform-web/storage-dexie/product-tombstone-repository.ts`) checked that
 * the stored rows had not changed since it read them by comparing them as
 * JSON text with the rows it had re-verified. Re-verification copies the
 * signed event with its properties in a fixed order, so a row stored with
 * another order (for example a relay's order) never matched: every later
 * write for that shipping option failed with "changed during read", and a
 * newer withdrawal could not be kept. Rows are now compared by value.
 *
 * Dexie on in-memory IndexedDB, ordinary signed deletions. No relay.
 */
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test"
import { IDBKeyRange, indexedDB } from "fake-indexeddb"
import { finalizeEvent, getPublicKey } from "nostr-tools"
import { ConduitDB } from "../packages/core/src/db"
import { db } from "../packages/core/src/platform-web/storage-dexie/database"
import { rememberPublishedShippingEvidence } from "../packages/core/src/engine/catalog/shipping"
import type { CachedProductTombstone } from "../packages/core/src/protocol/catalog"

const key = new Uint8Array(32).fill(7)
const seller = getPublicKey(key)
const address = `30406:${seller}:ship-standard`
const rowId = `shipping:a:${address}`
const testDb = new ConduitDB(`shipping-tombstone-${crypto.randomUUID()}`, {
  indexedDB,
  IDBKeyRange,
})
const originalTombstones = db.productTombstones
let restoreTransaction: () => void

beforeAll(async () => {
  await testDb.open()
  db.productTombstones = testDb.productTombstones
  const transaction = spyOn(db, "transaction").mockImplementation(
    testDb.transaction.bind(testDb) as typeof db.transaction
  )
  restoreTransaction = () => transaction.mockRestore()
})

afterAll(async () => {
  restoreTransaction()
  db.productTombstones = originalTombstones
  await testDb.delete()
})

const withdrawal = (createdAt: number) =>
  finalizeEvent(
    {
      kind: 5,
      created_at: createdAt,
      content: "",
      tags: [["a", address]],
    },
    key
  )

test("a stored row whose signed event has another property order does not block a newer withdrawal", async () => {
  const first = withdrawal(100)
  // A relay's property order, not the order re-verification produces.
  const relayOrder = {
    id: first.id,
    pubkey: first.pubkey,
    created_at: first.created_at,
    kind: first.kind,
    tags: first.tags,
    content: first.content,
    sig: first.sig,
  }
  const stored: CachedProductTombstone = {
    id: rowId,
    pubkey: seller,
    addressId: address,
    deletedAt: 100,
    deletionEventId: first.id,
    signedEvent: relayOrder,
    sourceRelayUrls: [],
    observedLocally: false,
    cachedAt: 1,
  }
  await testDb.productTombstones.put(stored)

  const newer = withdrawal(200)
  await rememberPublishedShippingEvidence(newer)

  const row = await testDb.productTombstones.get(rowId)
  expect(row?.deletionEventId).toBe(newer.id)
  expect(row?.deletedAt).toBe(200)
})

test("a row that really changed between the read and the write is still refused", async () => {
  await testDb.productTombstones.clear()
  const first = withdrawal(300)
  const stored: CachedProductTombstone = {
    id: rowId,
    pubkey: seller,
    addressId: address,
    deletedAt: 300,
    deletionEventId: first.id,
    signedEvent: JSON.parse(JSON.stringify(first)),
    sourceRelayUrls: [],
    observedLocally: false,
    cachedAt: 1,
  }
  await testDb.productTombstones.put(stored)
  const table = testDb.productTombstones
  const read = table.bulkGet.bind(table)
  // Another tab rewrites the row right after this write's first read.
  const bulkGet = spyOn(table, "bulkGet").mockImplementationOnce((async (
    keys: string[]
  ) => {
    const rows = await read(keys)
    await table.put({ ...stored, sourceRelayUrls: ["wss://other.example"] })
    return rows
  }) as typeof table.bulkGet)

  await expect(
    rememberPublishedShippingEvidence(withdrawal(400))
  ).rejects.toThrow("could not be retained")
  bulkGet.mockRestore()
  expect((await table.get(rowId))?.deletedAt).toBe(300)

  // Asked again with nothing changing underneath, it is kept.
  await rememberPublishedShippingEvidence(withdrawal(400))
  expect((await table.get(rowId))?.deletedAt).toBe(400)
})
