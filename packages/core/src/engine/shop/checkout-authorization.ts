import { config } from "../../config"
import {
  getCartCommerceFingerprint,
  getCartProductAvailability,
  isCartProductAvailabilityBlocking,
  rebuildCurrentCartItems,
  type CartItem,
  type CartItemFulfillment,
} from "../../protocol/cart/cart-model"
import type { Product } from "../../protocol/catalog/model"
import { resolveProductCartFulfillment } from "../../protocol/catalog/product-cart-fulfillment"
import type {
  CheckoutAuthorizationMode,
  CheckoutAuthorizationResult,
  CheckoutProductFulfillmentResolver,
  CheckoutShippingOptionReader,
} from "../../protocol/checkout/checkout-authorization"
import {
  isLowStockOrderFirst,
  LOW_STOCK_ORDER_FIRST_REASON,
} from "../../protocol/checkout/checkout-validation"
import type { PricingRateInput } from "../../protocol/pricing"
import {
  getCartShippingOptionCoordinates,
  prepareCartFulfillment,
} from "../../protocol/shipping/cart-shipping-options"
import {
  hasCurrentShippingPolicyEvidence,
  type ParsedShippingOption,
} from "../../protocol/shipping/shipping-option"

/**
 * The shop's low-stock buffer (`inventory.lowStockBuffer`) where order first
 * is offered; 0 (off) where it is not, so paying at checkout stays.
 */
export function getCheckoutLowStockBuffer(): number {
  return config.checkout.flows.includes("order_first")
    ? config.inventory.lowStockBuffer
    : 0
}

/**
 * Rebuilds one checkout snapshot from authoritative 30402 and 30406 reads.
 * The caller must use the returned items for every subsequent pricing,
 * destination, payload, and lifecycle decision in the submit attempt.
 */
export async function authorizeCurrentCheckoutItems(input: {
  mode: CheckoutAuthorizationMode
  reviewedItems: readonly CartItem[]
  rawItems: readonly CartItem[]
  refreshedProducts: readonly Product[]
  readShippingOptions: CheckoutShippingOptionReader
  destination?: { country: string; subdivision?: string; postalCode?: string }
  rateInput?: PricingRateInput
  resolveProductFulfillment?: CheckoutProductFulfillmentResolver
}): Promise<CheckoutAuthorizationResult> {
  // Only supported fulfillment can reach authorization; never reinterpret an
  // unsupported saved cart as ordinary shipping.
  if (
    [...input.rawItems, ...input.reviewedItems].some(
      (item) =>
        item.fulfillment !== undefined &&
        !["digital", "shipping"].includes(item.fulfillment.type)
    )
  )
    return { status: "changed" }

  const fulfillmentResolutions = input.resolveProductFulfillment
    ? await Promise.all(
        input.refreshedProducts.map((product) =>
          input.resolveProductFulfillment!(product, input.rateInput ?? null)
        )
      )
    : input.refreshedProducts.map(resolveProductCartFulfillment)
  if (
    fulfillmentResolutions.some((resolution) => resolution.status === "blocked")
  ) {
    return { status: "changed" }
  }

  const fulfillmentByProductId = new Map<string, CartItemFulfillment>()
  const resolvedProducts = fulfillmentResolutions.map((resolution) => {
    if (resolution.status === "blocked") {
      throw new Error("Blocked fulfillment escaped checkout authorization.")
    }
    fulfillmentByProductId.set(resolution.product.id, { type: resolution.type })
    return resolution.product
  })
  const refreshedRawItems = rebuildCurrentCartItems(
    input.rawItems,
    resolvedProducts,
    fulfillmentByProductId
  )
  if (
    !refreshedRawItems ||
    getCartCommerceFingerprint(refreshedRawItems) !==
      getCartCommerceFingerprint(input.rawItems)
  ) {
    return { status: "changed" }
  }
  // The fingerprint (title, price and fulfillment terms) leaves stock out: a
  // stock change is ok only while the fresh stock still covers every line's
  // quantity (the cart's own rule).
  if (
    getCartProductAvailability(refreshedRawItems, resolvedProducts).some(
      isCartProductAvailabilityBlocking
    )
  ) {
    return { status: "changed" }
  }
  // As with shipping that cannot be verified below: paying at checkout stops
  // and order first goes on, here when the fresh stock would fall below the
  // shop's low-stock buffer. The seller confirms the order first.
  if (
    input.mode === "direct_payment" &&
    isLowStockOrderFirst(refreshedRawItems, getCheckoutLowStockBuffer())
  ) {
    throw new Error(LOW_STOCK_ORDER_FIRST_REASON)
  }

  const shippingCoordinates =
    getCartShippingOptionCoordinates(refreshedRawItems)
  let shippingOptions: ParsedShippingOption[]
  try {
    shippingOptions =
      shippingCoordinates.length === 0
        ? []
        : await input.readShippingOptions(shippingCoordinates)
    if (
      shippingOptions.some(
        (option) =>
          shippingCoordinates.includes(option.id) &&
          option.shippingPolicy &&
          !hasCurrentShippingPolicyEvidence(option)
      )
    ) {
      throw new Error(
        "The current shipping rates could not be verified. Try again or arrange shipping with the merchant before paying."
      )
    }
  } catch (error) {
    if (input.mode === "direct_payment") throw error

    // Order-first is the safe fallback for incomplete or unavailable 30406
    // evidence. Keep the fresh 30402 terms, but clear every prepared shipping
    // field so the order cannot claim a stale coordinate, destination, or cost.
    return {
      status: "ok",
      items: prepareCartFulfillment(refreshedRawItems, []).items,
      listingReadProducts: input.refreshedProducts,
      fulfillmentResolvedProducts: resolvedProducts,
      shippingOptionEvidence: {
        status: "unavailable_order_first",
        options: [],
      },
    }
  }
  const prepared = prepareCartFulfillment(
    refreshedRawItems,
    shippingOptions,
    input.destination,
    input.rateInput ?? null
  )

  if (
    getCartCommerceFingerprint(prepared.items) !==
    getCartCommerceFingerprint(input.reviewedItems)
  ) {
    return { status: "changed" }
  }

  return {
    status: "ok",
    items: prepared.items,
    listingReadProducts: input.refreshedProducts,
    fulfillmentResolvedProducts: resolvedProducts,
    shippingOptionEvidence:
      shippingCoordinates.length === 0
        ? { status: "not_required", options: [] }
        : { status: "verified", options: shippingOptions },
  }
}
