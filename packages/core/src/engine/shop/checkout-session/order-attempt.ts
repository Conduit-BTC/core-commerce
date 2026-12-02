// The checkout's order attempt: the buyer identity it is sent under, the end
// of a send that failed, the recovery marker cleared once the order is safe
// in Orders, and the lookup for a saved order that blocks a new one. The
// checkout screen's own bodies over a CheckoutScope.
import type { CartPurchaseGroup } from "../../../protocol/cart/cart-model"
import { hasCheckoutPaymentProgress } from "../../../protocol/checkout/checkout-order-attempt"
import { shouldPreserveCheckoutOrderAttempt } from "../../../protocol/orders/order-publish-rules"
import {
  forgetCheckoutOrderAttempt,
  listCheckoutOrderAttemptIds,
} from "../../../platform-web/storage/checkout-order-attempt-store"
import { clearCheckoutShippingSession } from "../../../platform-web/storage/checkout-session-store"
import {
  clearSessionGuestOrderSigningIdentity,
  listSessionGuestOrderIds,
} from "../../../platform-web/storage/guest-order-identity-store"
import {
  getOrderLifecycle,
  listOrderLifecycles,
  patchOrderLifecycle,
} from "../../../platform-web/storage-dexie/order-lifecycle"
import { findCheckoutOrderRecovery } from "../checkout-order-attempt"
import { getSessionGuestOrderSigningIdentity } from "../guest-order-identity"
import type { BuyerOrderSigningIdentity } from "../order-publish"
import type { CheckoutScope } from "./scope"

/** The signed-in buyer's signing identity; null, with the signer message shown, when the signer is not ready. */
export function getCheckoutBuyerIdentity(
  scope: CheckoutScope
): BuyerOrderSigningIdentity | null {
  const {
    signedBuyerPubkey,
    signer,
    authSignerReadiness,
    signerBlockedMessage,
    setError,
  } = scope
  if (!signedBuyerPubkey || !signer || authSignerReadiness !== "ready") {
    setError(
      signerBlockedMessage ??
        "Your signer is not ready. Reconnect it, then try again. Nothing was sent."
    )
    return null
  }
  return { kind: "signed_in", pubkey: signedBuyerPubkey, signer }
}

/**
 * The end of a send that failed, for order first and pay now. Once a relay
 * accepted the order (the send got that far, or the saved order says sent),
 * its delivery details leave the checkout draft whichever buyer session is
 * current, as on success. While the session is the one that sent it, the
 * order's id is returned and the flow finishes it (the purchase, Orders);
 * after a session change the buyer is told, and the purchase and the
 * recovery marker stay for Orders. An order no relay accepted ends here: one
 * staged for exact recovery stays fenced and Orders opens on it; any other
 * attempt is forgotten, with pay now's one-time guest key.
 */
export async function endFailedCheckoutSend(
  scope: CheckoutScope,
  failure: {
    error: unknown
    /** Shown when the failure has no message of its own. */
    fallbackMessage: string
    /** Shown when a relay accepted the order but the buyer session changed. */
    sessionChangedMessage: string
    publishedOrderId: string | null
    orderDelivered: boolean
    startOrderPostAcceptanceWork: (() => Promise<unknown>) | null
    /** Pay now's guest key for this order. */
    guestOrderId?: string | null
  }
): Promise<string | null> {
  const {
    shouldContinueBuyerSession,
    paymentInFlight,
    setError,
    setStep,
    navigate,
  } = scope
  const { error, publishedOrderId, orderDelivered } = failure
  void failure.startOrderPostAcceptanceWork?.()
  let stagedOrderReadFailed = false
  const stagedOrder = publishedOrderId
    ? await getOrderLifecycle(publishedOrderId).catch(() => {
        stagedOrderReadFailed = true
        return undefined
      })
    : undefined
  const preserveExactOrderAttempt =
    stagedOrderReadFailed || shouldPreserveCheckoutOrderAttempt(error)
  const acceptedOrder =
    orderDelivered || stagedOrder?.orderDeliveryStatus === "sent"
  if (acceptedOrder && publishedOrderId) clearCheckoutShippingSession()
  const buyerSessionCurrent = shouldContinueBuyerSession()
  if (acceptedOrder && publishedOrderId) {
    if (buyerSessionCurrent) return publishedOrderId
    setError(failure.sessionChangedMessage)
    setStep("payment")
    paymentInFlight.current = false
    return null
  }

  // Failure before a relay accepted the order: a retry cannot create a
  // duplicate unless the order was staged for exact recovery.
  if (
    !stagedOrder &&
    !preserveExactOrderAttempt &&
    !orderDelivered &&
    failure.guestOrderId
  ) {
    clearSessionGuestOrderSigningIdentity(failure.guestOrderId)
  }
  if (!stagedOrder && !preserveExactOrderAttempt && publishedOrderId) {
    forgetCheckoutOrderAttempt(publishedOrderId)
  }
  if (
    !orderDelivered &&
    (stagedOrder?.orderRelayDelivery || preserveExactOrderAttempt)
  ) {
    setError(
      "Order delivery was not confirmed. The staged order remains fenced for exact recovery; do not create another order."
    )
    if (buyerSessionCurrent && stagedOrder) {
      void navigate({
        to: "/orders",
        search: {
          order: stagedOrder.orderId,
          counterparty: stagedOrder.merchantPubkey,
        },
        replace: true,
      })
    }
  } else {
    setError(error instanceof Error ? error.message : failure.fallbackMessage)
  }
  setStep("payment")
  paymentInFlight.current = false
  return null
}

/**
 * The accepted order's cart purchase is consumed, so checkout recovery has
 * nothing left to do: clear its marker and forget the attempt. Callers check
 * the buyer session before they consume (a change there leaves both the
 * purchase and the marker for Orders); once consumed, the marker goes
 * whatever the session is now, so it never points at a purchase that left
 * the cart.
 */
export async function resolveCheckoutOrderAttempt(
  orderId: string
): Promise<void> {
  const resolved = await patchOrderLifecycle(orderId, {
    checkoutRecoveryPending: false,
  })
  if (!resolved) {
    throw new Error("The accepted order recovery state could not be saved.")
  }
  forgetCheckoutOrderAttempt(orderId)
}

/** A discarded unsent order: forget its attempt and this tab's guest key for it. */
export function forgetDiscardedCheckoutOrder(orderId: string): void {
  forgetCheckoutOrderAttempt(orderId)
  clearSessionGuestOrderSigningIdentity(orderId)
}

/** Orders whose checkout, in this tab, is still finishing its own hand-off. */
const handOffs = new Set<string>()
const handOffListeners = new Set<(orderId: string) => void>()

function notifyHandOff(orderId: string): void {
  for (const listener of handOffListeners) listener(orderId)
}

/**
 * The checkout's own work once a relay accepted the order: consume the cart
 * purchase and clear the recovery marker (for pay now, after the payment
 * made progress). Orders holds back the recovery actions that marker offers
 * until this settles, then shows them only if the marker is still set. A
 * failure of `work` is dropped here; the marker stays for Orders.
 */
export function trackCheckoutHandOff(
  orderId: string,
  work: Promise<unknown>
): void {
  handOffs.add(orderId)
  notifyHandOff(orderId)
  void work
    .catch(() => {})
    .finally(() => {
      handOffs.delete(orderId)
      notifyHandOff(orderId)
    })
}

export function isCheckoutHandOffRunning(orderId: string): boolean {
  return handOffs.has(orderId)
}

/** Called with the order id whenever a hand-off starts or settles. */
export function subscribeCheckoutHandOffs(
  listener: (orderId: string) => void
): () => void {
  handOffListeners.add(listener)
  return () => {
    handOffListeners.delete(listener)
  }
}

/** Resolve the attempt once the payment has made progress; false when it has not. */
export async function resolveCheckoutOrderAttemptAfterPaymentProgress(
  orderId: string
): Promise<boolean> {
  const current = await getOrderLifecycle(orderId).catch(() => undefined)
  if (!current || !hasCheckoutPaymentProgress(current)) return false
  await resolveCheckoutOrderAttempt(orderId)
  return true
}

/**
 * A saved order this purchase must be continued from, if any: the remembered
 * checkout attempts, this tab's guest orders and the buyer's saved orders.
 */
export function findCheckoutOrderRecoveryForPurchase({
  purchase: selectedPurchase,
  accountPubkey,
  nowMs: now,
}: {
  purchase: CartPurchaseGroup | undefined
  accountPubkey: string | null
  nowMs: number
}) {
  return findCheckoutOrderRecovery(
    {
      purchase: selectedPurchase,
      accountPubkey,
      nowMs: now,
    },
    {
      listAttemptIds: (nowMs) => listCheckoutOrderAttemptIds(undefined, nowMs),
      listGuestIds: (nowMs) => listSessionGuestOrderIds(undefined, nowMs),
      getGuestPubkey: (orderId, nowMs) =>
        getSessionGuestOrderSigningIdentity(orderId, undefined, nowMs)
          ?.pubkey ?? null,
      getOrder: getOrderLifecycle,
      listBuyerOrders: listOrderLifecycles,
    }
  )
}

/** What checkout says when a saved order for the purchase comes first. */
export function savedCheckoutOrderMessage(ownsOrder: boolean): string {
  return ownsOrder
    ? "A saved order must be continued in Orders before creating another order."
    : "This cart has a saved order under another buyer session. Switch back to that session and recover it in Orders."
}

/**
 * The lookup again, right before a send captures the purchase: the screen's
 * answer may predate an order another tab saved for the same purchase (its
 * delivery unconfirmed, its lines still in the cart). Throws that message.
 */
export async function assertNoSavedOrderForPurchase(
  scope: CheckoutScope,
  purchase: CartPurchaseGroup
): Promise<void> {
  const find =
    scope.deps?.findCheckoutOrderRecoveryForPurchase ??
    findCheckoutOrderRecoveryForPurchase
  const found = await find({
    purchase,
    accountPubkey: scope.isGuestCheckout ? null : scope.signedBuyerPubkey,
    nowMs: Date.now(),
  })
  if (found) throw new Error(savedCheckoutOrderMessage(found.ownsOrder))
}
