/**
 * What a purchase buys: listing, variation and quantity. The shipping option
 * is not part of it: checkout prepares it anew on each attempt (order first
 * drops it when the shipping read fails), so matching on it let a second
 * order through for the same purchase.
 */
export type OrderAttemptLine = {
  productId: string
  familyProductId?: string
  selectedSpecifications?: Array<{ key: string; value: string }>
  quantity: number
}

/** The lines as one string: lines with the same key buy the same things. */
export function getOrderAttemptLinesKey(
  items: readonly OrderAttemptLine[]
): string {
  return JSON.stringify(
    items
      .map((item) =>
        JSON.stringify({
          productId: item.productId,
          familyProductId: item.familyProductId ?? null,
          selectedSpecifications: [...(item.selectedSpecifications ?? [])].sort(
            (left, right) =>
              `${left.key}\u0000${left.value}`.localeCompare(
                `${right.key}\u0000${right.value}`
              )
          ),
          quantity: item.quantity,
        })
      )
      .sort()
  )
}

export function doesCartMatchOrderAttempt(
  cartItems: readonly OrderAttemptLine[],
  orderItems: readonly OrderAttemptLine[]
): boolean {
  return (
    getOrderAttemptLinesKey(cartItems) === getOrderAttemptLinesKey(orderItems)
  )
}

export function hasCheckoutPaymentProgress(input: {
  paymentStatus: string
  invoiceStatus: string
}): boolean {
  return !(
    input.paymentStatus === "not_started" &&
    input.invoiceStatus === "not_requested"
  )
}

export function requiresAcceptedOrderPaymentContinuation(input: {
  orderDeliveryStatus: string
  checkoutRecoveryPending?: boolean
  checkoutMode: string
  paymentStatus: string
  invoiceStatus: string
}): boolean {
  return (
    input.orderDeliveryStatus === "sent" &&
    input.checkoutRecoveryPending === true &&
    input.checkoutMode !== "pay_later" &&
    !hasCheckoutPaymentProgress(input)
  )
}
