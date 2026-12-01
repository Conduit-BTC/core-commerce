// Buyer order actions: which payment and recovery actions an order offers the
// buyer, and the guards those actions re-check before they touch storage.
import type { CheckoutZapMode } from "../checkout/checkout-payment"
import { requiresAcceptedOrderPaymentContinuation } from "../checkout/checkout-order-attempt"
import {
  hasUnclearInvoice,
  hasUnexpiredUnclearInvoice,
} from "../checkout/order-payment-rules"
import type { OrderLifecycle, OrderPaymentTarget } from "../checkout/model"
import {
  getOrderPublicZapSigner,
  ORDER_PAYMENT_INTERRUPTED_BEFORE_WALLET_ERROR,
  type MerchantInvoiceReopenEvidence,
} from "../checkout/order-lifecycle-rules"
import type { ParsedOrderMessage } from "./order-message"
import {
  deriveManualInvoiceAccess,
  isBuyerOrderPaid,
  type ManualInvoiceAccess,
  type OrderViewModel,
} from "./order-view"

export function getRetryZapMode(lifecycle: OrderLifecycle): CheckoutZapMode {
  if (
    lifecycle.checkoutMode === "anonymous_public_zap" ||
    lifecycle.checkoutMode === "public_zap_as_shopper" ||
    lifecycle.checkoutMode === "private_checkout"
  ) {
    return lifecycle.checkoutMode
  }
  const signer =
    lifecycle.publicZapSigner ?? getOrderPublicZapSigner(lifecycle.checkoutMode)
  if (signer === "anon") return "anonymous_public_zap"
  if (signer === "shopper") return "public_zap_as_shopper"
  return "private_checkout"
}

/** The saved payment target the retry selector starts from. */
export function getPersistedRetryTarget(
  lifecycle?: OrderLifecycle
): OrderPaymentTarget | null {
  const persistedRetryTarget = lifecycle?.paymentTarget ?? null
  const persistedRetryTargetType = persistedRetryTarget?.type ?? null
  const persistedRetryWalletId =
    persistedRetryTarget?.type === "wallet"
      ? persistedRetryTarget.walletId
      : null
  const persistedRetryProviderId =
    persistedRetryTarget?.type === "wallet"
      ? persistedRetryTarget.providerId
      : null
  if (
    persistedRetryTargetType === "wallet" &&
    persistedRetryWalletId !== null &&
    persistedRetryProviderId !== null
  ) {
    return {
      type: "wallet",
      walletId: persistedRetryWalletId,
      providerId: persistedRetryProviderId,
    }
  }
  if (persistedRetryTargetType === "manual") {
    return { type: "manual" }
  }
  if (persistedRetryTargetType === "webln") {
    return { type: "webln" }
  }
  return null
}

/** Whether the order shown as `current` still accepts a new payment attempt. */
export function isGeneralPaymentRetryEligible(
  current: OrderViewModel,
  orderId: string
): boolean {
  return (
    current.orderId === orderId &&
    current.phase !== "cancelled" &&
    current.phase !== "completed" &&
    current.merchantStatus !== "cancelled" &&
    current.merchantStatus !== "refund_requested" &&
    !isBuyerOrderPaid(current)
  )
}

export interface BuyerOrderActionFlags {
  manualInvoiceAccess: ManualInvoiceAccess
  merchantInvoiceReopenEvidence: MerchantInvoiceReopenEvidence | undefined
  boundMerchantInvoiceExpiresAt: number | null
  generalPaymentRetryEligible: boolean
  showRetryPayment: boolean
  recoveredBeforeWallet: boolean
  showAnonPaymentRecovery: boolean
  showAmbiguousPayment: boolean
  /** The unclear attempt's own invoice, still unexpired, is offered for external payment. */
  showUnclearInvoice: boolean
  showExternalWallet: boolean
  /** The merchant's invoice may also be paid with a connected wallet. */
  showMerchantInvoiceWalletPay: boolean
  priorInvoiceChoices: Array<{
    entry: OrderViewModel["priorExpiredManualInvoices"][number]
    index: number
  }>
  showPriorExpiredInvoiceReport: boolean
  autoDetectPublicReceipt: boolean
  publicReceiptNotObserved: boolean
  showResendProof: boolean
  showRetryOrderDelivery: boolean
  showContinueAcceptedCheckout: boolean
  showFinishAcceptedOrderRecovery: boolean
  showPaymentRecoveryAction: boolean
  canRenewExpiredInvoice: boolean
}

/** What the buyer may do with this order now, from the view and the saved lifecycle. */
export function deriveBuyerOrderActions({
  vm,
  lifecycle,
  conversationMessages,
  nowSeconds = Math.floor(Date.now() / 1_000),
  checkoutHandOffRunning = false,
}: {
  vm: OrderViewModel
  lifecycle: OrderLifecycle | undefined
  conversationMessages: ParsedOrderMessage[] | undefined
  nowSeconds?: number
  /**
   * This tab's checkout is still handing the order over: it pays (pay now),
   * consumes the cart purchase and clears the recovery marker itself, so the
   * marker's recovery actions wait until it settles.
   */
  checkoutHandOffRunning?: boolean
}): BuyerOrderActionFlags {
  const manualInvoiceAccess = deriveManualInvoiceAccess(
    lifecycle,
    vm.merchantStatus,
    vm.phase,
    vm.paymentStatus === "paid"
  )
  const merchantInvoiceReopenEvidence =
    vm.reopenedCancellationId && conversationMessages
      ? {
          cancellationEventId: vm.reopenedCancellationId,
          messages: conversationMessages,
        }
      : undefined
  const boundMerchantInvoiceExpiresAt =
    lifecycle?.checkoutMode === "pay_later" &&
    lifecycle.invoiceStatus === "manual_required" &&
    lifecycle.paymentStatus === "manual_required"
      ? (lifecycle.invoiceExpiresAt ?? null)
      : null

  const generalPaymentRetryEligible =
    vm.phase !== "cancelled" &&
    vm.phase !== "completed" &&
    vm.merchantStatus !== "cancelled" &&
    vm.merchantStatus !== "refund_requested" &&
    !isBuyerOrderPaid(vm)
  const showRetryPayment =
    vm.paymentStatus === "failed" && generalPaymentRetryEligible
  const recoveredBeforeWallet =
    lifecycle?.lastError === ORDER_PAYMENT_INTERRUPTED_BEFORE_WALLET_ERROR
  const showAnonPaymentRecovery =
    showRetryPayment &&
    vm.publicZapSigner === "anon" &&
    lifecycle?.invoiceStatus === "failed"
  const showAmbiguousPayment = vm.paymentStatus === "ambiguous"
  // Only the invoice the unclear attempt used: it settles once, so paying it
  // again cannot double-charge. No new invoice is fetched from this state.
  // Offered for payment until it expires; a payment made to it can be
  // reported after that too, as a manual invoice's can.
  const unclearInvoice =
    generalPaymentRetryEligible &&
    showAmbiguousPayment &&
    !!lifecycle &&
    vm.invoice === lifecycle.invoice &&
    hasUnclearInvoice(lifecycle)
  const showUnclearInvoice =
    unclearInvoice && hasUnexpiredUnclearInvoice(lifecycle!, nowSeconds)
  const showExternalWallet =
    unclearInvoice ||
    (manualInvoiceAccess !== "closed" &&
      manualInvoiceAccess !== "report_only" &&
      manualInvoiceAccess !== "receipt_only" &&
      (vm.paymentStatus === "manual_required" || !!vm.merchantInvoiceAction))
  const showMerchantInvoiceWalletPay =
    showExternalWallet &&
    vm.merchantInvoiceAction?.status === "payable" &&
    vm.buyerIdentityKind !== "guest_ephemeral"
  const priorInvoiceChoices = vm.priorExpiredManualInvoices
    .map((entry, index) => ({ entry, index }))
    .filter(
      ({ entry }) =>
        !vm.invoice || entry.invoice.toLowerCase() !== vm.invoice.toLowerCase()
    )
  const showPriorExpiredInvoiceReport =
    priorInvoiceChoices.length > 0 &&
    !vm.publicZapSigner &&
    (lifecycle?.checkoutMode === "private_checkout" ||
      lifecycle?.checkoutMode === "external_wallet") &&
    lifecycle?.paymentTarget?.type === "manual" &&
    (vm.invoice
      ? vm.invoiceStatus === "manual_required" &&
        vm.paymentStatus === "manual_required" &&
        priorInvoiceChoices.length > 0
      : vm.invoiceStatus === "failed" && vm.paymentStatus === "failed") &&
    vm.paymentStatus !== "paid" &&
    vm.paymentStatus !== "paying" &&
    vm.paymentStatus !== "ambiguous" &&
    vm.phase !== "completed" &&
    !isBuyerOrderPaid(vm)
  const autoDetectPublicReceipt =
    !!vm.publicZapSigner && vm.zapReceiptStatus === "waiting"
  const publicReceiptNotObserved =
    !!vm.publicZapSigner && vm.zapReceiptStatus === "receipt_not_observed"
  // Once the merchant confirmed the payment, the receipt is not needed.
  const showResendProof =
    vm.paymentStatus === "paid" &&
    !vm.merchantPaymentConfirmed &&
    (vm.proofDeliveryStatus === "retry_needed" ||
      vm.proofDeliveryStatus === "failed")
  const showRetryOrderDelivery =
    lifecycle?.orderDeliveryStatus === "pending" &&
    !!lifecycle.orderRelayDelivery
  const continuationNeeded =
    !!lifecycle && requiresAcceptedOrderPaymentContinuation(lifecycle)
  const showContinueAcceptedCheckout =
    continuationNeeded && !checkoutHandOffRunning
  const showFinishAcceptedOrderRecovery =
    lifecycle?.orderDeliveryStatus === "sent" &&
    lifecycle.checkoutRecoveryPending === true &&
    !continuationNeeded &&
    !checkoutHandOffRunning
  const showPaymentRecoveryAction =
    showRetryPayment || showContinueAcceptedCheckout
  const canRenewExpiredInvoice =
    (lifecycle?.checkoutMode === "private_checkout" ||
      lifecycle?.checkoutMode === "external_wallet") &&
    lifecycle.publicZapSigner === undefined &&
    lifecycle.paymentTarget?.type === "manual"

  return {
    manualInvoiceAccess,
    merchantInvoiceReopenEvidence,
    boundMerchantInvoiceExpiresAt,
    generalPaymentRetryEligible,
    showRetryPayment,
    recoveredBeforeWallet,
    showAnonPaymentRecovery,
    showAmbiguousPayment,
    showUnclearInvoice,
    showExternalWallet,
    showMerchantInvoiceWalletPay,
    priorInvoiceChoices,
    showPriorExpiredInvoiceReport,
    autoDetectPublicReceipt,
    publicReceiptNotObserved,
    showResendProof,
    showRetryOrderDelivery,
    showContinueAcceptedCheckout,
    showFinishAcceptedOrderRecovery,
    showPaymentRecoveryAction,
    canRenewExpiredInvoice,
  }
}

/** Whether the chosen earlier expired invoice may still be reported as paid. */
export function isPriorExpiredInvoiceReportable(
  vm: OrderViewModel,
  lifecycle: OrderLifecycle | undefined,
  prior: OrderViewModel["priorExpiredManualInvoices"][number] | undefined
): prior is OrderViewModel["priorExpiredManualInvoices"][number] {
  return !(
    !prior ||
    vm.publicZapSigner ||
    (lifecycle?.checkoutMode !== "private_checkout" &&
      lifecycle?.checkoutMode !== "external_wallet") ||
    lifecycle?.paymentTarget?.type !== "manual" ||
    (vm.invoice
      ? vm.invoiceStatus !== "manual_required" ||
        vm.paymentStatus !== "manual_required" ||
        vm.invoice.toLowerCase() === prior.invoice.toLowerCase()
      : vm.invoiceStatus !== "failed" || vm.paymentStatus !== "failed") ||
    vm.paymentStatus === "paid" ||
    vm.paymentStatus === "paying" ||
    vm.paymentStatus === "ambiguous" ||
    vm.phase === "completed" ||
    isBuyerOrderPaid(vm)
  )
}

/** Claim authority for an earlier-invoice report, against the latest view and stored lifecycle. */
export function canClaimPriorExpiredInvoiceReport({
  orderId,
  merchantPubkey,
  buyerPubkey,
  current,
  lifecycle,
  prior,
}: {
  orderId: string
  merchantPubkey: string
  buyerPubkey: string
  current: OrderViewModel
  lifecycle: OrderLifecycle
  prior: OrderViewModel["priorExpiredManualInvoices"][number]
}): boolean {
  return (
    current.orderId === orderId &&
    (current.invoice === undefined ||
      (current.invoiceStatus === "manual_required" &&
        current.paymentStatus === "manual_required" &&
        current.invoice.toLowerCase() !== prior.invoice.toLowerCase())) &&
    current.priorExpiredManualInvoices.some(
      (entry) =>
        entry.invoice.toLowerCase() === prior.invoice.toLowerCase() &&
        entry.paymentHash.toLowerCase() === prior.paymentHash.toLowerCase()
    ) &&
    lifecycle.buyerPubkey === buyerPubkey &&
    lifecycle.merchantPubkey === merchantPubkey &&
    (lifecycle.invoice === undefined
      ? lifecycle.invoiceStatus === "failed" &&
        lifecycle.paymentStatus === "failed"
      : lifecycle.invoiceStatus === "manual_required" &&
        lifecycle.paymentStatus === "manual_required" &&
        lifecycle.invoice.toLowerCase() !== prior.invoice.toLowerCase()) &&
    lifecycle.checkoutMode !== "pay_later" &&
    lifecycle.publicZapSigner === undefined &&
    lifecycle.paymentTarget?.type === "manual" &&
    !lifecycle.paymentClaimId &&
    !lifecycle.proofDeliveryClaimId &&
    lifecycle.proofDeliveryStatus === "not_started" &&
    !["paid", "completed"].includes(current.paymentStatus) &&
    !["paid", "completed"].includes(current.merchantStatus ?? "")
  )
}

/** Whether the stored and shown invoice are still the expired one the buyer chose to renew. */
export function isRenewableInvoiceUnchanged({
  lifecycle,
  expectedInvoice,
  retryTargetType,
  zapMode,
  current,
}: {
  lifecycle: OrderLifecycle | undefined
  expectedInvoice: string
  retryTargetType: OrderPaymentTarget["type"]
  zapMode: CheckoutZapMode
  current: OrderViewModel
}): boolean {
  return !(
    !lifecycle ||
    lifecycle.invoice?.toLowerCase() !== expectedInvoice.toLowerCase() ||
    lifecycle.paymentTarget?.type !== "manual" ||
    lifecycle.paymentTarget.type !== retryTargetType ||
    (lifecycle.checkoutMode !== zapMode &&
      !(
        lifecycle.checkoutMode === "external_wallet" &&
        zapMode === "private_checkout"
      )) ||
    lifecycle.publicZapSigner !== undefined ||
    current.invoice?.toLowerCase() !== expectedInvoice.toLowerCase()
  )
}
