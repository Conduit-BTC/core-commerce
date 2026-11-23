import type { OrderPaymentTarget } from "./model"
import type { CheckoutPaymentTarget } from "./payment-rails"

export interface CheckoutPaymentTargetOption {
  target: CheckoutPaymentTarget
  value: string
}

/** Persist an automatic rail only after its final click-time readiness check. */
export function getCheckoutOrderPaymentTarget(input: {
  selectedTarget: CheckoutPaymentTarget
  canAutoPay: boolean
  isGuest: boolean
}): OrderPaymentTarget {
  if (input.isGuest || !input.canAutoPay) return { type: "manual" }
  return input.selectedTarget
}

export function getCheckoutPaymentTargetValue(
  target: CheckoutPaymentTarget
): string {
  if (target.type !== "wallet") return target.type
  return `wallet:${encodeURIComponent(target.providerId)}:${encodeURIComponent(target.walletId)}`
}
