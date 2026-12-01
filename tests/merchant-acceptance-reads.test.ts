/**
 * Known issues batch 11 (item 2): `acceptMerchantOrder`
 * (`engine/merchant/merchant-order-acceptance.ts`) ran the tombstone query
 * once per order item and read each committed product row three times: once
 * to check it, once more through first-use recovery (both outside any
 * transaction) and once in the transaction that reserves stock. It now reads
 * each row and the tombstones once to check them; the stock transaction reads
 * the rows again and still refuses a changed terms baseline. What stock is
 * reserved, and when acceptance refuses, are unchanged.
 *
 * Known issues batch 23 (Devin's review of batch 11): with one tombstone read
 * for the whole order, a deletion a catalog read stored for a later item
 * while acceptance checked the first was missed, and its stock reserved. The
 * stock transaction now reads the merchant's tombstones again and refuses the
 * commit if they changed.
 *
 * The real Dexie schema on in-memory IndexedDB; real signatures, no relay.
 */
import { beforeEach, expect, spyOn, test } from "bun:test"
import Dexie from "dexie"
import {
  acceptMerchantOrder,
  initializeMerchantInventoryProduct,
} from "../packages/core/src/internal"
import { __resetProtectedReadSigner } from "../packages/core/src/engine/account/protected-read-authorization"
import {
  coordinate,
  installMerchantInventoryTestDb,
  listing,
  merchant,
  merchantKey,
  order,
  plain,
  signInMerchant,
} from "./support/merchant-inventory-fixture"

const testDb = installMerchantInventoryTestDb()

beforeEach(() => {
  __resetProtectedReadSigner()
  signInMerchant()
})

async function seed(name: string, stock: number) {
  await initializeMerchantInventoryProduct({
    db: testDb,
    productCoordinate: coordinate(name),
    merchantPubkey: merchant,
    stock,
    signedProductEvent: listing(name, { stock }),
  })
}

/** Where a product row read happens: the stock transaction or outside. */
function readPlace(): string {
  const transaction = Dexie.currentTransaction
  if (!transaction) return "outside"
  return transaction.storeNames.includes("merchantInventoryAcceptedOrders")
    ? "stock transaction"
    : "other transaction"
}

test("each product row and the tombstones are read once before the stock transaction, and again in it", async () => {
  await seed("widget", 5)
  await seed("gadget", 3)
  const table = testDb.merchantInventoryProducts
  const get = table.get.bind(table)
  const bulkGet = table.bulkGet.bind(table)
  const reads: string[] = []
  const spies = [
    spyOn(table, "get").mockImplementation(((key: string) => {
      reads.push(`${readPlace()} ${key}`)
      return get(key)
    }) as never),
    spyOn(table, "bulkGet").mockImplementation(((keys: string[]) => {
      for (const key of keys) reads.push(`${readPlace()} ${key}`)
      return bulkGet(keys)
    }) as never),
  ]
  const where = testDb.productTombstones.where.bind(testDb.productTombstones)
  const tombstoneReads: string[] = []
  const tombstoneQueries = spyOn(
    testDb.productTombstones,
    "where"
  ).mockImplementation(((index: string) => {
    tombstoneReads.push(readPlace())
    return where(index)
  }) as never)
  try {
    const result = await acceptMerchantOrder({
      merchantPubkey: merchant,
      authenticatedPubkey: merchant,
      shouldContinue: () => true,
      order: order("order-1", [
        { name: "widget", quantity: 1 },
        { name: "gadget", quantity: 2 },
      ]),
      products: [],
    })
    // The same stock is reserved.
    expect(result.order.items.map((item) => item.remainingStock)).toEqual([
      4, 1,
    ])
  } finally {
    for (const spy of spies) spy.mockRestore()
    tombstoneQueries.mockRestore()
  }

  expect(tombstoneReads).toEqual(["outside", "stock transaction"])
  expect(reads.sort()).toEqual(
    [
      `outside ${coordinate("gadget")}`,
      `outside ${coordinate("widget")}`,
      `stock transaction ${coordinate("gadget")}`,
      `stock transaction ${coordinate("widget")}`,
    ].sort()
  )
})

test("known issues 23: a deletion stored for a later item while acceptance checks the first refuses the commit; no stock is reserved and no order is accepted (was: both products reserved)", async () => {
  await seed("widget", 5)
  await seed("gadget", 3)
  const address = coordinate("gadget")
  const deletion = plain(
    {
      kind: 5,
      created_at: 1_700_000_500,
      content: "",
      tags: [
        ["a", address],
        ["k", "30402"],
      ],
    },
    merchantKey
  )
  // The check's one tombstone read sees none; a catalog read from another
  // device stores the gadget's deletion right after.
  const table = testDb.productTombstones
  const where = table.where.bind(table)
  let first = true
  const spy = spyOn(table, "where").mockImplementation(((index: string) => {
    const query = where(index)
    if (!first) return query
    first = false
    return {
      equals: (value: string) => ({
        toArray: async () => {
          const rows = await query.equals(value).toArray()
          await table.put({
            id: `a:${address}`,
            pubkey: merchant,
            addressId: address,
            deletedAt: deletion.created_at,
            deletionEventId: deletion.id,
            signedEvent: deletion,
            cachedAt: 1,
          })
          return rows
        },
      }),
    }
  }) as never)
  try {
    await expect(
      acceptMerchantOrder({
        merchantPubkey: merchant,
        authenticatedPubkey: merchant,
        shouldContinue: () => true,
        order: order("order-2", [
          { name: "widget", quantity: 1 },
          { name: "gadget", quantity: 2 },
        ]),
        products: [],
      })
    ).rejects.toThrow("The product changed during acceptance")
  } finally {
    spy.mockRestore()
  }

  expect(
    (
      await testDb.merchantInventoryProducts.bulkGet([
        coordinate("widget"),
        address,
      ])
    ).map((row) => row?.stock)
  ).toEqual([5, 3])
  expect(await testDb.merchantInventoryAcceptedOrders.count()).toBe(0)
})
