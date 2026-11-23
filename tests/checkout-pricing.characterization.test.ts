/**
 * Characterisation tests: checkout totals
 * (`buildCheckoutPricingIntent` in `apps/market/src/lib/checkout-payment.ts`).
 *
 * These pin what the code does today, ahead of the restructure (map step 0d).
 * They describe current behaviour; they do not judge it. Only the sats-priced
 * paths are covered here; fiat conversion and shipping-policy quotes are not.
 */
import { describe, expect, it } from "bun:test"
import { buildCheckoutPricingIntent } from "../apps/market/src/lib/checkout-payment"
import type { CartItem } from "../apps/market/src/lib/cart-model"

const merchant = "a".repeat(64)

function item(overrides: Partial<CartItem> = {}): CartItem {
  return {
    productId: `30402:${merchant}:widget`,
    merchantPubkey: merchant,
    title: "Widget",
    price: 50,
    currency: "SATS",
    format: "digital",
    quantity: 2,
    ...overrides,
  } as CartItem
}

describe("buildCheckoutPricingIntent", () => {
  it("totals digital sats items: subtotal = price x quantity, msats = sats x 1000, no shipping, no rate needed", () => {
    const intent = buildCheckoutPricingIntent(
      [
        item(),
        item({
          productId: `30402:${merchant}:gadget`,
          title: "Gadget",
          price: 21,
          quantity: 1,
        }),
      ],
      null
    )
    if (intent.status !== "ok") throw new Error(intent.reason)
    expect(intent.itemSubtotalSats).toBe(121)
    expect(intent.totalSats).toBe(121)
    expect(intent.totalMsats).toBe(121_000)
    expect(intent.approximate).toBe(false)
    expect(intent.quote).toBeUndefined()
    expect(intent.shippingCost.totalSats).toBe(0)
    expect(
      intent.items.map((line) => ({
        productId: line.productId,
        format: line.format,
        quantity: line.quantity,
        priceAtPurchase: line.priceAtPurchase,
        currency: line.currency,
      }))
    ).toEqual([
      {
        productId: `30402:${merchant}:widget`,
        format: "digital",
        quantity: 2,
        priceAtPurchase: 50,
        currency: "SATS",
      },
      {
        productId: `30402:${merchant}:gadget`,
        format: "digital",
        quantity: 1,
        priceAtPurchase: 21,
        currency: "SATS",
      },
    ])
  })

  it("an item without a format is priced as physical", () => {
    const intent = buildCheckoutPricingIntent(
      [item({ format: undefined })],
      null
    )
    if (intent.status !== "ok") throw new Error(intent.reason)
    expect(intent.items[0]?.format).toBe("physical")
  })

  it("a fiat-priced item with no rate is an error, not a zero", () => {
    const intent = buildCheckoutPricingIntent(
      [item({ price: 5, currency: "USD" })],
      null
    )
    expect(intent.status).toBe("error")
  })

  it("an empty cart or a zero total is 'invalid_total'", () => {
    expect(buildCheckoutPricingIntent([], null)).toEqual({
      status: "error",
      code: "invalid_total",
      reason: "Order total could not be converted to sats.",
    })
  })
})
