import type { ProductAvailabilityIssue } from "../catalog/commerce-read-model"
import {
  isCartProductAvailabilityBlocking,
  type CartAvailabilityReadDecision,
  type CartItem,
  type CartProductAvailability,
} from "./cart-model"

export function getCartAvailabilityBlockingMessage(
  items: CartItem[],
  availabilityByProductId: ReadonlyMap<string, CartProductAvailability>
): string | null {
  const unavailableItems: Array<{
    item: CartItem
    availability: CartProductAvailability
  }> = []

  for (const item of items) {
    const availability = availabilityByProductId.get(item.productId)
    if (availability && isCartProductAvailabilityBlocking(availability)) {
      unavailableItems.push({ item, availability })
    }
  }

  if (unavailableItems.length === 0) return null

  if (unavailableItems.length === 1) {
    const { item, availability } = unavailableItems[0]!
    if (availability.status === "sold_out") {
      return `${item.title} is sold out. Remove it from your cart before sending the order.`
    }

    return `${item.title} has only ${availability.stock ?? 0} available, but your cart contains ${item.quantity}. Reduce the quantity before sending the order.`
  }

  const soldOutCount = unavailableItems.filter(
    ({ availability }) => availability.status === "sold_out"
  ).length
  if (soldOutCount === unavailableItems.length) {
    return `${soldOutCount} items are sold out. Remove them from your cart before sending the order.`
  }
  if (soldOutCount === 0) {
    return `${unavailableItems.length} cart quantities exceed current stock. Reduce them before sending the order.`
  }

  return "Some items are sold out or exceed current stock. Update your cart before sending the order."
}

function describeAvailabilityIssue(
  issue: ProductAvailabilityIssue,
  titles: string[]
): string {
  const single = titles.length === 1
  const subject = single ? titles[0]! : `${titles.length} items`
  switch (issue) {
    case "invalid_product_reference":
      return `${subject} ${single ? "has" : "have"} an invalid product reference. Remove ${single ? "it" : "them"} from your cart and add ${single ? "it" : "them"} again.`
    case "product_missing":
      return `${subject} could not be found on the configured relays. The listing may have been removed.`
    case "listing_filtered":
      return `${subject} ${single ? "is" : "are"} not publicly listed right now.`
    case "lookup_unavailable":
      return "Product availability could not be checked because no relay responded. Check your connection and try again."
    case "lookup_partial":
      return `Some relays did not respond, so availability for ${subject} could not be confirmed. Try again.`
    case "pending":
      return `Availability for ${subject} is still being checked.`
    case "cached_only":
      return `${subject} ${single ? "was" : "were"} confirmed only from a local snapshot. Try again to verify current availability.`
  }
}

/**
 * Map a typed checkout read decision to a blocking message. The cart is never
 * cleared by these states; the buyer retries or edits the cart.
 */
export function getCartAvailabilityVerificationMessage(
  items: CartItem[],
  decision: CartAvailabilityReadDecision
): string | null {
  if (decision.status === "verified_at_read") return null
  if (decision.reason === "query_failed") {
    return "Product availability could not be checked. Check your connection and try again."
  }
  if (decision.reason === "evidence_mismatch") {
    return "Current product availability could not be verified. Check your connection and try again."
  }

  const titleByProductId = new Map(
    items.map((item) => [item.productId, item.title])
  )
  const titles: string[] = []
  for (const entry of decision.diagnostics) {
    if (entry.issue !== decision.reason) continue
    titles.push(titleByProductId.get(entry.productId) ?? "A product in cart")
  }
  return describeAvailabilityIssue(decision.reason, titles)
}
