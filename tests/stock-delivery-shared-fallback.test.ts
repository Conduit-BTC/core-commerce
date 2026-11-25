/**
 * Known issues batch 7 (item 1): each pending stock delivery store had its
 * own in-memory fallback (`platform-web/storage/product-stock-store.ts`).
 * The Orders screen makes a new set of stores on every mount, and publishing
 * and repair make their own, so when browser storage stopped working a
 * pending stock delivery one of them had seen was invisible to the others,
 * and one that another store had settled could still show up. Every store on
 * the same storage now shares one fallback.
 *
 * In-memory storage that can be made to fail; signed listing, no relay.
 */
import { expect, test } from "bun:test"
import {
  PendingProductStockDeliveryStore,
  ProductStockDecisionStore,
} from "../packages/core/src/platform-web/storage/product-stock-store"
import {
  getOrderStockDecisionKey,
  type OrderStockAdjustment,
} from "../packages/core/src/protocol/catalog/product-stock"
import { listing, merchant } from "./support/merchant-inventory-fixture"

class FlakyStorage implements Storage {
  private readonly items = new Map<string, string>()
  failing = false
  get length() {
    return this.items.size
  }
  clear() {
    this.items.clear()
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null
  }
  getItem(key: string) {
    if (this.failing) throw new Error("storage unavailable")
    return this.items.get(key) ?? null
  }
  setItem(key: string, value: string) {
    if (this.failing) throw new Error("storage unavailable")
    this.items.set(key, value)
  }
  removeItem(key: string) {
    if (this.failing) throw new Error("storage unavailable")
    this.items.delete(key)
  }
}

const orderId = "order-1"
const addressId = `30402:${merchant}:widget`
const adjustment: OrderStockAdjustment = {
  key: getOrderStockDecisionKey(orderId, addressId),
  addressId,
  sourceEventId: "c".repeat(64),
  title: "widget",
  quantity: 1,
  currentStock: 5,
  nextStock: 4,
  shortfall: 0,
}
const signedEvent = listing("widget", { stock: 4 })

test("a pending stock delivery saved by one store is still seen by a new one after storage fails", () => {
  const storage = new FlakyStorage()
  const firstMount = new PendingProductStockDeliveryStore(storage)
  expect(
    firstMount.set(
      merchant,
      { orderId, adjustment, signedEvent },
      { requireDurable: true }
    )
  ).toBe(true)

  storage.failing = true
  // The Orders screen mounts again (or another screen asks) while storage is down.
  const secondMount = new PendingProductStockDeliveryStore(storage)
  expect(
    secondMount
      .getForOrder(merchant, orderId)
      .map((pending) => pending.signedEvent.id)
  ).toEqual([signedEvent.id])
})

test("a pending stock delivery settled by one store is gone for the others after storage fails", () => {
  const storage = new FlakyStorage()
  const orders = new PendingProductStockDeliveryStore(storage)
  const other = new PendingProductStockDeliveryStore(storage)
  expect(
    orders.set(
      merchant,
      { orderId, adjustment, signedEvent },
      { requireDurable: true }
    )
  ).toBe(true)
  expect(other.getForOrder(merchant, orderId)).toHaveLength(1)

  expect(
    orders.delete(merchant, orderId, addressId, { requireDurable: true })
  ).toBe(true)
  storage.failing = true
  expect(other.getForOrder(merchant, orderId)).toEqual([])
})

test("a stock decision read by one store is still seen by a new one after storage fails", () => {
  const storage = new FlakyStorage()
  const firstMount = new ProductStockDecisionStore(storage)
  expect(
    firstMount.set(
      merchant,
      orderId,
      addressId,
      "applied",
      adjustment,
      undefined,
      { requireDurable: true }
    )
  ).toBe(true)

  storage.failing = true
  const secondMount = new ProductStockDecisionStore(storage)
  expect(secondMount.get(merchant, orderId, addressId)?.kind).toBe("applied")
})
