/**
 * Money-path batch 37 (area 4): the shipping-policy path of
 * `buildCheckoutPricingIntent` (protocol/checkout/checkout-payment.ts). A
 * dollar-priced item's quote is covered elsewhere
 * (packages/core/tests/checkout-pricing-preview.test.ts); a cart whose
 * physical lines ship under the merchant's weight-table policy was not.
 *
 * The cart is made as the shop makes it (`support/shipping-policy-cart-fixture.ts`):
 * signed policy and listings, `createCartItemFromProduct`, then
 * `prepareCartFulfillment` attaching the signed quote for the destination.
 * The policy: US only, up to 500 g 20 sats, up to 2 kg 50 sats.
 */
import { describe, expect, it } from "bun:test"
import {
  buildCheckoutPricingIntent,
  orderSchema,
  prepareCartFulfillment,
  type CartItem,
} from "../packages/core/src/internal"
import {
  policyListing,
  policyMerchant,
  preparedPolicyCart,
  signedPolicyOption,
  US,
} from "./support/shipping-policy-cart-fixture"

const kettle = () =>
  policyListing({
    dTag: "kettle",
    price: 100,
    format: "physical",
    weightGrams: 300,
  })
const mug = () =>
  policyListing({
    dTag: "mug",
    price: 50,
    format: "physical",
    weightGrams: 200,
  })
const ebook = () =>
  policyListing({ dTag: "ebook", price: 10, format: "digital" })

async function kettlesAndMug(kettles = 2) {
  return preparedPolicyCart([
    { listing: await kettle(), quantity: kettles },
    { listing: await mug(), quantity: 1 },
  ])
}

const UNPRICED = {
  status: "error",
  code: "unpriced_items",
  reason:
    "One or more items cannot be converted to sats right now. Refresh prices before ordering.",
} as const

describe("buildCheckoutPricingIntent with a shipping-policy quote", () => {
  it("one band: items plus the quoted shipping, allocated to the one line", async () => {
    const items = await preparedPolicyCart([
      { listing: await kettle(), quantity: 1 },
    ])
    const pricing = buildCheckoutPricingIntent(items, null)
    expect(pricing).toMatchObject({
      status: "ok",
      itemSubtotalSats: 100,
      totalSats: 120,
      totalMsats: 120_000,
      shippingCost: { status: "priced", totalSats: 20, missingProductIds: [] },
      approximate: false,
    })
    if (pricing.status !== "ok") throw new Error(pricing.reason)
    expect(pricing.items[0]).toMatchObject({
      priceAtPurchase: 100,
      shippingCostSats: 0,
      shippingAllocatedCostSats: 20,
      shippingOptionId: items[0]!.shippingOptionId,
    })
    expect(pricing.items[0]!.shippingPolicyQuote).toEqual(
      items[0]!.shippingPolicyQuote
    )
  })

  it("one quote for the shipped lines together (800 g: the 50 sat band), split by the quote; digital lines ship free", async () => {
    const items = await preparedPolicyCart([
      { listing: await kettle(), quantity: 2 },
      { listing: await mug(), quantity: 1 },
      { listing: await ebook(), quantity: 1 },
    ])
    const pricing = buildCheckoutPricingIntent(items, null)
    if (pricing.status !== "ok") throw new Error(pricing.reason)
    expect(pricing.itemSubtotalSats).toBe(260)
    expect(pricing.shippingCost).toEqual({
      status: "priced",
      totalSats: 50,
      missingProductIds: [],
    })
    expect(pricing.totalSats).toBe(310)
    expect(pricing.items.map((item) => item.shippingAllocatedCostSats)).toEqual(
      [34, 16, undefined]
    )
    expect(pricing.items[2]!.shippingPolicyQuote).toBeUndefined()

    // The lines are what checkout signs: the order schema takes them.
    expect(() =>
      orderSchema.parse({
        id: "order-priced",
        merchantPubkey: policyMerchant,
        buyerPubkey: "a".repeat(64),
        items: pricing.items,
        subtotal: pricing.totalSats,
        currency: "SATS",
        shippingCostSats: pricing.shippingCost.totalSats,
        shippingCostStatus: pricing.shippingCost.status,
        shippingAddress: {
          name: "Ada",
          street: "1 Main St",
          city: "New York",
          postalCode: US.postalCode,
          country: US.country,
        },
        createdAt: Date.now(),
      })
    ).not.toThrow()
  })

  it("coordinated shipping: a shipped line without a known rate makes the whole order coordinate shipping, and the partial quote is dropped", async () => {
    const fixedOnly = await policyListing({
      dTag: "lamp",
      price: 70,
      format: "physical",
      shippingOptionId: `30406:${policyMerchant}:lamp-shipping`,
    })
    const items = await preparedPolicyCart([
      { listing: await kettle(), quantity: 2 },
      { listing: fixedOnly, quantity: 1 },
    ])
    // The kettles have their quote; the lamp's own option was not read.
    expect(items[0]!.shippingPolicyQuote).toBeDefined()
    expect(items[1]!.canonicalShippingResolved).toBe(false)

    const pricing = buildCheckoutPricingIntent(items, null)
    if (pricing.status !== "ok") throw new Error(pricing.reason)
    expect(pricing.shippingCost).toEqual({
      status: "manual",
      totalSats: 0,
      missingProductIds: [fixedOnly.id],
    })
    // Items only: shipping is agreed with the merchant afterwards.
    expect(pricing.totalSats).toBe(270)
    for (const item of pricing.items) {
      expect(item.shippingPolicyQuote).toBeUndefined()
      expect(item.shippingAllocatedCostSats).toBeUndefined()
      expect(item.shippingOptionId).toBeUndefined()
    }
  })

  it("no quote for the destination (the policy does not ship there): coordinated shipping, items only", async () => {
    const items = await preparedPolicyCart(
      [{ listing: await kettle(), quantity: 2 }],
      { country: "CA", postalCode: "K1A 0B1" }
    )
    expect(items[0]!.shippingPolicyQuote).toBeUndefined()
    const pricing = buildCheckoutPricingIntent(items, null)
    expect(pricing).toMatchObject({
      status: "ok",
      totalSats: 200,
      shippingCost: { status: "manual", totalSats: 0 },
    })
  })

  describe("a stale quote is refused", () => {
    it("a line's quantity changed after the quote", async () => {
      const items = await kettlesAndMug()
      items[0] = { ...items[0]!, quantity: 3 }
      expect(buildCheckoutPricingIntent(items, null)).toEqual(UNPRICED)
    })

    it("a line's listing revision changed after the quote", async () => {
      const items = await kettlesAndMug()
      items[0] = { ...items[0]!, productEventId: "f".repeat(64) }
      expect(buildCheckoutPricingIntent(items, null)).toEqual(UNPRICED)
    })

    it("a line removed from the quoted group", async () => {
      const items = await kettlesAndMug()
      expect(buildCheckoutPricingIntent(items.slice(0, 1), null)).toEqual(
        UNPRICED
      )
    })

    it("lines quoted under two different revisions of the policy", async () => {
      const items = await kettlesAndMug()
      const quote = items[1]!.shippingPolicyQuote!
      items[1] = {
        ...items[1]!,
        shippingPolicyQuote: { ...quote, policyEventId: "e".repeat(64) },
      }
      expect(buildCheckoutPricingIntent(items, null)).toEqual(UNPRICED)
    })
  })

  describe("a tampered quote", () => {
    /** Both lines carry the same quote, its amount lowered to 1 sat. */
    function tamper(items: CartItem[]): CartItem[] {
      return items.map((item) => ({
        ...item,
        shippingPolicyQuote: { ...item.shippingPolicyQuote!, amountSats: 1 },
      }))
    }

    it("PINNED: buildCheckoutPricingIntent prices the quote it is given; it does not re-check the signed terms", async () => {
      const pricing = buildCheckoutPricingIntent(
        tamper(await kettlesAndMug()),
        null
      )
      // 250 sats of items plus the lowered 1 sat, not 50.
      expect(pricing).toMatchObject({
        status: "ok",
        totalSats: 251,
        shippingCost: { status: "priced", totalSats: 1 },
      })
    })

    it("checkout re-prepares the cart before pricing it: the signed policy's quote replaces the tampered one", async () => {
      const option = await signedPolicyOption()
      const prepared = prepareCartFulfillment(
        tamper(await kettlesAndMug()),
        [option],
        US
      ).items
      expect(prepared[0]!.shippingPolicyQuote!.amountSats).toBe(50)
      expect(buildCheckoutPricingIntent(prepared, null)).toMatchObject({
        status: "ok",
        totalSats: 300,
      })
    })

    it("an order carrying the tampered quote is refused by the order schema checkout signs with", async () => {
      const pricing = buildCheckoutPricingIntent(
        tamper(await kettlesAndMug()),
        null
      )
      if (pricing.status !== "ok") throw new Error(pricing.reason)
      expect(
        orderSchema.safeParse({
          id: "order-tampered",
          merchantPubkey: policyMerchant,
          buyerPubkey: "a".repeat(64),
          items: pricing.items,
          subtotal: pricing.totalSats,
          currency: "SATS",
          shippingCostSats: pricing.shippingCost.totalSats,
          shippingCostStatus: pricing.shippingCost.status,
          shippingAddress: {
            name: "Ada",
            street: "1 Main St",
            city: "New York",
            postalCode: US.postalCode,
            country: US.country,
          },
          createdAt: Date.now(),
        }).success
      ).toBe(false)
    })
  })
})
