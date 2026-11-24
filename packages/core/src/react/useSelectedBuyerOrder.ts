// The open buyer order: its stored payment attempt, live payment progress,
// and the paid celebration.
import { useEffect, useMemo, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  getOrderPaymentState,
  subscribeOrderPayment,
} from "../engine/shop/order-payment-service"
import {
  loadBuyerPaymentAttempt,
  withBuyerPaymentAttempt,
  type BuyerOrderRow,
} from "../engine/shop/order-tracking/index"
import { buyerOrderQueryKeys, type BuyerOrders } from "./useBuyerOrders"

/** `requestedOrderId` is the order the URL asks for. */
export function useSelectedBuyerOrder(
  orders: Pick<BuyerOrders, "buyerPubkey" | "refetchLifecycles">,
  selected: BuyerOrderRow | null,
  {
    paymentFocused,
    requestedOrderId: selectedFromUrl,
  }: { paymentFocused: boolean; requestedOrderId: string | undefined }
) {
  const { buyerPubkey: activeBuyerPubkey, refetchLifecycles } = orders
  const queryClient = useQueryClient()
  const [lightningPlaying, setLightningPlaying] = useState(false)
  const priorSelectedPaymentRef = useRef<{
    orderId: string
    paymentStatus: string
  } | null>(null)
  const celebratedOrdersRef = useRef(new Set<string>())

  // Attach the stored payment attempt to the selected order's view-model and
  // subscribe to the live payment service so progress refreshes without reload.
  const paymentAttemptQuery = useQuery({
    queryKey: buyerOrderQueryKeys.paymentAttempt(
      selected?.orderId,
      activeBuyerPubkey,
      selected?.merchantPubkey
    ),
    enabled:
      !!selected?.orderId &&
      (!paymentFocused || selected.orderId === selectedFromUrl),
    queryFn: () =>
      loadBuyerPaymentAttempt({
        orderId: selected!.orderId,
        buyerPubkey: activeBuyerPubkey,
        merchantPubkey: selected!.merchantPubkey,
      }),
  })
  useEffect(() => {
    if (!selected?.orderId) return
    const refreshPaymentState = () => {
      void refetchLifecycles()
      void queryClient.invalidateQueries({
        queryKey: buyerOrderQueryKeys.paymentAttempts(selected.orderId),
      })
    }
    const unsub = subscribeOrderPayment(selected.orderId, refreshPaymentState)
    if (getOrderPaymentState(selected.orderId)) refreshPaymentState()
    return unsub
  }, [queryClient, refetchLifecycles, selected?.orderId])

  const selectedRow = useMemo<BuyerOrderRow | null>(() => {
    if (!selected) return null
    return withBuyerPaymentAttempt(selected, paymentAttemptQuery.data)
  }, [paymentAttemptQuery.data, selected])

  useEffect(() => {
    const current = selectedRow?.lifecycle
    if (!current) return
    const previous = priorSelectedPaymentRef.current
    priorSelectedPaymentRef.current = {
      orderId: current.orderId,
      paymentStatus: current.paymentStatus,
    }
    if (
      current.paymentStatus !== "paid" ||
      getOrderPaymentState(current.orderId)?.lifecycle?.paymentStatus !==
        "paid" ||
      celebratedOrdersRef.current.has(current.orderId)
    ) {
      return
    }
    const observedTransition =
      previous?.orderId === current.orderId && previous.paymentStatus !== "paid"
    if (paymentFocused || observedTransition) {
      celebratedOrdersRef.current.add(current.orderId)
      setLightningPlaying(true)
    }
  }, [paymentFocused, selectedRow])

  return {
    row: selectedRow,
    paidCelebration: lightningPlaying,
    endPaidCelebration: () => setLightningPlaying(false),
  }
}
