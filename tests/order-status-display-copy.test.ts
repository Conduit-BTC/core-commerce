/**
 * Known issues batch 13 (item 2): `getOrderStatusDisplay` returned the shared
 * display-table entry itself, so a caller that changed the result changed
 * every later display of that status. It now returns a copy.
 */
import { expect, test } from "bun:test"
import { getOrderStatusDisplay } from "../packages/core/src/protocol/orders/order-status"

test("changing a returned display does not change the next one", () => {
  const first = getOrderStatusDisplay("paid")
  first.label = "Changed by a caller"
  first.tone = "error"

  expect(getOrderStatusDisplay("paid")).toEqual({ tone: "info", label: "Paid" })
})
