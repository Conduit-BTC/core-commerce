// The checkout's order attempt: the buyer identity it is sent under, the
// recovery marker cleared once the order is safe in Orders, and the lookup
// for a saved order that blocks a new one. The checkout screen's own bodies
// over a CheckoutScope.
import type { CartPurchaseGroup } from "../../../protocol/cart/cart-model"
import { hasCheckoutPaymentProgress } from "../../../protocol/checkout/checkout-order-attempt"
import {
  forgetCheckoutOrderAttempt,
  listCheckoutOrderAttemptIds,
} from "../../../platform-web/storage/checkout-order-attempt-store"
import { listSessionGuestOrderIds } from "../../../platform-web/storage/guest-order-identity-store"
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
 * The accepted order no longer needs checkout recovery: clear its marker and
 * forget the attempt, unless the buyer session changed on the way.
 */
export async function resolveCheckoutOrderAttempt(
  scope: CheckoutScope,
  orderId: string,
  isCurrent: () => boolean = scope.shouldContinueBuyerSession
): Promise<void> {
  if (!isCurrent()) {
    throw new Error(
      "The accepted order remains recoverable because the buyer session changed."
    )
  }
  const resolved = await patchOrderLifecycle(orderId, {
    checkoutRecoveryPending: false,
  })
  if (!resolved) {
    throw new Error("The accepted order recovery state could not be saved.")
  }
  if (!isCurrent()) {
    await patchOrderLifecycle(orderId, { checkoutRecoveryPending: true })
    throw new Error(
      "The accepted order remains recoverable because the buyer session changed."
    )
  }
  forgetCheckoutOrderAttempt(orderId)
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
  scope: CheckoutScope,
  orderId: string
): Promise<boolean> {
  const current = await getOrderLifecycle(orderId).catch(() => undefined)
  if (!current || !hasCheckoutPaymentProgress(current)) return false
  await resolveCheckoutOrderAttempt(scope, orderId)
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
