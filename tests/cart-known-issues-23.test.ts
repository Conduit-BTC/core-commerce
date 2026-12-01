/**
 * Known issues batch 23 (Devin's review of batches 2, 3 and 16): four cart
 * storage defects, each a cart line that came back, vanished or lost its
 * signed listing.
 *
 * - A quantity edit saved a line with the signed listing of an unreadable
 *   row sharing its id (or with none), instead of its own.
 * - Removing or buying a line brought back a hidden duplicate of it: the
 *   duplicate stayed among the stored lines and was read once the line it
 *   repeated was gone. A write now sets it aside, outside the lines.
 * - A purchase from the in-memory cart (after a failed write) took whole
 *   batches out of the stored cart, units the shopper never bought included.
 *   It now takes the bought quantities, once: the stored cart records which
 *   removals it applied.
 * - Finishing another tab's purchase in a tab whose cart is in memory removed
 *   the tab's own later line sharing the bought batch ids, and left the
 *   bought line in the stored cart.
 *
 * And from the review of batch 4: a load whose first storage read failed
 * never retried a waiting removal on resume.
 *
 * The real cart repository over the real Dexie schema on in-memory IndexedDB.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { finalizeEvent } from "nostr-tools"
import { groupCartPurchases } from "../packages/core/src/protocol/cart/cart-model"
import {
  removeAllocatedBatches,
  takeId,
  type CartLine,
} from "../packages/core/src/protocol/cart/cart-repository-rules"
import { cartRepositoryFixture } from "./support/cart-repository-fixture"

const mugShop = "a".repeat(64)
const cupShop = "b".repeat(64)
const scarfShop = "d".repeat(64)
const line = (
  id: string,
  batch: string,
  merchant: string,
  title: string,
  quantity: number
): CartLine => ({
  id,
  item: {
    productId: `30402:${merchant}:${title.toLowerCase()}`,
    merchantPubkey: merchant,
    title,
    price: 100,
    currency: "SATS",
    quantity,
  },
  batches: [{ id: batch, quantity }],
})
const WAITING = "conduit:cart-bought-batches:v1"
const batchKey = (lineId: string, batchId: string) =>
  JSON.stringify([lineId, batchId])

const fixture = cartRepositoryFixture()
beforeAll(() => fixture.install())
afterAll(() => fixture.uninstall())

type Tab = Awaited<ReturnType<typeof fixture.openTab>>

const titles = (tab: Tab) =>
  tab
    .getCartRepositorySnapshot()
    .items.map((item) => [item.title, item.quantity])

/** Check out one merchant's purchase and consume it, as an order does. */
async function buy(tab: Tab, merchant: string) {
  const purchase = groupCartPurchases(
    tab.getCartRepositorySnapshot().items
  ).find((group) => group.merchantPubkey === merchant)!
  const claim = await tab.captureCartPurchase(purchase.id, purchase.items)
  await tab.consumeCartPurchase(claim)
  // Wait for a queued stored-cart write.
  await tab.mutateCartWithFactory(() => () => false)
  return claim
}

/** The cart page's minus button: one unit fewer on that line. */
function minusOne(tab: Tab, lineId: string) {
  return tab.mutateObservedCart(() => (record) => {
    const batch = record.lines.find((entry) => entry.id === lineId)!.batches[0]!
    batch.quantity -= 1
    return true
  })
}

describe("known issues 23: cart lines in storage", () => {
  it("a quantity edit keeps the line's own signed listing when an unreadable row shares its id (was: the unreadable row's, here none)", async () => {
    const listing = finalizeEvent(
      { kind: 30402, created_at: 1, content: "", tags: [["d", "mug"]] },
      new Uint8Array(32).fill(7)
    )
    const mug = line("line:1", "batch:2", mugShop, "Mug", 2)
    // Stored rows hold the signed bytes, not a verified object.
    mug.item = {
      ...mug.item,
      signedProductEvent:
        listing as unknown as CartLine["item"]["signedProductEvent"],
    }
    // Unreadable (no quantity batches), same id, no signed listing.
    const shadow = {
      id: "line:1",
      item: { productId: mug.item.productId, title: "Mug" },
      batches: [],
    }
    await fixture.seed([mug, shadow as unknown as CartLine])
    const tab = await fixture.openTab()

    await minusOne(tab, "line:1")

    expect(titles(tab)).toEqual([["Mug", 1]])
    const stored = (await fixture.stored())!.lines as CartLine[]
    expect(stored[0]?.item.signedProductEvent?.id).toBe(listing.id)
    expect(stored[1]).toEqual(shadow as unknown as CartLine)
  })

  it("removing a line does not bring back a hidden duplicate after a reload (was: the duplicate showed)", async () => {
    const mug = line("line:1", "batch:2", mugShop, "Mug", 1)
    const duplicate = line("line:3", "batch:4", mugShop, "Mug", 2)
    await fixture.seed([mug, duplicate])
    const tab = await fixture.openTab()
    expect(titles(tab)).toEqual([["Mug", 1]])

    await tab.mutateObservedCart(
      () => (record) =>
        removeAllocatedBatches(record, [
          { lineId: "line:1", batches: [{ id: "batch:2", quantity: 1 }] },
        ])
    )

    expect(titles(await fixture.openTab())).toEqual([])
    const stored = (await fixture.stored())!
    expect(stored.lines).toEqual([])
    expect(stored.setAside).toEqual([duplicate])
  })

  it("buying a line does not bring back a hidden duplicate after a reload (was: the duplicate showed)", async () => {
    const mug = line("line:1", "batch:2", mugShop, "Mug", 1)
    const duplicate = line("line:3", "batch:4", mugShop, "Mug", 2)
    const cup = line("line:5", "batch:6", cupShop, "Cup", 1)
    await fixture.seed([mug, duplicate, cup])
    const tab = await fixture.openTab()

    await buy(tab, mugShop)

    expect(titles(await fixture.openTab())).toEqual([["Cup", 1]])
    expect((await fixture.stored())!.setAside).toEqual([duplicate])
  })

  it("a purchase after a failed write takes only the bought units out of the stored cart, once (was: the whole batch)", async () => {
    // Three Mugs added at once: one batch.
    await fixture.seed([
      line("line:1", "batch:2", mugShop, "Mug", 3),
      line("line:3", "batch:4", cupShop, "Cup", 1),
    ])
    const tab = await fixture.openTab()
    fixture.storageFails()
    await minusOne(tab, "line:1")
    expect(tab.getCartRepositorySnapshot().persistenceMode).toBe("memory")
    expect(titles(tab)).toEqual([
      ["Mug", 2],
      ["Cup", 1],
    ])

    await buy(tab, mugShop)
    const waiting = fixture.storage.get(WAITING)!
    expect(waiting).toBeDefined()

    fixture.storageWorks()
    expect(titles(await fixture.openTab())).toEqual([
      ["Mug", 1],
      ["Cup", 1],
    ])
    expect(fixture.storage.has(WAITING)).toBe(false)

    // The same removal again (another tab read it before it was cleared).
    fixture.storage.set(WAITING, waiting)
    expect(titles(await fixture.openTab())).toEqual([
      ["Mug", 1],
      ["Cup", 1],
    ])
  })

  it("finishing another tab's purchase in a tab whose cart is in memory removes the bought line from the stored cart and keeps this tab's own line (was: the reverse)", async () => {
    await fixture.seed([
      line("line:1", "batch:2", mugShop, "Mug", 2),
      line("line:3", "batch:4", cupShop, "Cup", 1),
    ])
    const tabA = await fixture.openTab()
    // Tab A's write fails (it goes on in memory), then it adds a Hat there:
    // line:10, batch:11.
    fixture.storageFails()
    await minusOne(tabA, "line:1")
    await tabA.mutateCartWithFactory(() => (record) => {
      const hat = line("", "", mugShop, "Hat", 1)
      hat.id = takeId(record, "line")
      hat.batches[0]!.id = takeId(record, "batch")
      record.lines.push(hat)
      return true
    })
    expect(tabA.getCartRepositorySnapshot().persistenceMode).toBe("memory")

    // Tab B, with storage working, stores a Scarf under those same ids and
    // checks it out; the order still needs Orders to finish the cart.
    fixture.storageWorks()
    const tabB = await fixture.openTab()
    await tabB.mutateCartWithFactory(() => (record) => {
      const scarf = line("", "", scarfShop, "Scarf", 1)
      scarf.id = takeId(record, "line")
      scarf.batches[0]!.id = takeId(record, "batch")
      record.lines.push(scarf)
      return true
    })
    const scarfPurchase = groupCartPurchases(
      tabB.getCartRepositorySnapshot().items
    ).find((group) => group.merchantPubkey === scarfShop)!
    const claim = await tabB.captureCartPurchase(
      scarfPurchase.id,
      scarfPurchase.items
    )
    expect(claim.allocations).toEqual([
      { lineId: "line:10", batches: [{ id: "batch:11", quantity: 1 }] },
    ])

    // Orders' Finish in tab A consumes that claim.
    await tabA.consumeCartPurchase(claim)
    await tabA.mutateCartWithFactory(() => () => false)

    expect(titles(tabA)).toEqual([
      ["Mug", 1],
      ["Cup", 1],
      ["Hat", 1],
    ])
    const stored = (await fixture.stored())!.lines as CartLine[]
    // Known issues 28: tab A's Hat, added in memory, is stored now too (was:
    // memory only), under ids of the stored cart, not the Scarf's.
    expect(stored.map((entry) => entry.item.title)).toEqual([
      "Mug",
      "Cup",
      "Hat",
    ])
    expect(stored[2]?.id).not.toBe("line:10")
  })

  it("a load whose first storage read failed retries a waiting removal when the tab is shown again (was: only on the next load)", async () => {
    await fixture.seed([
      line("line:1", "batch:2", mugShop, "Mug", 2),
      line("line:3", "batch:4", cupShop, "Cup", 1),
    ])
    fixture.storage.set(
      WAITING,
      JSON.stringify([
        {
          migratedAt: 1,
          batches: [batchKey("line:1", "batch:2")],
          quantities: [2],
          id: "bought-earlier",
        },
      ])
    )
    const window = globalThis.window as unknown as {
      addEventListener: (type: string, listener: () => void) => void
    }
    const listeners = new Map<string, () => void>()
    const addEventListener = window.addEventListener
    window.addEventListener = (type, listener) => listeners.set(type, listener)
    const table = fixture.testDb.shoppingCarts as { get: unknown }
    const get = table.get
    table.get = () => Promise.reject(new Error("The database is busy"))
    try {
      const tab = await fixture.openTab()
      expect(tab.getCartRepositorySnapshot().persistenceMode).toBe("memory")

      table.get = get
      listeners.get("focus")?.()
      await tab.mutateCartWithFactory(() => () => false)
    } finally {
      table.get = get
      window.addEventListener = addEventListener
    }

    const stored = (await fixture.stored())!.lines as CartLine[]
    expect(stored.map((entry) => entry.item.title)).toEqual(["Cup"])
    expect(fixture.storage.has(WAITING)).toBe(false)
  })
})
