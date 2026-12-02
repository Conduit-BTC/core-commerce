/**
 * Known issues batch 3: one malformed line in the stored cart hid the whole
 * cart (the tab fell back to an empty, memory-only cart). Now only that line
 * is left out, of the cart and so of checkout, and it stays stored as it was.
 *
 * Known issues batch 33 (owner decision D9): the line no longer just
 * disappears. The cart counts the lines it set aside and says so ("One item
 * couldn't be loaded and was set aside.").
 *
 * The real cart repository runs over the real Dexie schema on in-memory
 * IndexedDB, with a minimal window so it takes its persistent path.
 */
import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test"
import { indexedDB, IDBKeyRange } from "fake-indexeddb"
import { db } from "../packages/core/src/platform-web/storage-dexie/database"
import { ConduitDB } from "../packages/core/src/db"
import {
  CART_RECORD_ID,
  CART_RECORD_VERSION,
  takeId,
} from "../packages/core/src/protocol/cart/cart-repository-rules"
import { groupCartPurchases } from "../packages/core/src/protocol/cart/cart-model"
import {
  getCartRepositorySnapshot,
  mutateCartWithFactory,
} from "../packages/core/src/platform-web/storage-dexie/shopping-cart-repository"
import { getSetAsideCartNotice } from "../templates/shop/src/lib/cart-readiness"

const testDb = new ConduitDB(`cart-unreadable-line-${crypto.randomUUID()}`, {
  indexedDB,
  IDBKeyRange,
})
const originalTable = db.shoppingCarts
const globals = globalThis as Record<string, unknown>
let restoreTransaction: () => void

const merchant = "b".repeat(64)
const goodLine = {
  id: "line:1",
  item: {
    productId: `30402:${merchant}:mug`,
    merchantPubkey: merchant,
    title: "Mug",
    price: 100,
    currency: "SATS",
    quantity: 2,
  },
  batches: [{ id: "batch:2", quantity: 2 }],
}
// A line this build cannot read: no quantity batches.
const brokenLine = {
  id: "line:3",
  item: { productId: `30402:${merchant}:cup`, title: "Cup" },
  batches: [],
}

beforeAll(async () => {
  await testDb.open()
  ;(db as unknown as Record<string, unknown>).shoppingCarts =
    testDb.shoppingCarts
  const transaction = spyOn(db, "transaction").mockImplementation(
    testDb.transaction.bind(testDb)
  )
  restoreTransaction = () => transaction.mockRestore()
  const storage = new Map<string, string>()
  globals.window = {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
    addEventListener() {},
  }
  globals.document = { addEventListener() {}, visibilityState: "visible" }
  await testDb.shoppingCarts.put({
    id: CART_RECORD_ID,
    version: CART_RECORD_VERSION,
    revision: 1,
    nextSequence: 10,
    lines: [goodLine, brokenLine],
    migratedAt: 1,
    updatedAt: 1,
  })
})

afterAll(async () => {
  delete globals.window
  delete globals.document
  restoreTransaction()
  ;(db as unknown as Record<string, unknown>).shoppingCarts = originalTable
  await testDb.delete()
})

describe("a stored cart with one line this build cannot read", () => {
  it("shows the other lines, from storage, and leaves the bad one out of checkout", async () => {
    // A no-op edit waits for the cart to load.
    await mutateCartWithFactory(() => () => false)
    const snapshot = getCartRepositorySnapshot()
    expect(snapshot.persistenceMode).toBe("persistent")
    expect(snapshot.items).toMatchObject([
      { title: "Mug", quantity: 2, cartLineId: "line:1" },
    ])
    expect(
      groupCartPurchases(snapshot.items).flatMap((purchase) =>
        purchase.items.map((item) => item.title)
      )
    ).toEqual(["Mug"])
  })

  it("an edit to the cart keeps the bad line stored as it was", async () => {
    await mutateCartWithFactory(() => (record) => {
      const line = record.lines.find((entry) => entry.id === "line:1")!
      line.batches.push({ id: takeId(record, "batch"), quantity: 1 })
      return true
    })
    expect(getCartRepositorySnapshot().items).toMatchObject([
      { title: "Mug", quantity: 3 },
    ])
    const stored = await testDb.shoppingCarts.get(CART_RECORD_ID)
    expect(stored?.lines).toHaveLength(2)
    expect(stored?.lines[1]).toEqual(brokenLine)
  })

  it("counts the line it set aside, and the cart says so", async () => {
    expect(getCartRepositorySnapshot().unreadableLineCount).toBe(1)
    expect(getSetAsideCartNotice(1)).toBe(
      "One item couldn't be loaded and was set aside."
    )
    expect(getSetAsideCartNotice(3)).toBe(
      "3 items couldn't be loaded and were set aside."
    )
    expect(getSetAsideCartNotice(0)).toBeNull()
  })
})
