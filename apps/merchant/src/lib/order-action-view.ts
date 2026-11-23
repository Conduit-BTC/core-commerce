export interface MerchantOrderCancellationCopy {
  title: string
  description: string
  confirmLabel: string
  warning: string | null
}

interface MerchantOrderCancellationCopyInput {
  actionLabel: string
  buyerInboxKnown: boolean
  merchantPaid: boolean
  paymentObserved: boolean
}

export function getMerchantOrderCancellationCopy({
  actionLabel,
  buyerInboxKnown,
  merchantPaid,
  paymentObserved,
}: MerchantOrderCancellationCopyInput): MerchantOrderCancellationCopy {
  const declining = actionLabel === "Decline order"
  const warning = merchantPaid
    ? "This order is already paid. Cancelling won't return funds — send a manual Lightning refund to the buyer separately."
    : paymentObserved
      ? "Payment has been reported. Verify settlement before cancelling; cancellation won't return funds if the payment settled."
      : null

  let description: string
  if (merchantPaid) {
    description =
      "This records the order as cancelled but does not return funds. Any refund must be sent separately."
  } else if (paymentObserved) {
    description =
      "Payment has been reported. Verify settlement first. Cancelling does not return funds, so any settled payment must be refunded separately."
  } else if (buyerInboxKnown) {
    description = declining
      ? "This records the order as declined and notifies the buyer."
      : "This records the order as cancelled and notifies the buyer."
  } else {
    description = declining
      ? "This records the order as declined in your encrypted order history. Contact the buyer separately if needed."
      : "This records the order as cancelled in your encrypted order history. Contact the buyer separately if needed."
  }

  return {
    title: declining ? "Decline this order?" : "Cancel this order?",
    description,
    confirmLabel: actionLabel,
    warning,
  }
}
