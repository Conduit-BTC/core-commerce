// Accepted-order recovery for the buyer: finish saving an accepted order
// (consume its cart purchase), retry the saved order delivery, and continue
// payment for an accepted checkout that never started paying.
import { forgetCheckoutOrderAttempt } from "../../../platform-web/storage/checkout-order-attempt-store"
import {
  getOrderLifecycle,
  patchOrderLifecycle,
} from "../../../platform-web/storage-dexie/order-lifecycle"
import {
  groupCartPurchases,
  type CartItem,
} from "../../../protocol/cart/cart-model"
import type { CartPurchaseClaim } from "../../../protocol/cart/cart-repository-rules"
import {
  doesCartMatchOrderAttempt,
  hasCheckoutPaymentProgress,
  requiresAcceptedOrderPaymentContinuation,
} from "../../../protocol/checkout/checkout-order-attempt"
import { retryOrderRelayDelivery } from "../../runtime/order-relay-delivery"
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
  consumePurchase: (claim: CartPurchaseClaim) => Promise<unknown>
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
  const matchingPurchase = groupCartPurchases(cart.items).find(
    (purchase) =>
      purchase.merchantPubkey === lifecycle.merchantPubkey &&
      doesCartMatchOrderAttempt(purchase.items, lifecycle.items)
  )
  if (matchingPurchase) {
    const claim = await cart.capturePurchase(
      matchingPurchase.id,
      matchingPurchase.items
    )
    if (!scope.shouldContinueBuyerSession()) {
      throw new Error(
        "The buyer session changed. Reopen this order to continue."
      )
    }
    await cart.consumePurchase(claim)
  }
  if (!scope.shouldContinueBuyerSession()) {
    throw new Error("The buyer session changed. Reopen this order to continue.")
  }
  const resolved = await patchOrderLifecycle(lifecycle.orderId, {
    checkoutRecoveryPending: false,
  })
  if (!resolved) {
    throw new Error("The accepted order recovery state could not be saved.")
  }
  if (!scope.shouldContinueBuyerSession()) {
    await patchOrderLifecycle(lifecycle.orderId, {
      checkoutRecoveryPending: true,
    })
    throw new Error("The buyer session changed. Reopen this order to continue.")
  }
  forgetCheckoutOrderAttempt(lifecycle.orderId)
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
