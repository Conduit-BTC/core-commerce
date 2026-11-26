import { useEffect, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import {
  isCheckoutHandOffRunning,
  subscribeCheckoutHandOffs,
} from "../engine/shop/checkout-session/order-attempt"
import { buyerOrderQueryKeys } from "./useBuyerOrders"

/**
 * Whether this tab's checkout still hands the buyer's order over. While it
 * does, the recovery actions its marker offers wait. When it settles, the
 * saved order is read again first, so a marker the checkout cleared never
 * shows its actions.
 */
export function useCheckoutHandOffRunning(
  buyerPubkey: string,
  orderId: string
): boolean {
  const queryClient = useQueryClient()
  const [checkoutHandOffRunning, setCheckoutHandOffRunning] = useState(() =>
    isCheckoutHandOffRunning(orderId)
  )
  useEffect(() => {
    let active = true
    const settle = () => {
      void queryClient
        .invalidateQueries({
          queryKey: buyerOrderQueryKeys.lifecycles(buyerPubkey),
        })
        .finally(() => {
          if (active)
            setCheckoutHandOffRunning(isCheckoutHandOffRunning(orderId))
        })
    }
    const unsubscribe = subscribeCheckoutHandOffs((changedOrderId) => {
      if (changedOrderId !== orderId) return
      if (isCheckoutHandOffRunning(changedOrderId))
        setCheckoutHandOffRunning(true)
      else settle()
    })
    // A hand-off that settled between the first render and this subscription.
    if (checkoutHandOffRunning && !isCheckoutHandOffRunning(orderId)) settle()
    return () => {
      active = false
      unsubscribe()
    }
    // Once per order: the first render's value only catches that early end.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buyerPubkey, queryClient, orderId])
  return checkoutHandOffRunning
}
