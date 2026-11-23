import {
  publishMerchantOrderMessage,
  type PublishMerchantOrderMessageResult,
} from "./merchant-order-publish"
import type { MerchantPaymentConfirmationInput } from "../../protocol/orders/order-payment-release"

interface PaymentConfirmationDependencies {
  publishPaid(
    input: MerchantPaymentConfirmationInput
  ): Promise<PublishMerchantOrderMessageResult | void>
}

/** The paid status the merchant's confirmation by hand publishes. */
export async function publishMerchantPaymentConfirmation(
  input: MerchantPaymentConfirmationInput,
  publish: typeof publishMerchantOrderMessage = publishMerchantOrderMessage
): Promise<PublishMerchantOrderMessageResult> {
  return await publish({
    merchantPubkey: input.merchantPubkey,
    buyerPubkey: input.buyerPubkey,
    orderId: input.orderId,
    type: "status_update",
    tags: [["status", "paid"]],
    payload: { status: "paid", evidence: "merchant_confirmation" },
    delivery: input.delivery,
    signerInteraction: "external",
    authenticatedPubkey: input.authenticatedPubkey,
    shouldContinue: input.shouldContinue,
  })
}

const defaults: PaymentConfirmationDependencies = {
  publishPaid: (input) => publishMerchantPaymentConfirmation(input),
}
/** Settlement confirmation and physical release are separate explicit actions. */
export async function confirmMerchantPayment(
  input: MerchantPaymentConfirmationInput,
  dependencies: PaymentConfirmationDependencies = defaults
): Promise<{
  payment: "confirmed"
  delivery?: PublishMerchantOrderMessageResult
}> {
  const { shouldContinue, ...snapshot } = input
  const captured: MerchantPaymentConfirmationInput = {
    ...structuredClone(snapshot),
    shouldContinue,
  }
  if (
    captured.order &&
    (captured.order.id !== captured.orderId ||
      captured.order.merchantPubkey !== captured.merchantPubkey ||
      captured.order.buyerPubkey !== captured.buyerPubkey)
  )
    throw new Error(
      "Payment confirmation must refer to the exact captured order."
    )
  const delivery = await dependencies.publishPaid(captured)
  return {
    payment: "confirmed",
    ...(delivery ? { delivery } : {}),
  }
}
