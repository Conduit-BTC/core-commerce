// Accepted-order recovery for the buyer: finish saving an accepted order
// (consume its cart purchase), retry the saved order delivery, and continue
// payment for an accepted checkout that never started paying.
import { getOrderLifecycle } from "../../../platform-web/storage-dexie/order-lifecycle"
import {
  groupCartPurchases,
  type CartItem,
} from "../../../protocol/cart/cart-model"
import type {
  CartPurchaseBatches,
  CartPurchaseClaim,
} from "../../../protocol/cart/cart-repository-rules"
import {
  doesCartMatchOrderAttempt,
  hasCheckoutPaymentProgress,
  requiresAcceptedOrderPaymentContinuation,
} from "../../../protocol/checkout/checkout-order-attempt"
import type { OrderLifecycle } from "../../../protocol/checkout/model"
import {
  discardUnsentOrder,
  retryOrderRelayDelivery,
} from "../../runtime/order-relay-delivery"
import {
  forgetDiscardedCheckoutOrder,
  resolveCheckoutOrderAttempt,
} from "../checkout-session/order-attempt"
import {
  retryBuyerOrderPayment,
  type BuyerOrderScope,
  type BuyerPaymentChoice,
} from "./payment-actions"

/** The cart as the screen rendered it (`useCart()`). */
export interface BuyerOrderCart {
  items: CartItem[]
  capturePurchase: (
    purchaseId: string,
    items: CartItem[]
  ) => Promise<CartPurchaseClaim>
  consumePurchase: (claim: CartPurchaseBatches) => Promise<unknown>
}

/** The cart purchase that buys what the order bought, captured; null if none. */
async function captureMatchingPurchase(
  cart: BuyerOrderCart,
  lifecycle: OrderLifecycle
): Promise<CartPurchaseClaim | null> {
  const matching = groupCartPurchases(cart.items).find(
    (purchase) =>
      purchase.merchantPubkey === lifecycle.merchantPubkey &&
      doesCartMatchOrderAttempt(purchase.items, lifecycle.items)
  )
  return matching ? cart.capturePurchase(matching.id, matching.items) : null
}

export async function finishAcceptedOrderRecovery(
  scope: BuyerOrderScope,
  cart: BuyerOrderCart,
  lifecycle = scope.lifecycle
): Promise<void> {
  if (
    !lifecycle ||
    lifecycle.orderDeliveryStatus !== "sent" ||
    lifecycle.buyerPubkey !== scope.buyerPubkey
  ) {
    throw new Error("The accepted order is unavailable for recovery.")
  }
  if (!scope.shouldContinueBuyerSession()) {
    throw new Error("The buyer session changed. Reopen this order to continue.")
  }
  // The batches checkout saved name exactly this order's purchase: consuming
  // them once checkout has removes nothing, and an identical purchase put in
  // the cart since stays. A purchase from an in-memory cart saved its stored
  // removal, applied once whoever applies it first. A record without either
  // matches lines by content.
  const purchase =
    lifecycle.checkoutPurchase ??
    (await captureMatchingPurchase(cart, lifecycle))
  if (purchase) {
    if (!scope.shouldContinueBuyerSession()) {
      throw new Error(
        "The buyer session changed. Reopen this order to continue."
      )
    }
    await cart.consumePurchase(purchase)
  }
  // The session check above is the last one: nothing is awaited between it
  // and the consume (or, with no purchase, the clear), and once the purchase
  // is consumed the marker goes as well, so it never points at a purchase
  // that left the cart.
  await resolveCheckoutOrderAttempt(lifecycle.orderId)
  await scope.refreshLifecycles()
}

export async function retryStagedOrderDelivery(
  scope: BuyerOrderScope,
  cart: BuyerOrderCart
): Promise<void> {
  const lifecycle = scope.lifecycle
  if (!lifecycle?.orderRelayDelivery) {
    throw new Error("The saved encrypted order is unavailable for retry.")
  }
  const retried = await (
    scope.deps?.retryOrderRelayDelivery ?? retryOrderRelayDelivery
  )(lifecycle.orderId, scope.buyerPubkey, {
    allowGuest: !!scope.guestIdentity,
    shouldContinue: scope.shouldContinueBuyerSession,
  })
  await scope.refreshLifecycles()
  if (retried?.orderDeliveryStatus !== "sent") {
    throw new Error(
      "No merchant relay acknowledged the saved order yet. Retry the same order later."
    )
  }
  if (requiresAcceptedOrderPaymentContinuation(retried)) return
  await finishAcceptedOrderRecovery(scope, cart, retried)
}

/**
 * Discard an order no relay accepted and no payment touched, with its staged
 * delivery and checkout marker, so the same cart can be ordered again.
 */
export async function discardUnsentBuyerOrder(
  scope: BuyerOrderScope
): Promise<void> {
  if (!scope.shouldContinueBuyerSession()) {
    throw new Error("The buyer session changed. Reopen this order to continue.")
  }
  await (scope.deps?.discardUnsentOrder ?? discardUnsentOrder)(
    scope.orderId,
    scope.buyerPubkey
  )
  forgetDiscardedCheckoutOrder(scope.orderId)
  await scope.refreshLifecycles()
}

export async function continueAcceptedBuyerCheckout(
  scope: BuyerOrderScope,
  choice: BuyerPaymentChoice,
  cart: BuyerOrderCart
): Promise<void> {
  const lifecycle = scope.lifecycle
  if (!lifecycle || !requiresAcceptedOrderPaymentContinuation(lifecycle)) {
    throw new Error("This checkout no longer needs pre-payment recovery.")
  }

  await retryBuyerOrderPayment(scope, choice)
  const current = await getOrderLifecycle(lifecycle.orderId)
  if (!current) {
    throw new Error("The saved checkout state could not be reloaded.")
  }
  if (!hasCheckoutPaymentProgress(current)) {
    throw new Error(
      "Payment did not start. This order remains recoverable; do not submit another order."
    )
  }
  await finishAcceptedOrderRecovery(scope, cart, current)
}
