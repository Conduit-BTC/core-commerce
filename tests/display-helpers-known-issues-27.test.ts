/**
 * The display helpers that had copies in core and the templates (known
 * issues 27, owner's ruling of 2026-12-01): one `titleCase` and one
 * `formatSats` in core. The shop's variation labels used a copy that trimmed
 * before turning `_` and `-` into spaces, so a label ending in one kept a
 * trailing space; the core helper trims after.
 */
import { describe, expect, it } from "bun:test"
import type { MarketProductFamily, Product } from "../packages/core/src"
import { getOrderStatusDisplay } from "../packages/core/src/protocol/orders/order-status"
import { getProductVariationSelectorModel } from "../templates/shop/src/lib/productVariations"

function product(size: string): Product {
  return {
    specifications: [{ key: "size_", value: size }],
    stock: 1,
  } as Product
}

describe("one titleCase for order statuses and variation labels", () => {
  it("labels a variation axis without a stray space", () => {
    const family = {
      state: "ready",
      axes: [{ key: "size_", label: "size_", values: ["M"] }],
      children: [{ product: product("M") }],
    } as unknown as MarketProductFamily
    const model = getProductVariationSelectorModel(family, product("M"))
    expect(model?.axes[0]?.label).toBe("Size")
  })

  it("keeps the order status wording, Unknown included", () => {
    expect(getOrderStatusDisplay("on-hold").label).toBe("On Hold")
    expect(getOrderStatusDisplay("").label).toBe("Unknown")
  })
})
