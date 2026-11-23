import type { OrderPaymentTarget } from "./model"

export type CheckoutPaymentRail = "wallet" | "webln"

/**
 * One explicit execution target for one payment attempt.
 *
 * A discriminated union makes implicit rail fallback unrepresentable. Callers
 * must return to buyer review before changing this target.
 */
export type CheckoutPaymentTarget = OrderPaymentTarget

/** Marks a payment outcome that must be checked in the selected wallet first. */
export const AMBIGUOUS_PAYMENT_WARNING =
  "Check your wallet before trying another payment path."

export function isAmbiguousCheckoutPaymentError(error: unknown): boolean {
  return (
    error instanceof Error && error.message.includes(AMBIGUOUS_PAYMENT_WARNING)
  )
}
