/**
 * Known issues batch 4 (item 5): opening a checkout link for a purchase the
 * cart already held, with a newer listing, updated the line's snapshot and
 * raised the cart revision, but reported "unchanged". It now reports
 * "refreshed"; "unchanged" means nothing was written. The link import goes on
 * to checkout for all three, as before.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { groupCartPurchases } from "../packages/core/src/protocol/cart/cart-model"
import type { CartLine } from "../packages/core/src/protocol/cart/cart-repository-rules"
import { cartRepositoryFixture } from "./support/cart-repository-fixture"

const merchant = "c".repeat(64)
const mug: CartLine = {
  id: "line:1",
  item: {
    productId: `30402:${merchant}:mug`,
    merchantPubkey: merchant,
    title: "Mug",
    price: 100,
    currency: "SATS",
    quantity: 1,
    productUpdatedAt: 1,
  },
  batches: [{ id: "batch:2", quantity: 1 }],
}

const fixture = cartRepositoryFixture()
beforeAll(() => fixture.install())
afterAll(() => fixture.uninstall())

describe("a checkout link for the purchase the cart already holds", () => {
  it("with a newer listing: 'refreshed', the line updated and the revision raised; again: 'unchanged', nothing written", async () => {
    await fixture.seed([mug])
    const tab = await fixture.openTab()
    const held = groupCartPurchases(tab.getCartRepositorySnapshot().items)[0]!
    const linked = {
      ...mug.item,
      title: "Mug, blue glaze",
      productUpdatedAt: 2,
    }

    const first = await tab.installCheckoutIntentPurchase([linked], 1, false)
    expect(first).toEqual({
      status: "refreshed",
      purchaseId: held.id,
      revision: 2,
    })
    expect((await fixture.stored())?.revision).toBe(2)
    expect(tab.getCartRepositorySnapshot().items).toMatchObject([
      { title: "Mug, blue glaze", quantity: 1, cartLineId: "line:1" },
    ])

    const again = await tab.installCheckoutIntentPurchase([linked], 2, false)
    expect(again).toEqual({
      status: "unchanged",
      purchaseId: held.id,
      revision: 2,
    })
    expect((await fixture.stored())?.revision).toBe(2)
  })
})
