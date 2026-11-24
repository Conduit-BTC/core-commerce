/**
 * The last check before an order is sent, `authorizeCurrentCheckoutItems`:
 * it rebuilds the cart lines from the freshly read signed listings and refuses
 * ("changed") when a line can no longer be bought as reviewed.
 *
 * Triage 5: a stock change is refused once the stock no longer covers the
 * line's quantity; a stock change that still covers it stays ok.
 * Triage 4: the rebuild binds each line to the fresh signed listing (price,
 * currency, sats, source price and the signed event), and refuses a listing
 * whose signed price evidence is missing or malformed.
 */
import { beforeAll, describe, expect, it } from "bun:test"
import {
  authorizeCurrentCheckoutItems,
  type CartItem,
  type Product,
} from "../packages/core/src/internal"
import {
  cartItem,
  signedListing,
  type SignedListing,
} from "./support/signed-listing-fixture"

const withStock: Record<number, SignedListing> = {}
let repriced: SignedListing
beforeAll(async () => {
  for (const [revision, stock] of [5, 3, 2, 1, 0].entries()) {
    withStock[stock] = await signedListing({
      dTag: "ebook",
      title: "Ebook",
      price: 100,
      format: "digital",
      stock,
      revision,
    })
  }
  repriced = await signedListing({
    dTag: "ebook",
    title: "Ebook",
    price: 120,
    format: "digital",
    stock: 5,
    revision: 9,
  })
})

function authorize(items: CartItem[], refreshed: Product) {
  return authorizeCurrentCheckoutItems({
    mode: "direct_payment",
    reviewedItems: items,
    rawItems: items,
    refreshedProducts: [refreshed],
    readShippingOptions: async () => {
      throw new Error("A digital line reads no shipping options.")
    },
  })
}

describe("Triage 5: the stock changed since the cart was reviewed", () => {
  const cases: Array<[number, "ok" | "changed"]> = [
    [3, "ok"],
    [2, "ok"],
    [1, "changed"],
    [0, "changed"],
  ]
  for (const [stock, status] of cases) {
    it(`2 in the cart, ${stock} left: ${status}`, async () => {
      const items = [cartItem(withStock[5]!, 2)]
      const result = await authorize(items, withStock[stock]!.product)
      expect(result.status).toBe(status)
    })
  }
})

describe("Triage 4: lines are bound to the fresh signed listing", () => {
  it("the returned line carries the fresh listing's signed event, not the cart's", async () => {
    const items = [cartItem(withStock[5]!, 1)]
    const fresh = withStock[3]!.product
    const result = await authorize(items, fresh)
    if (result.status !== "ok") throw new Error(result.status)
    expect(result.items[0]).toMatchObject({
      price: fresh.price,
      currency: fresh.currency,
      priceSats: fresh.priceSats,
      sourcePrice: fresh.sourcePrice,
      productEventId: fresh.sourceEventId,
      signedProductEvent: fresh.signedProductEvent,
      stock: 3,
    })
  })

  it("a changed signed price is refused", async () => {
    const items = [cartItem(withStock[5]!, 1)]
    expect((await authorize(items, repriced.product)).status).toBe("changed")
  })

  it("a cart line from another merchant's listing is refused", async () => {
    const items = [
      { ...cartItem(withStock[5]!, 1), merchantPubkey: "b".repeat(64) },
    ]
    expect((await authorize(items, withStock[5]!.product)).status).toBe(
      "changed"
    )
  })

  it("a listing whose signed price evidence is malformed is refused", async () => {
    const items = [cartItem(withStock[5]!, 1)]
    const malformed: Product = {
      ...withStock[5]!.product,
      priceEvidenceMalformed: true,
    }
    expect((await authorize(items, malformed)).status).toBe("changed")
  })
})
