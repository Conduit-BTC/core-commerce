/**
 * Known issues batch 33 (Devin's review of #75): after a seller renames an
 * item, checkout refuses the cart line ("Review the updated listing before
 * ordering."). The product page brought the line up to the new listing only
 * when it added a unit, so at the stock limit the shopper had to remove the
 * item and add it again. Reviewing the listing now refreshes the line's
 * snapshot (`refreshCartRepositoryItem`, called by the product page) without
 * changing its quantity, also at the stock limit.
 *
 * The real cart repository over the real Dexie schema on in-memory
 * IndexedDB; listings signed offline. Nothing is published.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import {
  authorizeCurrentCheckoutItems,
  createCartItemFromProduct,
  type CartItem,
  type Product,
} from "../packages/core/src/internal"
import {
  refreshAndIncrementCartRepositoryItem,
  refreshCartRepositoryItem,
} from "../packages/core/src/engine/shop/cart-repository"
import {
  getCartRepositorySnapshot,
  mutateCartWithFactory,
} from "../packages/core/src/platform-web/storage-dexie/shopping-cart-repository"
import { cartRepositoryFixture } from "./support/cart-repository-fixture"
import {
  cartItem,
  signedListing,
  type SignedListing,
} from "./support/signed-listing-fixture"

const fixture = cartRepositoryFixture()
let original: SignedListing
let renamed: SignedListing

beforeAll(async () => {
  const ebook = {
    dTag: "ebook",
    price: 100,
    format: "digital",
    stock: 2,
  } as const
  original = await signedListing({ ...ebook, title: "Ebook" })
  renamed = await signedListing({
    ...ebook,
    title: "Ebook, second edition",
    revision: 1,
  })
  await fixture.install()
  // Two in the cart, two in stock: at the stock limit.
  const { quantity, ...item } = cartItem(original, 2)
  await fixture.seed([
    {
      id: "line:1",
      item: { ...item, quantity },
      batches: [{ id: "batch:2", quantity }],
    },
  ])
  await mutateCartWithFactory(() => () => false)
})

afterAll(() => fixture.uninstall())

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

const line = () => getCartRepositorySnapshot().items[0]!

describe("a renamed listing, two in the cart at the stock limit", () => {
  it("checkout refuses the line, and adding a unit cannot refresh it", async () => {
    expect((await authorize([line()], renamed.product)).status).toBe("changed")
    const added = await refreshAndIncrementCartRepositoryItem(
      line(),
      createCartItemFromProduct(renamed.product),
      1
    )
    expect(added.changed).toBe(false)
    expect(line().title).toBe("Ebook")
  })

  it("reviewing the renamed listing refreshes the line, quantity unchanged, and checkout takes it", async () => {
    const refreshed = await refreshCartRepositoryItem(
      line(),
      createCartItemFromProduct(renamed.product)
    )
    expect(refreshed.changed).toBe(true)
    expect(line()).toMatchObject({
      title: "Ebook, second edition",
      quantity: 2,
      cartLineId: "line:1",
    })
    expect((await authorize([line()], renamed.product)).status).toBe("ok")
  })

  it("an older or the same revision writes nothing", async () => {
    for (const listing of [original, renamed]) {
      const result = await refreshCartRepositoryItem(
        line(),
        createCartItemFromProduct(listing.product)
      )
      expect(result.changed).toBe(false)
    }
    expect(line().title).toBe("Ebook, second edition")
  })
})
