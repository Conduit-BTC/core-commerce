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
  order,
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

test("each product row and the tombstones are read once before the stock transaction", async () => {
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
  const tombstoneQueries = spyOn(testDb.productTombstones, "where")
  let tombstoneQueryCount: number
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
    tombstoneQueryCount = tombstoneQueries.mock.calls.length
    for (const spy of spies) spy.mockRestore()
    tombstoneQueries.mockRestore()
  }

  expect(tombstoneQueryCount).toBe(1)
  expect(reads.sort()).toEqual(
    [
      `outside ${coordinate("gadget")}`,
      `outside ${coordinate("widget")}`,
      `stock transaction ${coordinate("gadget")}`,
      `stock transaction ${coordinate("widget")}`,
    ].sort()
  )
})
