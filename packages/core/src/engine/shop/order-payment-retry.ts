import { getOrderLifecycle } from "../../platform-web/storage-dexie/order-lifecycle"
import { hasCheckoutPaymentProgress } from "../../protocol/checkout/checkout-order-attempt"
import type { OrderPaymentAddressUpdate } from "../../protocol/checkout/order-payment-address"
import {
  runOrderPayment,
  runOrderPaymentWithUpdatedAddress,
  type OrderPaymentContext,
  type OrderPaymentDependencies,
} from "./order-payment-service"

/** Continue the delivered order through the payment service's durable admission checks. */
export async function runOrderRetryPayment(
  context: OrderPaymentContext,
  update?: OrderPaymentAddressUpdate,
  dependencies: Partial<OrderPaymentDependencies> = {}
) {
  const readOrder = dependencies.getOrderLifecycle ?? getOrderLifecycle
  const lifecycle = await readOrder(context.orderId)
  if (
    context.zapMode === "anonymous_public_zap" &&
    lifecycle &&
    hasCheckoutPaymentProgress(lifecycle)
  ) {
    throw new Error(
      "Anonymous public zaps have been retired. Use the private-invoice recovery option for this order."
    )
  }
  // Preserve the saved mode through admission. The payment service converts an
  // unstarted anonymous attempt to a private invoice under its payment claim.
  return update
    ? runOrderPaymentWithUpdatedAddress(context, update, dependencies)
    : runOrderPayment(context, dependencies)
}
