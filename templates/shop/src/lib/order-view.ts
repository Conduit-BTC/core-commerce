import {
  formatSats as formatSatsInLocale,
  getOrderPublicZapSigner,
  isMerchantOrderAccepted,
  type OrderLifecycle,
  type OrderViewModel,
  isCompletedMerchantStatus,
  isBuyerOrderPaid,
} from "@conduit-markets/core"
import type {
  StatusStepperRow,
  StatusStepperRowStatus,
} from "@conduit-markets/ui"

/** Show controlled copy, never an arbitrary provider response saved in lastError. */
export function getOrderPaymentFailureDetail(
  lifecycle: OrderLifecycle | undefined,
  vm: Pick<OrderViewModel, "paymentStatus" | "merchantStatus" | "phase">
): string | null {
  if (
    lifecycle?.paymentStatus !== "failed" ||
    !lifecycle.lastError ||
    vm.paymentStatus !== "failed" ||
    isBuyerOrderPaid(vm) ||
    vm.phase === "cancelled" ||
    vm.phase === "completed"
  ) {
    return null
  }
  if (
    lifecycle.invoiceStatus === "failed" &&
    lifecycle.lastError ===
      "The zap invoice is not bound to the signed NIP-57 request sent to the callback."
  ) {
    return "The merchant's payment provider returned an invoice that does not match this public zap request. Contact the merchant if this keeps happening."
  }
  return "Payment could not be completed. Try again or contact the merchant if it keeps failing."
}

/**
 * What the wallet answered to an unclear payment (owner decision D3): its own
 * error code, and its message when core judged it short and safe to show.
 */
export function describeUnclearWalletAnswer(
  vm: Pick<OrderViewModel, "unclearWalletAnswer">
): string | null {
  const answer = vm.unclearWalletAnswer
  if (!answer) return null
  return answer.message
    ? `Your wallet answered with code ${answer.code}: "${answer.message}".`
    : `Your wallet answered with code ${answer.code}.`
}

export function getOrderPaymentMethodLabel(
  vm: Pick<OrderViewModel, "checkoutMode" | "publicZapSigner">
): string {
  const signer =
    vm.publicZapSigner ??
    (vm.checkoutMode ? getOrderPublicZapSigner(vm.checkoutMode) : undefined)
  if (signer === "anon") return "Anonymous public zap"
  if (signer === "shopper") return "Public zap as shopper"

  switch (vm.checkoutMode) {
    case "private_checkout":
      return "Private invoice"
    case "external_wallet":
      return "External wallet"
    case "pay_later":
      return "Pay later"
    case "public_zap":
      return "Public zap"
    case "anonymous_public_zap":
      return "Anonymous public zap"
    case "public_zap_as_shopper":
      return "Public zap as shopper"
    case null:
      return "—"
  }
}

// --- Timeline -------------------------------------------------------------

type OrderTimelineRowKey =
  | "order_sent"
  | "invoice"
  | "payment"
  | "receipt"
  | "merchant_confirmation"
  | "fulfillment"
  | "complete"

const TIMELINE_ROW_ORDER: readonly OrderTimelineRowKey[] = [
  "order_sent",
  "invoice",
  "payment",
  "receipt",
  "merchant_confirmation",
  "fulfillment",
  "complete",
] as const

type RowCopy = { title: string; subtitle: string }

const TIMELINE_COPY: Record<
  OrderTimelineRowKey,
  Record<"complete" | "active" | "waiting", RowCopy>
> = {
  order_sent: {
    complete: {
      title: "Order sent to merchant",
      subtitle: "Your order details were delivered over Nostr.",
    },
    active: {
      title: "Sending order to merchant",
      subtitle: "Delivering your order details over Nostr.",
    },
    waiting: {
      title: "Order sent to merchant",
      subtitle: "Your order details will be delivered over Nostr.",
    },
  },
  invoice: {
    complete: {
      title: "Invoice received",
      subtitle: "Merchant returned a Lightning invoice.",
    },
    active: {
      title: "Waiting for invoice",
      subtitle: "Waiting for the merchant to return a Lightning invoice.",
    },
    waiting: {
      title: "Invoice",
      subtitle: "The merchant will return a Lightning invoice.",
    },
  },
  payment: {
    complete: {
      title: "Payment sent",
      subtitle: "The invoice was paid over Lightning.",
    },
    active: {
      title: "Sending payment",
      subtitle: "Paying the invoice over Lightning.",
    },
    waiting: {
      title: "Payment",
      subtitle: "The invoice will be paid over Lightning.",
    },
  },
  receipt: {
    complete: {
      title: "Receipt sent to merchant",
      subtitle: "Payment proof was delivered over Nostr.",
    },
    active: {
      title: "Sending receipt to merchant",
      subtitle: "Delivering payment proof to the merchant over Nostr.",
    },
    waiting: {
      title: "Receipt sent to merchant",
      subtitle: "Payment proof will be delivered over Nostr.",
    },
  },
  merchant_confirmation: {
    complete: {
      title: "Merchant confirmation",
      subtitle: "The merchant confirmed your order.",
    },
    active: {
      title: "Merchant confirmation",
      subtitle: "We're waiting for the merchant to confirm your order.",
    },
    waiting: {
      title: "Merchant confirmation",
      subtitle: "The merchant will confirm your order.",
    },
  },
  fulfillment: {
    complete: {
      title: "Fulfillment / Shipping",
      subtitle: "Your order is on its way.",
    },
    active: {
      title: "Fulfillment / Shipping",
      subtitle: "The merchant is preparing your order.",
    },
    waiting: {
      title: "Fulfillment / Shipping",
      subtitle: "Tracking details will appear here.",
    },
  },
  complete: {
    complete: {
      title: "Complete",
      subtitle: "Your order is complete.",
    },
    active: {
      title: "Complete",
      subtitle: "Your order will be marked complete.",
    },
    waiting: {
      title: "Complete",
      subtitle: "Your order will be marked complete.",
    },
  },
}

/**
 * A pay-now invoice is fetched at checkout from the merchant's Lightning
 * address provider; the merchant itself sends only a pay-later invoice.
 */
const LIGHTNING_ADDRESS_INVOICE_COPY: Record<
  "complete" | "active" | "waiting",
  RowCopy
> = {
  complete: {
    title: "Invoice received",
    subtitle: "The merchant's Lightning address provider issued the invoice.",
  },
  active: {
    title: "Requesting invoice",
    subtitle:
      "Requesting an invoice from the merchant's Lightning address provider.",
  },
  waiting: {
    title: "Invoice",
    subtitle:
      "An invoice will be requested from the merchant's Lightning address provider.",
  },
}

function copyFor(
  key: OrderTimelineRowKey,
  status: StatusStepperRowStatus,
  vm: Pick<OrderViewModel, "checkoutMode">
): RowCopy {
  const state =
    status === "complete"
      ? "complete"
      : status === "waiting"
        ? "waiting"
        : "active"
  if (
    key === "invoice" &&
    (vm.checkoutMode === "private_checkout" ||
      vm.checkoutMode === "external_wallet")
  )
    return LIGHTNING_ADDRESS_INVOICE_COPY[state]
  return TIMELINE_COPY[key][state]
}

/**
 * Paid on the merchant's word alone: its paid status (by hand, from its
 * wallet, or an older one that names neither) is the only evidence, and this
 * app never started a payment receipt.
 * Every buyer path that records a payment of its own starts one, so a receipt
 * that never started was never sent.
 */
function isPaidOnMerchantConfirmationOnly(vm: OrderViewModel): boolean {
  return (
    isBuyerOrderPaid(vm) &&
    vm.proofDeliveryStatus === "not_started" &&
    (vm.paymentEvidence === "merchant_wallet" ||
      vm.paymentEvidence === "merchant_confirmation" ||
      vm.paymentEvidence === "merchant_unstated")
  )
}

/** A receipt that needs a retry is not needed once the merchant confirmed the payment. */
function isReceiptRetryUnneeded(vm: OrderViewModel): boolean {
  return (
    vm.merchantPaymentConfirmed &&
    (vm.proofDeliveryStatus === "retry_needed" ||
      vm.proofDeliveryStatus === "failed")
  )
}

/**
 * Map the merged view-model into the seven timeline row statuses. Pure so it can
 * be unit-tested against each lifecycle/merchant combination.
 */
function computeOrderTimelineStatuses(
  vm: OrderViewModel
): Record<OrderTimelineRowKey, StatusStepperRowStatus> {
  const paid = isBuyerOrderPaid(vm)
  const merchantConfirmed = isMerchantOrderAccepted({
    status: vm.merchantStatus,
    paid: vm.merchantPaymentConfirmed,
  })
  const shipped =
    vm.merchantStatus === "shipped" ||
    isCompletedMerchantStatus(vm.merchantStatus) ||
    !!vm.tracking
  const completed = isCompletedMerchantStatus(vm.merchantStatus)

  // 1. Order sent
  let orderSent: StatusStepperRowStatus = "waiting"
  if (vm.orderDeliveryStatus === "sent") orderSent = "complete"
  else if (vm.orderDeliveryStatus === "pending") orderSent = "in_progress"
  else if (vm.orderDeliveryStatus === "failed") orderSent = "failed"

  // 2. Invoice received
  let invoice: StatusStepperRowStatus = "waiting"
  if (
    vm.invoiceStatus === "received" ||
    vm.invoiceStatus === "manual_required" ||
    paid
  ) {
    invoice = "complete"
  } else if (vm.invoiceStatus === "requesting") {
    invoice = "in_progress"
  } else if (vm.invoiceStatus === "failed") {
    invoice = "failed"
  }

  // 3. Payment sent
  let payment: StatusStepperRowStatus = "waiting"
  if (paid) payment = "complete"
  else if (
    vm.paymentStatus === "paying" ||
    vm.paymentStatus === "manual_required"
  )
    payment = "in_progress"
  else if (vm.paymentStatus === "failed") payment = "failed"
  // Funds may or may not have moved — flag for review, never auto-retry.
  else if (vm.paymentStatus === "ambiguous") payment = "retry_needed"

  // 4. Receipt sent
  let receipt: StatusStepperRowStatus = "waiting"
  if (vm.proofDeliveryStatus === "sent") receipt = "complete"
  else if (vm.proofDeliveryStatus === "pending") receipt = "in_progress"
  else if (isReceiptRetryUnneeded(vm)) receipt = "complete"
  else if (
    vm.proofDeliveryStatus === "retry_needed" ||
    vm.proofDeliveryStatus === "failed"
  )
    receipt = "retry_needed"
  // None was sent and none is needed: the merchant confirmed the payment.
  else if (isPaidOnMerchantConfirmationOnly(vm)) receipt = "complete"
  else if (paid) receipt = "in_progress"

  // 5. Merchant confirmation
  let merchantConfirmation: StatusStepperRowStatus = "waiting"
  if (merchantConfirmed) merchantConfirmation = "complete"
  else if (paid) merchantConfirmation = "in_progress"

  // 6. Fulfillment / shipping
  let fulfillment: StatusStepperRowStatus = "waiting"
  if (shipped) fulfillment = "complete"
  else if (vm.merchantStatus === "processing") fulfillment = "in_progress"

  // 7. Complete
  const complete: StatusStepperRowStatus = completed
    ? "complete"
    : !vm.requiresShipping && merchantConfirmed
      ? "in_progress"
      : "waiting"

  return {
    order_sent: orderSent,
    invoice,
    payment,
    receipt,
    merchant_confirmation: merchantConfirmation,
    fulfillment,
    complete,
  }
}

export function buildOrderTimeline(
  vm: OrderViewModel,
  formatSats: (sats: number) => string = formatSatsInLocale
): StatusStepperRow[] {
  const statuses = computeOrderTimelineStatuses(vm)
  const merchantConfirmedOnly = isPaidOnMerchantConfirmationOnly(vm)
  const rowOrder: readonly OrderTimelineRowKey[] =
    vm.buyerIdentityKind === "guest_ephemeral"
      ? TIMELINE_ROW_ORDER.slice(0, 4)
      : vm.requiresShipping
        ? TIMELINE_ROW_ORDER
        : TIMELINE_ROW_ORDER.filter((key) => key !== "fulfillment")
  return rowOrder.map((key) => {
    const status = statuses[key]
    const copy = copyFor(key, status, vm)
    let title = copy.title
    let subtitle = copy.subtitle
    if (key === "invoice" && vm.flow === "prepaid") {
      title = status === "complete" ? "Paid directly" : "Direct payment"
      subtitle =
        "Paid the merchant directly over Lightning — no invoice needed."
    } else if (
      key === "payment" &&
      vm.paymentStatus === "ambiguous" &&
      !isBuyerOrderPaid(vm)
    ) {
      if (vm.zapReceiptStatus === "receipt_not_observed") {
        title = "Payment not confirmed"
        subtitle =
          "A matching receipt was not observed. If your wallet shows payment, do not pay again."
      } else {
        title = "Payment needs review"
        subtitle =
          "We couldn't confirm this payment moved. Check your wallet, then message the merchant before retrying."
      }
    } else if (key === "payment" && merchantConfirmedOnly) {
      // This app holds no payment of its own, so it does not say one was sent.
      title = "Payment confirmed"
      subtitle =
        vm.paymentEvidence === "merchant_wallet"
          ? "The merchant's wallet confirmed the payment."
          : "The merchant confirmed the payment."
    } else if (
      key === "payment" &&
      status === "complete" &&
      typeof vm.totalSats === "number"
    ) {
      subtitle = `Payment of ${formatSats(vm.totalSats)} was sent over Lightning.`
    } else if (key === "receipt" && merchantConfirmedOnly) {
      title = "No receipt needed"
      subtitle =
        "No payment proof was sent; the merchant has confirmed the payment."
    } else if (key === "receipt" && isReceiptRetryUnneeded(vm)) {
      // It may or may not have reached the merchant; it is not claimed.
      title = "No receipt needed"
      subtitle =
        "The merchant has confirmed the payment, so the receipt does not need to be resent."
    }
    if (key === "fulfillment" && vm.tracking?.number) {
      subtitle = `Tracking: ${vm.tracking.number}`
    }
    return { key, title, subtitle, status }
  })
}
