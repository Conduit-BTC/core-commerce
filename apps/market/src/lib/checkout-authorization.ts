import {
  getPriceSats,
  hasCurrentShippingPolicyEvidence,
  type ParsedShippingOption,
  type PricingRateInput,
  type Product,
} from "@conduit/core"
import {
  getCartCommerceFingerprint,
  rebuildCurrentCartItems,
  type CartItem,
  type CartItemFulfillment,
} from "./cart-model"
import {
  getCartShippingOptionCoordinates,
  prepareCartFulfillment,
} from "./cart-shipping-options"
import {
  resolveProductCartFulfillment,
  type ProductCartFulfillmentResolution,
} from "./product-cart-fulfillment"

type CheckoutProductFulfillmentResolution =
  | ProductCartFulfillmentResolution
  | { status: "blocked"; product: Product; reason: string }

export type CheckoutShippingOptionEvidence =
  | { status: "verified"; options: readonly ParsedShippingOption[] }
  | { status: "not_required"; options: readonly [] }
  | { status: "unavailable_order_first"; options: readonly [] }

export type CheckoutAuthorizationResult =
  | {
      status: "ok"
      items: CartItem[]
      /** Products returned by the checkout's live listing/availability read. */
      listingReadProducts: readonly Product[]
      /** Products chosen by current fulfillment resolution and used to rebuild
       * every item. Later quotes reconcile this projection with the exact
       * signed listing read. */
      fulfillmentResolvedProducts: readonly Product[]
      /** Preserve the source read state; [] alone cannot mean both no option
       * was needed and an order-first shipping lookup failed. */
      shippingOptionEvidence: CheckoutShippingOptionEvidence
    }
  | { status: "changed" }

export type CheckoutAuthorizationMode = "direct_payment" | "order_first"

export type CheckoutShippingOptionReader = (
  coordinates: readonly string[]
) => Promise<ParsedShippingOption[]>

export type CheckoutProductFulfillmentResolver = (
  product: Product,
  rateInput: PricingRateInput
) => Promise<CheckoutProductFulfillmentResolution>

/**
 * A trusted submit caller may replace rate provenance only after independently
 * authenticating the final rate. This comparison is not economic authority:
 * all reviewed SAT amounts and every signed shipping/source term must remain
 * identical, and the returned items retain the complete fresh rate evidence.
 */
function hasSameReviewedPricingTerms(input: {
  reviewed: readonly CartItem[]
  current: readonly CartItem[]
  reviewedRateInput: PricingRateInput
  currentRateInput: PricingRateInput
}): boolean {
  const comparableItems = (items: readonly CartItem[]) =>
    items.map((item) =>
      item.shippingPolicyQuote
        ? {
            ...item,
            shippingPolicyQuote: {
              ...item.shippingPolicyQuote,
              pricingRate: null,
            },
          }
        : item
    )
  if (
    getCartCommerceFingerprint(comparableItems(input.reviewed)) !==
    getCartCommerceFingerprint(comparableItems(input.current))
  )
    return false
  const reviewedByProduct = new Map(
    input.reviewed.map((item) => [item.productId, item])
  )
  return input.current.every((item) => {
    const reviewed = reviewedByProduct.get(item.productId)
    if (!reviewed) return false
    const reviewedPrice = getPriceSats(reviewed, input.reviewedRateInput)
    const currentPrice = getPriceSats(item, input.currentRateInput)
    return (
      !!reviewedPrice &&
      !!currentPrice &&
      reviewedPrice.sats === currentPrice.sats
    )
  })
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
  /** Caller-owned opt-in, only after authenticating a signed final rate. */
  allowPricingRateEvidenceRefresh?: boolean
  /** Rate used to display the cart whose exact SAT terms the buyer reviewed. */
  reviewedRateInput?: PricingRateInput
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

  const unchanged =
    input.allowPricingRateEvidenceRefresh === true
      ? hasSameReviewedPricingTerms({
          reviewed: input.reviewedItems,
          current: prepared.items,
          reviewedRateInput: input.reviewedRateInput ?? null,
          currentRateInput: input.rateInput ?? null,
        })
      : getCartCommerceFingerprint(prepared.items) ===
        getCartCommerceFingerprint(input.reviewedItems)
  if (!unchanged) {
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
