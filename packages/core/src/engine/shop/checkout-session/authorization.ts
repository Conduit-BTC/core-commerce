// The checks right before checkout sends an order: current stock and signed
// terms, a fresh price rate and an armed zap out that still matches. The
// checkout screen's own bodies over a CheckoutScope.
import {
  getCartAvailabilityBlockingMessage,
  getCartAvailabilityVerificationMessage,
} from "../../../protocol/cart/cart-availability-messages"
import type { CartItem } from "../../../protocol/cart/cart-model"
import type { CheckoutAuthorizationResult } from "../../../protocol/checkout/checkout-authorization"
import {
  buildCheckoutPricingIntent,
  type CheckoutZapMode,
} from "../../../protocol/checkout/checkout-payment"
import {
  getHudZapAuthorizationBindingMismatch,
  type HudZapAuthorization,
} from "../../../protocol/checkout/hud-zap-intent"
import type { PricingRateInput } from "../../../protocol/pricing"
import { getShippingOptionsByCoordinates } from "../../catalog/shipping"
import { authorizeCurrentCheckoutItems } from "../checkout-authorization"
import {
  checkoutRelayTimeoutMs,
  relayTimedOut,
  withinRelayTimeLimit,
} from "./relay-time-limit"
import type { CheckoutScope } from "./scope"

type CheckoutMode = "checkout" | "order_first" | CheckoutZapMode

export const CHECKOUT_PRICE_REFRESH_TIMEOUT_MS = 5_000

/**
 * Re-read stock and the signed listing and shipping terms right before an
 * order is sent; throws the message the buyer sees when anything changed.
 */
export async function assertCheckoutItemsAvailable(
  scope: CheckoutScope,
  checkoutMode: CheckoutMode,
  rateInput: PricingRateInput = scope.rateQuery.data ?? null,
  rateEvidenceRefresh?: { reviewedRateInput: PricingRateInput }
): Promise<Extract<CheckoutAuthorizationResult, { status: "ok" }>> {
  const {
    rawCheckoutItems,
    checkoutItems,
    signedBuyerPubkey,
    draftOwnerIdentity,
    shouldContinueBuyerSession,
    availability: checkoutAvailability,
  } = scope
  const { shipping } = scope.form
  const relayTimeoutMs = checkoutRelayTimeoutMs(scope)
  const refreshResult = await withinRelayTimeLimit(
    checkoutAvailability.refresh(),
    relayTimedOut,
    relayTimeoutMs
  )
  if (refreshResult.decision.status === "unverified") {
    throw new Error(
      getCartAvailabilityVerificationMessage(
        checkoutItems,
        refreshResult.decision
      ) ??
        "Current product availability could not be verified. Check your connection and try again."
    )
  }

  const refreshedAvailabilityByProductId = new Map(
    refreshResult.availability.map((entry) => [entry.productId, entry])
  )
  const refreshedAvailabilityMessage = getCartAvailabilityBlockingMessage(
    checkoutItems,
    refreshedAvailabilityByProductId
  )

  if (refreshedAvailabilityMessage) {
    throw new Error(refreshedAvailabilityMessage)
  }
  const authorization = await authorizeCurrentCheckoutItems({
    mode: checkoutMode === "order_first" ? "order_first" : "direct_payment",
    reviewedItems: checkoutItems,
    rawItems: rawCheckoutItems,
    refreshedProducts: refreshResult.products,
    readShippingOptions: (coordinates) =>
      withinRelayTimeLimit(
        (
          scope.deps?.getShippingOptionsByCoordinates ??
          getShippingOptionsByCoordinates
        )(coordinates, {
          accountPubkey: draftOwnerIdentity,
          authenticatedPubkey: signedBuyerPubkey,
          shouldContinue: shouldContinueBuyerSession,
        }),
        relayTimedOut,
        relayTimeoutMs
      ),
    rateInput,
    ...(rateEvidenceRefresh
      ? {
          allowPricingRateEvidenceRefresh: true,
          reviewedRateInput: rateEvidenceRefresh.reviewedRateInput,
        }
      : {}),
    destination: {
      country: shipping.country,
      subdivision: shipping.state,
      postalCode: shipping.postalCode,
    },
  })
  if (authorization.status === "changed") {
    if (rateEvidenceRefresh && rateInput && typeof rateInput === "object") {
      // Show the refreshed price that needs review on the next render.
      // This display refresh does not authorize a payment or save a quote.
      scope.showReviewedRate(rateInput)
    }
    scope.refreshShippingOptions()

    throw new Error(
      "Product price or fulfillment details changed. Review the updated listing before ordering."
    )
  }

  // Keep the final signed product and shipping-option evidence together
  // with the rebuilt cart.
  return authorization
}

/** The rate to price with: the current one, or a refetch (5 s) when the quote went stale. */
export async function getFreshPricingRateInput(
  scope: CheckoutScope,
  items: CartItem[]
): Promise<PricingRateInput> {
  const { rateQuery: btcUsdRateQuery } = scope
  const currentRate = btcUsdRateQuery.data ?? null
  const initial = buildCheckoutPricingIntent(items, currentRate)
  if (initial.status === "ok" || initial.code !== "stale_quote") {
    return currentRate
  }

  const refetched = await Promise.race([
    btcUsdRateQuery.refetch().then((result) => result.data ?? null),
    new Promise<null>((resolve) =>
      window.setTimeout(() => resolve(null), CHECKOUT_PRICE_REFRESH_TIMEOUT_MS)
    ),
  ])

  return refetched
}

/** An armed zap out still matches this purchase, buyer, items and total. */
export function assertClaimedZapAuthorization(
  scope: CheckoutScope,
  zapAuthorization: HudZapAuthorization | null,
  totalMsats: number,
  items: CartItem[]
): void {
  const { selectedMerchant, selectedPurchase, signedBuyerPubkey } = scope
  if (!zapAuthorization) return
  if (
    getHudZapAuthorizationBindingMismatch(zapAuthorization, {
      merchantPubkey: selectedMerchant,
      purchaseId: selectedPurchase?.id,
      buyerPubkey: signedBuyerPubkey,
      items,
      totalMsats,
    }) !== null
  ) {
    throw new Error(
      "Cart or payment details changed after zap out was armed. Review checkout before paying."
    )
  }
}
