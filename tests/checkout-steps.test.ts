/**
 * Known issues batch 28: the checkout's "shipping" step (details being
 * filled in) and its "payment" step (a send was tried) rendered the same:
 * the breadcrumb said "Shop / Cart / Checkout" in both. The breadcrumb now
 * names the checkout's steps (`getCheckoutStepCrumbs` in the shop template)
 * and marks the current one.
 */
import { describe, expect, it } from "bun:test"
import { getCheckoutStepCrumbs } from "../templates/shop/src/lib/checkout-steps"

const current = (crumbs: ReturnType<typeof getCheckoutStepCrumbs>) =>
  crumbs.filter((crumb) => crumb.current).map((crumb) => crumb.label)

describe("the checkout breadcrumb follows the step", () => {
  it("details first, then sending the order (was: one 'Checkout' for both)", () => {
    expect(getCheckoutStepCrumbs("shipping", "Delivery details")).toEqual([
      { label: "Delivery details", current: true },
      { label: "Send order", current: false },
    ])
    expect(
      current(getCheckoutStepCrumbs("payment", "Delivery details"))
    ).toEqual(["Send order"])
  })

  it("while a send runs, sending the order is current", () => {
    for (const step of ["signing", "sending"] as const)
      expect(current(getCheckoutStepCrumbs(step, "Contact"))).toEqual([
        "Send order",
      ])
  })

  it("with no details to give, sending the order is the only step", () => {
    expect(getCheckoutStepCrumbs("shipping", null)).toEqual([
      { label: "Send order", current: true },
    ])
  })
})
