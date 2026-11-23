import type { CartItem } from "../cart/cart-model"
import type { Product } from "../catalog/model"
import type { ProductCartFulfillmentResolution } from "../catalog/product-cart-fulfillment"
import type { PricingRateInput } from "../pricing"
import type { ParsedShippingOption } from "../shipping/shipping-option"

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
