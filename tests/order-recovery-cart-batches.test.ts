/**
 * Known issues batch 17 (item 2): finishing an accepted order's recovery in
 * Orders consumed whichever cart purchase bought the same things. Pay now
 * keeps the recovery marker after it consumed the purchase, until payment
 * makes progress, so an identical purchase the shopper put in the cart again
 * was consumed in its place.
 *
 * Now checkout saves the batches it captured with the order, and Orders
 * consumes exactly those, and only from the stored cart they came from. A
 * record without them matches by content, as before (T4, T5 in
 * `buyer-order-tracking.scenario.test.ts`).
 *
 * Known issues batch 26 (Devin's review of #60): a purchase from the
 * in-memory cart (after a cart write failed) saved no batches, so Orders
 * matched it by content and took Mugs the order never bought. Its removal
 * from the stored cart now has an id per order, saved with the order: the
 * cleanup after the order and Orders' recovery apply that one removal, and
 * the stored cart records it once applied.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import {
  type BuyerOrderCart,
  type BuyerOrderScope,
} from "../packages/core/src/internal"
import { db } from "../packages/core/src/platform-web/storage-dexie/database"
import { finishAcceptedOrderRecovery } from "../packages/core/src/engine/shop/order-tracking/recovery-actions"
import { groupCartPurchases } from "../packages/core/src/protocol/cart/cart-model"
import {
  getStoredPurchaseBatches,
  takeId,
  type CartLine,
} from "../packages/core/src/protocol/cart/cart-repository-rules"
import type { OrderLifecycle } from "../packages/core/src/protocol/checkout/model"
import { cartRepositoryFixture } from "./support/cart-repository-fixture"

const BUYER = "c".repeat(64)
const MUG_SHOP = "a".repeat(64)
const mugLine = (id: string, batch: string, quantity = 1): CartLine => ({
  id,
  item: {
    productId: `30402:${MUG_SHOP}:mug`,
    merchantPubkey: MUG_SHOP,
    title: "Mug",
    price: 100,
    currency: "SATS",
    quantity,
  },
  batches: [{ id: batch, quantity }],
})

const fixture = cartRepositoryFixture()
const originalLifecycles = db.orderLifecycles
beforeAll(async () => {
  await fixture.install()
  ;(db as unknown as Record<string, unknown>).orderLifecycles =
    fixture.testDb.orderLifecycles
})
afterAll(async () => {
  ;(db as unknown as Record<string, unknown>).orderLifecycles =
    originalLifecycles
  await fixture.uninstall()
})

type Tab = Awaited<ReturnType<typeof fixture.openTab>>

/** The Mug shop's purchase, captured as checkout captures it. */
async function captureMugPurchase(tab: Tab) {
  const purchase = groupCartPurchases(
    tab.getCartRepositorySnapshot().items
  ).find((group) => group.merchantPubkey === MUG_SHOP)!
  return tab.captureCartPurchase(purchase.id, purchase.items)
}

/** An accepted order for `quantity` Mugs whose checkout recovery is still pending. */
async function acceptedOrder(
  checkoutPurchase: OrderLifecycle["checkoutPurchase"],
  quantity = 1
): Promise<OrderLifecycle> {
  const lifecycle = {
    orderId: crypto.randomUUID(),
    buyerPubkey: BUYER,
    merchantPubkey: MUG_SHOP,
    checkoutMode: "external_wallet",
    items: [{ productId: `30402:${MUG_SHOP}:mug`, quantity }],
    orderDeliveryStatus: "sent",
    checkoutRecoveryPending: true,
    checkoutPurchase,
    invoiceStatus: "manual_required",
    paymentStatus: "manual_required",
    phase: "awaiting_payment",
    createdAt: 1,
    updatedAt: 1,
  } as unknown as OrderLifecycle
  await fixture.testDb.orderLifecycles.put(lifecycle)
  return lifecycle
}

/** Orders' "Finish" for that order, with the cart as the tab renders it. */
async function finishInOrders(tab: Tab, lifecycle: OrderLifecycle) {
  const cart: BuyerOrderCart = {
    get items() {
      return tab.getCartRepositorySnapshot().items
    },
    capturePurchase: tab.captureCartPurchase,
    consumePurchase: tab.consumeCartPurchase,
  }
  const scope = {
    buyerPubkey: BUYER,
    lifecycle,
    shouldContinueBuyerSession: () => true,
    refreshLifecycles: async () => {},
  } as unknown as BuyerOrderScope
  await finishAcceptedOrderRecovery(scope, cart)
  const saved = await fixture.testDb.orderLifecycles.get(lifecycle.orderId)
  expect(saved?.checkoutRecoveryPending).toBe(false)
}

/** Put one more Mug in the cart: a new batch, on `lineId` or a new line. */
async function addMug(tab: Tab, lineId?: string) {
  await tab.mutateCartWithFactory(() => (record) => {
    const line = lineId && record.lines.find((entry) => entry.id === lineId)
    if (line) {
      line.batches.push({ id: takeId(record, "batch"), quantity: 1 })
    } else {
      record.lines.push(
        mugLine(takeId(record, "line"), takeId(record, "batch"))
      )
    }
    return true
  })
}

const mugs = (tab: Tab) =>
  tab
    .getCartRepositorySnapshot()
    .items.map((item) => [item.title, item.quantity])

describe("known issues 17: Orders consumes the batches checkout captured for the order", () => {
  it("pay now consumed the purchase: the same purchase put in the cart again stays (was: Orders consumed it)", async () => {
    await fixture.seed([mugLine("line:1", "batch:2")])
    const tab = await fixture.openTab()
    const claim = await captureMugPurchase(tab)
    expect(claim.cartMigratedAt).toBe(1)
    const lifecycle = await acceptedOrder(getStoredPurchaseBatches(claim))
    await tab.consumeCartPurchase(claim)
    expect(mugs(tab)).toEqual([])

    await addMug(tab)
    await finishInOrders(tab, lifecycle)

    expect(mugs(tab)).toEqual([["Mug", 1]])
  })

  it("checkout could not consume the purchase: exactly its batches go, and a Mug added since stays (was: neither, the lines no longer matched)", async () => {
    await fixture.seed([mugLine("line:1", "batch:2")])
    const tab = await fixture.openTab()
    const claim = await captureMugPurchase(tab)
    const lifecycle = await acceptedOrder(getStoredPurchaseBatches(claim))

    await addMug(tab, "line:1")
    expect(mugs(tab)).toEqual([["Mug", 2]])
    await finishInOrders(tab, lifecycle)

    expect(mugs(tab)).toEqual([["Mug", 1]])
    const [line] = ((await fixture.stored())?.lines ?? []) as CartLine[]
    expect(line?.batches).toEqual([{ id: "batch:10", quantity: 1 }])
  })

  it("batches saved from another stored cart are not consumed, even under the same ids (was: the Mug was consumed by content)", async () => {
    await fixture.seed([mugLine("line:1", "batch:2")])
    const tab = await fixture.openTab()
    const lifecycle = await acceptedOrder({
      cartMigratedAt: 999,
      allocations: [
        { lineId: "line:1", batches: [{ id: "batch:2", quantity: 1 }] },
      ],
    })

    await finishInOrders(tab, lifecycle)

    expect(mugs(tab)).toEqual([["Mug", 1]])
  })
})

describe("known issues 26: a purchase from the in-memory cart", () => {
  /**
   * Three Mugs stored as one batch; a cart write fails, leaving two in this
   * tab's memory; checkout buys those two and saves the order with what it
   * captured, and consumes the purchase.
   */
  async function buyTwoOfThreeInMemory() {
    await fixture.seed([mugLine("line:1", "batch:2", 3)])
    const tab = await fixture.openTab()
    fixture.storageFails()
    await tab.mutateObservedCart(() => (record) => {
      record.lines[0]!.batches[0]!.quantity -= 1
      return true
    })
    expect(tab.getCartRepositorySnapshot().persistenceMode).toBe("memory")
    expect(mugs(tab)).toEqual([["Mug", 2]])
    const claim = await captureMugPurchase(tab)
    const lifecycle = await acceptedOrder(getStoredPurchaseBatches(claim), 2)
    return { tab, claim, lifecycle }
  }

  it("Continue payment after the cleanup and a Mug added by another tab removes nothing more (was: both Mugs)", async () => {
    const { tab, claim, lifecycle } = await buyTwoOfThreeInMemory()
    fixture.storageWorks()
    await tab.consumeCartPurchase(claim)
    // Wait for the queued stored-cart write. Known issues 28: the tab then
    // moves back to the stored cart with the Mug it took off in memory, so
    // none is left (was: one, the minus stayed in memory).
    await tab.mutateCartWithFactory(() => () => false)
    const other = await fixture.openTab()
    expect(mugs(other)).toEqual([])
    await addMug(other)
    expect(mugs(other)).toEqual([["Mug", 1]])

    // Payment stopped (at the profile check); after a reload, Continue
    // payment finishes the recovery.
    const reloaded = await fixture.openTab()
    await finishInOrders(reloaded, lifecycle)

    expect(mugs(reloaded)).toEqual([["Mug", 1]])
  })

  it("its cleanup never reached the stored cart: the recovery takes out the two bought, once (was: none, the cart no longer matched)", async () => {
    const { tab, claim, lifecycle } = await buyTwoOfThreeInMemory()
    await tab.consumeCartPurchase(claim)
    // Its queued write fails too; the tab closes before storage works
    // again, and the waiting removal is lost.
    await tab.mutateCartWithFactory(() => () => false)
    fixture.storage.clear()
    fixture.storageWorks()
    const reloaded = await fixture.openTab()
    expect(mugs(reloaded)).toEqual([["Mug", 3]])

    await finishInOrders(reloaded, lifecycle)
    expect(mugs(reloaded)).toEqual([["Mug", 1]])
    await finishInOrders(await fixture.openTab(), lifecycle)
    expect(mugs(await fixture.openTab())).toEqual([["Mug", 1]])
  })
})
