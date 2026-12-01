/**
 * Known issues batch 28: once a cart write failed, the tab kept its cart in
 * memory until a reload; every later edit stayed in that tab and was lost on
 * reload. Now the tab tries storage again on its next write and when it is
 * shown again (focus, page show, visibility), and once storage works it
 * moves back to the stored cart with every line: what it added in memory is
 * added, what it took off there is taken off, and what other tabs stored
 * meanwhile stays. It waits while a purchase captured from the in-memory cart
 * may still be consumed, so the bought units never come back.
 *
 * The real cart repository over the real Dexie schema on in-memory IndexedDB.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { groupCartPurchases } from "../packages/core/src/protocol/cart/cart-model"
import {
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

const fixture = cartRepositoryFixture()
beforeAll(() => fixture.install())
afterAll(() => fixture.uninstall())

type Tab = Awaited<ReturnType<typeof fixture.openTab>>

const titles = (tab: Tab) =>
  tab
    .getCartRepositorySnapshot()
    .items.map((item) => [item.title, item.quantity])
const mode = (tab: Tab) => tab.getCartRepositorySnapshot().persistenceMode
const storedTitles = async () =>
  ((await fixture.stored())!.lines as CartLine[]).map((entry) => [
    entry.item.title,
    entry.batches.reduce((sum, batch) => sum + batch.quantity, 0),
  ])

/** A new line with one unit, under ids of the cart it is added to. */
function addLine(tab: Tab, merchant: string, title: string) {
  return tab.mutateCartWithFactory(() => (record) => {
    record.lines.push(
      line(takeId(record, "line"), takeId(record, "batch"), merchant, title, 1)
    )
    return true
  })
}

/** One more unit of a line already in the cart: a new batch. */
function addOne(tab: Tab, title: string) {
  return tab.mutateCartWithFactory(() => (record) => {
    const entry = record.lines.find(
      (candidate) => candidate.item.title === title
    )
    entry!.batches.push({ id: takeId(record, "batch"), quantity: 1 })
    return true
  })
}

/** The cart page's minus button. */
function minusOne(tab: Tab, title: string) {
  return tab.mutateObservedCart(() => (record) => {
    const entry = record.lines.find(
      (candidate) => candidate.item.title === title
    )
    entry!.batches[0]!.quantity -= 1
    return true
  })
}

async function eventually(check: () => void, ms = 1_000) {
  const deadline = Date.now() + ms
  for (;;) {
    try {
      return check()
    } catch (error) {
      if (Date.now() > deadline) throw error
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
  }
}

describe("a tab whose cart write failed", () => {
  it("storage works again: the next write moves it back to the stored cart, with its lines and the other tab's (was: memory until a reload)", async () => {
    await fixture.seed([
      line("line:1", "batch:2", mugShop, "Mug", 3),
      line("line:3", "batch:4", cupShop, "Cup", 1),
    ])
    const tab = await fixture.openTab()
    fixture.storageFails()
    await minusOne(tab, "Mug")
    await addLine(tab, mugShop, "Hat")
    expect(mode(tab)).toBe("memory")
    expect(titles(tab)).toEqual([
      ["Mug", 2],
      ["Cup", 1],
      ["Hat", 1],
    ])

    fixture.storageWorks()
    const other = await fixture.openTab()
    await addLine(other, scarfShop, "Scarf")

    await addOne(tab, "Cup")

    expect(mode(tab)).toBe("persistent")
    const expected = [
      ["Mug", 2],
      ["Cup", 2],
      ["Scarf", 1],
      ["Hat", 1],
    ]
    expect(titles(tab)).toEqual(expected)
    expect(await storedTitles()).toEqual(expected)
    expect(titles(await fixture.openTab())).toEqual(expected)
  })

  it("the tab is shown again: it moves back without waiting for a write", async () => {
    const window = globalThis.window as unknown as {
      addEventListener: (type: string, listener: () => void) => void
    }
    const listeners = new Map<string, () => void>()
    const addEventListener = window.addEventListener
    window.addEventListener = (type, listener) => listeners.set(type, listener)
    try {
      await fixture.seed([line("line:1", "batch:2", cupShop, "Cup", 1)])
      const tab = await fixture.openTab()
      fixture.storageFails()
      await addOne(tab, "Cup")
      expect(mode(tab)).toBe("memory")

      fixture.storageWorks()
      listeners.get("focus")?.()

      await eventually(() => expect(mode(tab)).toBe("persistent"))
      expect(await storedTitles()).toEqual([["Cup", 2]])
    } finally {
      window.addEventListener = addEventListener
    }
  })

  it("storage still failing: it stays in memory and keeps every edit", async () => {
    await fixture.seed([line("line:1", "batch:2", cupShop, "Cup", 1)])
    const tab = await fixture.openTab()
    fixture.storageFails()
    await addOne(tab, "Cup")
    await addLine(tab, mugShop, "Mug")

    expect(mode(tab)).toBe("memory")
    expect(titles(tab)).toEqual([
      ["Cup", 2],
      ["Mug", 1],
    ])
    expect(await storedTitles()).toEqual([["Cup", 1]])
    fixture.storageWorks()
  })

  it("a purchase captured from the in-memory cart: it stays in memory until the purchase is consumed, and the bought units do not come back", async () => {
    await fixture.seed([
      line("line:1", "batch:2", mugShop, "Mug", 1),
      line("line:3", "batch:4", cupShop, "Cup", 1),
    ])
    const tab = await fixture.openTab()
    fixture.storageFails()
    await addLine(tab, mugShop, "Hat")
    const purchase = groupCartPurchases(
      tab.getCartRepositorySnapshot().items
    ).find((group) => group.merchantPubkey === mugShop)!
    const claim = await tab.captureCartPurchase(purchase.id, purchase.items)
    fixture.storageWorks()

    await addOne(tab, "Cup")
    expect(mode(tab)).toBe("memory")

    await tab.consumeCartPurchase(claim)
    await tab.mutateCartWithFactory(() => () => false)

    expect(mode(tab)).toBe("persistent")
    expect(titles(tab)).toEqual([["Cup", 2]])
    expect(await storedTitles()).toEqual([["Cup", 2]])
    expect(titles(await fixture.openTab())).toEqual([["Cup", 2]])
  })
})
