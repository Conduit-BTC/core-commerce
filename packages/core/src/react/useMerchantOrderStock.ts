// The seller's manual stock update for the selected order: one mutation over
// the stock workflow (update, republish, retry), its settle and recover steps,
// and the stock panel's handlers.
//
// The Orders screen calls this hook after useMerchantOrder and before
// useMerchantOrderActions, so the stock mutation stays the first of the nine.
import { useMutation } from "@tanstack/react-query"
import {
  recoverMerchantOrderStockUpdate,
  runMerchantOrderStockUpdate,
  settleMerchantOrderStockUpdate,
  type MerchantStockUpdatePayload,
} from "../engine/merchant/fulfilment/index"
import { SignedProductDeliveryError } from "../protocol/catalog/product-publishing-rules"
import {
  applyOrderStockTarget,
  type OrderStockAdjustment,
  type OrderStockTargetMode,
} from "../protocol/catalog/product-stock"
import type { MerchantOrder } from "./useMerchantOrder"

export type MerchantOrderStock = ReturnType<typeof useMerchantOrderStock>

export function useMerchantOrderStock(order: MerchantOrder) {
  const { selected, orderSummary, flash, setStockDelivery } = order
  const { selectedStockDelivery, stockDeliveryCanRetry } = order.stockView
  const orderScope = order.scope

  const stockUpdateMutation = useMutation({
    mutationFn: (payload: MerchantStockUpdatePayload) =>
      runMerchantOrderStockUpdate(orderScope, payload),
    onMutate: (payload) => {
      if (payload.action !== "retry") setStockDelivery(null)
    },
    onSuccess: (result, payload) =>
      settleMerchantOrderStockUpdate(orderScope, result, payload),
    onError: (error, payload) =>
      recoverMerchantOrderStockUpdate(orderScope, error, payload),
  })

  const stockUpdateErrorMessage =
    stockUpdateMutation.error &&
    !(stockUpdateMutation.error instanceof SignedProductDeliveryError)
      ? stockUpdateMutation.error instanceof Error
        ? stockUpdateMutation.error.message
        : "Failed to update listing stock"
      : null

  function updateStock(
    adjustment: OrderStockAdjustment,
    stock: number,
    targetMode: OrderStockTargetMode
  ): void {
    if (!selected || !orderSummary) return
    stockUpdateMutation.mutate({
      action: "update",
      orderId: selected.orderId,
      adjustment: applyOrderStockTarget(adjustment, stock, targetMode),
      orderItems: orderSummary.items,
    })
  }

  function retryStockDelivery(): void {
    if (!selectedStockDelivery) return
    stockUpdateMutation.mutate({
      action: "retry",
      orderId: selectedStockDelivery.orderId,
      adjustment: selectedStockDelivery.adjustment,
      signedEvent: selectedStockDelivery.signedEvent,
      previousNotice: selectedStockDelivery.notice,
    })
  }

  function republishStock(adjustment: OrderStockAdjustment): void {
    if (!selected) return
    stockUpdateMutation.mutate({
      action: "republish",
      orderId: selected.orderId,
      adjustment,
    })
  }

  function dismissStockDelivery(): void {
    if (stockDeliveryCanRetry) {
      flash("Relay retry hidden for now. Reopen this order to resume delivery.")
    }
    setStockDelivery(null)
  }

  return {
    stockUpdateMutation,
    stockUpdateErrorMessage,
    updateStock,
    retryStockDelivery,
    republishStock,
    dismissStockDelivery,
  }
}
