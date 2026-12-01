/**
 * Known issues batch 4 (item 3): once a cart write failed, the tab kept its
 * cart in memory, and a purchase after that removed the bought lines only
 * there. The stored cart kept them, so they came back after a reload and
 * could be ordered a second time.
 *
 * Now the bought batches also leave the stored cart: at once if storage works
 * again, else on the next load (the removal waits in localStorage). Only
 * batches the tab read from that stored cart are removed; lines added in
 * memory, or by another tab meanwhile, stay.
 *
 * Known issues batch 28: once storage works again, the tab's next write
 * moves it back to the stored cart, with what it added in memory (here the
 * extra Cup), instead of keeping that only in memory until a reload.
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
const mug = line("line:1", "batch:2", mugShop, "Mug", 2)
const cup = line("line:3", "batch:4", cupShop, "Cup", 1)

const fixture = cartRepositoryFixture()
beforeAll(() => fixture.install())
afterAll(() => fixture.uninstall())

type Tab = Awaited<ReturnType<typeof fixture.openTab>>

/** A cart write fails: the tab goes on in memory (one more Cup there). */
async function failOneWrite(tab: Tab) {
  fixture.storageFails()
  await tab.mutateCartWithFactory(() => (record) => {
    record.lines
      .find((entry) => entry.id === "line:3")!
      .batches.push({ id: takeId(record, "batch"), quantity: 1 })
    return true
  })
  expect(tab.getCartRepositorySnapshot().persistenceMode).toBe("memory")
}

/** Check out the Mug shop's purchase and complete the order. */
async function buyFromMugShop(tab: Tab) {
  const purchase = groupCartPurchases(
    tab.getCartRepositorySnapshot().items
  ).find((group) => group.merchantPubkey === mugShop)!
  const claim = await tab.captureCartPurchase(purchase.id, purchase.items)
  await tab.consumeCartPurchase(claim)
  // Wait for the queued stored-cart write.
  await tab.mutateCartWithFactory(() => () => false)
}

const titles = (tab: Tab) =>
  tab
    .getCartRepositorySnapshot()
    .items.map((item) => [item.title, item.quantity])

describe("a purchase after a cart write failed", () => {
  it("storage works again by then: the bought lines leave the stored cart and do not come back after a reload", async () => {
    await fixture.seed([mug, cup])
    const tab = await fixture.openTab()
    await failOneWrite(tab)
    fixture.storageWorks()

    await buyFromMugShop(tab)
    expect(titles(tab)).toEqual([["Cup", 2]])
    // Known issues 28: the extra Cup added in memory is stored now too (was:
    // only ever in memory, gone after a reload).
    expect(tab.getCartRepositorySnapshot().persistenceMode).toBe("persistent")
    expect((await fixture.stored())?.lines).toEqual([
      { ...cup, batches: [...cup.batches, { id: "batch:10", quantity: 1 }] },
    ])

    const reloaded = await fixture.openTab()
    expect(reloaded.getCartRepositorySnapshot().persistenceMode).toBe(
      "persistent"
    )
    expect(titles(reloaded)).toEqual([["Cup", 2]])
  })

  it("storage still failing: the removal waits, and the next load applies it", async () => {
    await fixture.seed([mug, cup])
    const tab = await fixture.openTab()
    await failOneWrite(tab)

    await buyFromMugShop(tab)
    expect(titles(tab)).toEqual([["Cup", 2]])
    expect((await fixture.stored())?.lines).toEqual([mug, cup])
    expect(fixture.storage.has(WAITING)).toBe(true)

    fixture.storageWorks()
    const reloaded = await fixture.openTab()
    expect(titles(reloaded)).toEqual([["Cup", 1]])
    expect((await fixture.stored())?.lines).toEqual([cup])
    expect(fixture.storage.has(WAITING)).toBe(false)
  })

  it("never removes a line that was not bought, even one another tab stored under the same id meanwhile", async () => {
    await fixture.seed([mug, cup])
    const tab = await fixture.openTab()
    await failOneWrite(tab)
    // In memory this tab added a Hat (line:11, batch:12); another tab, with
    // storage working, stored a Scarf under those same ids.
    await tab.mutateCartWithFactory(() => (record) => {
      const hat = line("", "", mugShop, "Hat", 1)
      hat.id = takeId(record, "line")
      hat.batches[0]!.id = takeId(record, "batch")
      record.lines.push(hat)
      return true
    })
    const scarf = line("line:11", "batch:12", mugShop, "Scarf", 1)
    fixture.storageWorks()
    const stored = (await fixture.stored())!
    await fixture.testDb.shoppingCarts.put({
      ...stored,
      lines: [...stored.lines, scarf],
      nextSequence: 13,
    })

    await buyFromMugShop(tab)
    // Known issues 28: back on the stored cart, the tab shows the Scarf too,
    // and its extra Cup is stored under a new batch id (was: memory only).
    expect(titles(tab)).toEqual([
      ["Cup", 2],
      ["Scarf", 1],
    ])
    expect((await fixture.stored())?.lines).toEqual([
      { ...cup, batches: [...cup.batches, { id: "batch:13", quantity: 1 }] },
      scarf,
    ])
  })
})
