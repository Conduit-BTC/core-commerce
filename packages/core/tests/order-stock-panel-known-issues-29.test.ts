/**
 * The seller's stock panel (known issues 29): a line whose signed stock
 * update is awaiting delivery is shown, as signed and locked, instead of
 * hidden. Rendered on the server (no DOM in bun test).
 */
import { describe, expect, it } from "bun:test"
import { createElement } from "react"
import { renderToString } from "react-dom/server"
import type { OrderStockAdjustment } from "../src"
import { buildLocalProductRetryNotice } from "../src/protocol/catalog/product-delivery-notice"
import { OrderStockPanel } from "../../../templates/sell/src/components/OrderStockPanel"

const adjustment: OrderStockAdjustment = {
  key: "order-1:30402:merchant:mug",
  addressId: "30402:merchant:mug",
  sourceEventId: "e".repeat(64),
  title: "Mug",
  quantity: 2,
  currentStock: 5,
  nextStock: 3,
  shortfall: 0,
}

function renderPanel(pending: boolean): string {
  const keys = new Set(pending ? [adjustment.key] : [])
  return renderToString(
    createElement(OrderStockPanel, {
      adjustments: [adjustment],
      stockMutationDisabledKeys: keys,
      pendingStockKeys: keys,
      delivery: pending
        ? { adjustment, notice: buildLocalProductRetryNotice("publish") }
        : null,
      deliveryNeedsAttention: pending,
      pending: false,
      updatePending: false,
      errorMessage: null,
      onUpdate: () => {},
      onRetry: () => {},
      onRepublish: () => {},
      onDismissDelivery: () => {},
    })
  )
}

describe("known issues 29: the pending stock line", () => {
  it("is shown as signed and awaiting delivery, with no way to change it", () => {
    const html = renderPanel(true)
    expect(html).toContain("Awaiting delivery")
    expect(html).toContain("It can change again once its delivery above is")
    expect(html).toContain("5 → 3")
    expect(html).not.toContain("Publish stock 3")
    expect(html).not.toContain("Publish custom stock")
    expect(html).not.toContain("sold. Update stock")
    expect(html).toContain("Retry delivery")
  })

  it("a line with nothing pending still offers the update", () => {
    const html = renderPanel(false)
    expect(html).not.toContain("Awaiting delivery")
    expect(html).toContain("Publish stock 3")
    expect(html).toContain("Publish custom stock")
  })
})
