// The saved-order recovery lookup of the checkout session: a saved order for
// the purchase being checked out must be continued in Orders before another
// is sent. While the lookup has no answer for the current scope, checkout
// does not send.
import { useEffect, useState } from "react"
import {
  findCheckoutOrderRecoveryForPurchase,
  type CheckoutNavigate,
} from "../engine/shop/checkout-session/index"
import type { CartPurchaseGroup } from "../protocol/cart/cart-model"
import { getOrderAttemptLinesKey } from "../protocol/checkout/checkout-order-attempt"

export function useCheckoutOrderRecovery({
  cartHydrated,
  authPending,
  accountPubkey,
  isGuestCheckout,
  authGeneration,
  authGenerationRef,
  paymentInFlightRef,
  search,
  selectedPurchase,
  navigate,
  setError,
}: {
  cartHydrated: boolean
  authPending: boolean
  accountPubkey: string | null
  isGuestCheckout: boolean
  authGeneration: number
  authGenerationRef: { readonly current: number }
  paymentInFlightRef: { readonly current: boolean }
  search: { merchant?: string; purchase?: string }
  selectedPurchase: CartPurchaseGroup | undefined
  navigate: CheckoutNavigate
  setError: (message: string | null) => void
}) {
  // What the lookup reads: the buyer, and the purchase's merchant (in its id)
  // and lines (listing, variation, quantity). Other cart changes do not
  // start it again.
  const checkoutRecoveryScope = JSON.stringify([
    authGeneration,
    accountPubkey,
    isGuestCheckout,
    search.merchant ?? null,
    search.purchase ?? null,
    selectedPurchase?.id ?? null,
    selectedPurchase ? getOrderAttemptLinesKey(selectedPurchase.items) : null,
  ])
  const [checkoutRecoveryResolution, setCheckoutRecoveryResolution] = useState<{
    scope: string
    blockingMessage: string | null
  } | null>(null)
  const checkoutRecoveryIsChecking =
    checkoutRecoveryResolution?.scope !== checkoutRecoveryScope
  const checkoutRecoveryBlockingMessage =
    checkoutRecoveryResolution?.scope === checkoutRecoveryScope
      ? checkoutRecoveryResolution.blockingMessage
      : null

  useEffect(() => {
    if (!checkoutRecoveryIsChecking) return
    if (!cartHydrated || authPending || paymentInFlightRef.current) return
    if (!accountPubkey && !isGuestCheckout) return
    let active = true
    const resolveRecovery = async (): Promise<void> => {
      const now = Date.now()
      const found = await findCheckoutOrderRecoveryForPurchase({
        purchase: selectedPurchase,
        accountPubkey,
        nowMs: now,
      })
      if (!active || authGenerationRef.current !== authGeneration) return
      if (paymentInFlightRef.current) return
      if (!found) {
        setCheckoutRecoveryResolution({
          scope: checkoutRecoveryScope,
          blockingMessage: null,
        })
        return
      }
      const blockingMessage = found.ownsOrder
        ? "A saved order must be continued in Orders before creating another order."
        : "This cart has a saved order under another buyer session. Switch back to that session and recover it in Orders."
      setCheckoutRecoveryResolution({
        scope: checkoutRecoveryScope,
        blockingMessage,
      })
      if (found.ownsOrder) {
        void navigate({
          to: "/orders",
          search: {
            order: found.order.orderId,
            counterparty: found.order.merchantPubkey,
          },
          replace: true,
        })
      }
    }
    void resolveRecovery().catch(() => {
      if (!active || authGenerationRef.current !== authGeneration) return
      const blockingMessage =
        "Order recovery state could not be checked. Reload before creating another order."
      setCheckoutRecoveryResolution({
        scope: checkoutRecoveryScope,
        blockingMessage,
      })
      setError(blockingMessage)
    })
    return () => {
      active = false
    }
  }, [
    accountPubkey,
    authGeneration,
    authGenerationRef,
    authPending,
    cartHydrated,
    checkoutRecoveryIsChecking,
    checkoutRecoveryScope,
    isGuestCheckout,
    navigate,
    paymentInFlightRef,
    selectedPurchase,
    setError,
  ])

  return { checkoutRecoveryIsChecking, checkoutRecoveryBlockingMessage }
}
