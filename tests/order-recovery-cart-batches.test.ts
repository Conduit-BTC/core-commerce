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
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import {
  db,
  type BuyerOrderCart,
  type BuyerOrderScope,
} from "../packages/core/src/internal"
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
const mugLine = (id: string, batch: string): CartLine => ({
  id,
  item: {
    productId: `30402:${MUG_SHOP}:mug`,
    merchantPubkey: MUG_SHOP,
    title: "Mug",
    price: 100,
    currency: "SATS",
    quantity: 1,
  },
  batches: [{ id: batch, quantity: 1 }],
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

/** An accepted order for one Mug whose checkout recovery is still pending. */
async function acceptedOrder(
  checkoutPurchase: OrderLifecycle["checkoutPurchase"]
): Promise<OrderLifecycle> {
  const lifecycle = {
    orderId: crypto.randomUUID(),
    buyerPubkey: BUYER,
    merchantPubkey: MUG_SHOP,
    checkoutMode: "external_wallet",
    items: [{ productId: `30402:${MUG_SHOP}:mug`, quantity: 1 }],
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
