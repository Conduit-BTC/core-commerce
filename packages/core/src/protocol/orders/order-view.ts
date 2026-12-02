import { getOrderPublicZapSigner } from "../checkout/order-lifecycle-rules"
import {
  isMerchantOrderAccepted,
  isMerchantOrderPaid,
  type OrderFlow,
} from "./order-status"
import { normalizeLightningInvoice } from "../checkout/lightning-invoice"
import { hasUnclearInvoice } from "../checkout/order-payment-rules"
import type { UnclearWalletAnswer } from "../checkout/payment-rails"
import type { BuyerConversationSummary } from "./order-conversation-summary"
import type {
  OrderAddressValidity,
  OrderBuyerIdentityKind,
  OrderDeliveryStatus,
  PaymentEvidenceShown,
} from "./model"
import type {
  OrderCheckoutMode,
  OrderInvoiceStatus,
  OrderLifecycle,
  OrderLifecyclePhase,
  OrderPaymentStatus,
  OrderProofDeliveryStatus,
  OrderPublicZapSigner,
  OrderZapReceiptStatus,
  StoredPaymentAttempt,
} from "../checkout/model"
import type { KnownOrderStatus } from "./order-schema"
import type { OrderSummary } from "./order-summary"
import type { ParsedOrderMessage } from "./order-message"
import type { SourcePriceQuote } from "../pricing"
import type { CartItem, CartItemFulfillment } from "../cart/cart-model"

/**
 * Interpreted, status-first order view-model (CND-122).
 *
 * Merges the durable local lifecycle record (instant, pre-readback) with cached
 * / relay conversation messages and the stored payment attempt into one model
 * the Orders page renders without re-deriving protocol internals at every call
 * site. Local lifecycle wins for fields it owns; relay messages enrich
 * merchant-driven state (confirmation, shipping, completion).
 */

export interface OrderViewItem {
  productId: string
  familyProductId?: string
  selectedSpecifications?: Array<{ key: string; value: string }>
  displayTitle: string
  format: "physical" | "digital"
  quantity: number
  priceAtPurchase: number
  currency: string
  sourcePrice?: SourcePriceQuote
  shippingCostSats?: number
  shippingPolicyQuote?: CartItem["shippingPolicyQuote"]
  shippingAllocatedCostSats?: number
  sourceShippingCost?: SourcePriceQuote
  fulfillment?: CartItemFulfillment
}

export type MerchantInvoiceAction =
  | {
      status: "payable"
      orderId: string
      messageId: string
      createdAt: number
      senderPubkey: string
      recipientPubkey: string
      invoice: string
      paymentHash: string
      expiresAt: number
    }
  | {
      status: "blocked"
      orderId: string
      messageId: string
      createdAt: number
      senderPubkey: string
      recipientPubkey: string
      invoice: string
      paymentHash?: string
      expiresAt: number | null
      reason: string
      canReport: boolean
    }

export interface OrderViewModel {
  orderId: string
  merchantPubkey: string
  buyerIdentityKind: OrderBuyerIdentityKind | null
  checkoutMode: OrderCheckoutMode | null
  /** prepaid (zap-out) vs invoice (order-first); shared with the merchant. */
  flow: OrderFlow
  publicZapSigner: OrderPublicZapSigner | null
  publicZapFallback: boolean
  createdAt: number
  updatedAt: number

  items: OrderViewItem[]
  /** False only when every item was explicitly snapshotted as digital. */
  requiresShipping: boolean
  totalSats: number | null
  currency: string
  shippingAddress: OrderSummary["shippingAddress"]
  contactNote: string | null

  // Buyer-side payment lifecycle (lifecycle record, else derived from messages).
  orderDeliveryStatus: OrderDeliveryStatus
  invoiceStatus: OrderInvoiceStatus
  paymentStatus: OrderPaymentStatus
  proofDeliveryStatus: OrderProofDeliveryStatus
  zapReceiptStatus: OrderZapReceiptStatus
  addressValidity: OrderAddressValidity
  /**
   * What "paid" rests on: the buyer's own checked payment secret, else the
   * merchant's latest paid status message, else (no record on this device)
   * the buyer's own proof message whose secret matches its invoice. Absent
   * when none exists.
   */
  paymentEvidence?: PaymentEvidenceShown

  // Merchant-driven state, observed from the conversation.
  merchantStatus: KnownOrderStatus | null
  /** The merchant's paid status message (by hand or from its wallet) is observed. */
  merchantPaymentConfirmed: boolean
  /** Exact cancellation proven corrected within the observed message set. */
  reopenedCancellationId?: string
  tracking: {
    carrier: string | null
    number: string | null
    url: string | null
  } | null

  phase: OrderLifecyclePhase

  // Technical details (collapsed by default in the UI).
  invoice?: string
  paymentHash?: string
  priorExpiredManualInvoices: NonNullable<
    OrderLifecycle["priorExpiredManualInvoices"]
  >
  preimage?: string
  feeMsats?: number
  zapRequestId?: string
  zapReceiptId?: string

  /** True when the buyer has a concrete next action (drives the list marker). */
  actionNeeded: boolean

  /**
   * On an unclear payment, what the wallet answered: its error code, and its
   * message when short and safe to show. Absent otherwise.
   */
  unclearWalletAnswer?: UnclearWalletAnswer

  /** Latest merchant invoice projected into an Orders-owned action. */
  merchantInvoiceAction: MerchantInvoiceAction | null

  /** Whether any durable lifecycle record backs this model. */
  hasLifecycle: boolean
}

export type ManualInvoiceAccess =
  "none" | "pay" | "report_only" | "receipt_only" | "closed"

/**
 * Keep any saved manual invoice as evidence after the merchant closes the order without
 * continuing to offer it for payment. Cancellation and refund states retain
 * private reporting or public receipt observation for a payment that already happened.
 */
export function deriveManualInvoiceAccess(
  lifecycle: OrderLifecycle | null | undefined,
  merchantStatus: KnownOrderStatus | null,
  effectivePhase: OrderLifecyclePhase | undefined = lifecycle?.phase,
  paymentConfirmed = false
): ManualInvoiceAccess {
  const hasManualInvoice =
    lifecycle?.paymentStatus === "manual_required" && !!lifecycle.invoice
  if (!hasManualInvoice) return "none"

  if (
    paymentConfirmed ||
    effectivePhase === "completed" ||
    isMerchantOrderPaid({ status: merchantStatus })
  ) {
    return "closed"
  }
  if (
    effectivePhase === "cancelled" ||
    merchantStatus === "cancelled" ||
    merchantStatus === "refund_requested"
  ) {
    const publicZapSigner =
      lifecycle.publicZapSigner ??
      getOrderPublicZapSigner(lifecycle.checkoutMode)
    return publicZapSigner ? "receipt_only" : "report_only"
  }
  return "pay"
}

/** Authorize a captured already-paid report against the latest view and stored invoice. */
export function canClaimManualInvoiceReport(
  expected: OrderViewModel,
  current: OrderViewModel,
  lifecycle: OrderLifecycle,
  buyerPubkey: string
): boolean {
  if (
    current.phase === "completed" ||
    current.paymentStatus === "paid" ||
    isMerchantOrderPaid({ status: current.merchantStatus }) ||
    expected.orderId !== current.orderId ||
    expected.merchantPubkey !== current.merchantPubkey ||
    expected.orderId !== lifecycle.orderId ||
    buyerPubkey !== lifecycle.buyerPubkey ||
    expected.merchantPubkey !== lifecycle.merchantPubkey ||
    !expected.invoice ||
    !current.invoice ||
    normalizeLightningInvoice(expected.invoice).toLowerCase() !==
      normalizeLightningInvoice(current.invoice).toLowerCase()
  )
    return false

  const action = current.merchantInvoiceAction
  const unboundReport = action?.status === "blocked" && action.canReport
  const storedInvoice =
    lifecycle.invoice ?? (unboundReport ? action.invoice : undefined)
  if (
    !storedInvoice ||
    normalizeLightningInvoice(storedInvoice).toLowerCase() !==
      normalizeLightningInvoice(expected.invoice).toLowerCase()
  )
    return false

  const access = deriveManualInvoiceAccess(
    lifecycle,
    current.merchantStatus,
    current.phase
  )
  return (
    access === "pay" ||
    access === "report_only" ||
    access === "receipt_only" ||
    (access === "none" && (!!unboundReport || hasUnclearInvoice(lifecycle)))
  )
}

export interface BuildOrderViewModelInput {
  orderId: string
  merchantPubkey?: string
  lifecycle?: OrderLifecycle | null
  conversation?: BuyerConversationSummary | null
  messages?: ParsedOrderMessage[] | null
  paymentAttempt?: StoredPaymentAttempt | null
  nowSeconds?: number
}

export function isCompletedMerchantStatus(
  status: OrderViewModel["merchantStatus"]
): boolean {
  return status === "complete" || status === "delivered"
}

/**
 * Payment is complete from the buyer's perspective when either the local
 * payment lifecycle confirms it or the merchant has published a status that
 * confirms settlement. The latter keeps relay-only and partial-read views
 * consistent when the buyer's local payment record is unavailable.
 */
export function isBuyerOrderPaid(
  vm: Pick<OrderViewModel, "paymentStatus" | "merchantStatus">
): boolean {
  return (
    vm.paymentStatus === "paid" ||
    isMerchantOrderPaid({ status: vm.merchantStatus })
  )
}

/** Best-effort human title from an order item product reference. */
export function deriveItemDisplayTitle(productId: string): string {
  const segments = productId.split(":")
  const tail = segments[segments.length - 1] ?? productId
  const cleaned = tail.replace(/[-_]+/g, " ").trim()
  if (!cleaned) return productId
  return cleaned
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ")
}

/**
 * The merchant has invoiced the order: it says "invoiced", or a merchant
 * invoice is known. An order-first (`pay_later`) checkout only ever holds the
 * merchant's invoice; without a local record, `invoiceStatus` "received" means
 * a merchant payment request is in the conversation.
 */
function isMerchantInvoicedOrder(vm: OrderViewModel): boolean {
  return (
    vm.merchantStatus === "invoiced" ||
    vm.merchantInvoiceAction !== null ||
    (vm.checkoutMode === "pay_later" && !!vm.invoice) ||
    (!vm.hasLifecycle && vm.invoiceStatus === "received")
  )
}

/** Build the seven `StatusStepperRow`s for the order detail timeline. */
/**
 * Coarse bucket for the orders-list phase filter, from the buyer's view: an
 * order is "pending" until the merchant invoices or accepts it or it is paid,
 * then "in_progress" (an invoiced order counts as in progress in both apps).
 * Distinct from `vm.phase`, which treats any sent order as in progress.
 */
export function getOrderFilterPhase(
  vm: OrderViewModel
): "pending" | "in_progress" | "completed" | "cancelled" {
  if (vm.merchantStatus === "cancelled" || vm.phase === "cancelled") {
    return "cancelled"
  }
  if (
    isCompletedMerchantStatus(vm.merchantStatus) ||
    vm.phase === "completed"
  ) {
    return "completed"
  }
  if (
    isBuyerOrderPaid(vm) ||
    isMerchantInvoicedOrder(vm) ||
    vm.merchantStatus === "accepted" ||
    vm.merchantStatus === "processing" ||
    vm.merchantStatus === "shipped" ||
    vm.merchantStatus === "refund_requested"
  ) {
    return "in_progress"
  }
  return "pending"
}

// --- Header status pill ---------------------------------------------------

export interface OrderHeaderStatus {
  tone: "success" | "info" | "warning" | "error" | "neutral"
  primaryLabel: string
  detailLabel: string
  actionNeeded: boolean
  showSpinner: boolean
}

/**
 * The interpreted status pill shown in the list and the detail hero
 * (e.g. `Paid · Receipt sent`, `Pending · Awaiting invoice`).
 */
export function deriveOrderHeaderStatus(vm: OrderViewModel): OrderHeaderStatus {
  const paid = isBuyerOrderPaid(vm)

  if (vm.merchantStatus === "cancelled" || vm.phase === "cancelled") {
    return {
      tone: "neutral",
      primaryLabel: "Cancelled",
      detailLabel: "Order cancelled",
      actionNeeded: false,
      showSpinner: false,
    }
  }
  if (vm.merchantStatus === "refund_requested") {
    return {
      tone: "warning",
      primaryLabel: "Refund requested",
      detailLabel: "Awaiting merchant response",
      actionNeeded: false,
      showSpinner: false,
    }
  }
  if (isCompletedMerchantStatus(vm.merchantStatus)) {
    return {
      tone: "success",
      primaryLabel: "Completed",
      detailLabel: "Delivered",
      actionNeeded: false,
      showSpinner: false,
    }
  }
  if (vm.orderDeliveryStatus === "failed") {
    return {
      tone: "error",
      primaryLabel: "Failed",
      detailLabel: "Order not sent",
      actionNeeded: true,
      showSpinner: false,
    }
  }
  if (vm.merchantInvoiceAction?.status === "blocked" && !paid) {
    return {
      tone: "warning",
      primaryLabel: "Invoice unavailable",
      detailLabel: "Review before paying",
      actionNeeded: true,
      showSpinner: false,
    }
  }
  if (vm.paymentStatus === "failed" && !paid) {
    return {
      tone: "error",
      primaryLabel: "Payment failed",
      detailLabel: "Try payment again",
      actionNeeded: true,
      showSpinner: false,
    }
  }
  if (
    vm.paymentStatus === "ambiguous" &&
    vm.zapReceiptStatus === "receipt_not_observed" &&
    !paid
  ) {
    return {
      tone: "warning",
      primaryLabel: "Payment unclear",
      detailLabel: "Do not pay again",
      actionNeeded: false,
      showSpinner: false,
    }
  }
  if (vm.paymentStatus === "ambiguous" && !paid) {
    return {
      tone: "warning",
      primaryLabel: "Payment unclear",
      detailLabel: "Check wallet before retrying",
      actionNeeded: true,
      showSpinner: false,
    }
  }
  if (vm.paymentStatus === "manual_required" && !paid) {
    return {
      tone: "warning",
      primaryLabel: "Action needed",
      detailLabel: "Pay with external wallet",
      actionNeeded: true,
      showSpinner: false,
    }
  }
  // Shipped is said whether or not the order is paid; it is not payment.
  if (vm.merchantStatus === "shipped") {
    return {
      tone: "info",
      primaryLabel: "In progress",
      detailLabel: "Shipped",
      actionNeeded: false,
      showSpinner: false,
    }
  }
  if (paid) {
    // A receipt that needs a retry is not needed once the merchant confirmed
    // the payment (the resend action's rule); accepting the order is not that.
    const receiptIncomplete =
      !vm.merchantPaymentConfirmed &&
      (vm.proofDeliveryStatus === "retry_needed" ||
        vm.proofDeliveryStatus === "failed")
    // The progress's "Merchant confirmation" step by the same rule: the
    // merchant's paid message, or a paid, accepted or processing status.
    if (
      !receiptIncomplete &&
      isMerchantOrderAccepted({
        status: vm.merchantStatus,
        paid: vm.merchantPaymentConfirmed,
      })
    ) {
      return {
        tone: "info",
        primaryLabel: "In progress",
        detailLabel: "Merchant confirmed",
        actionNeeded: false,
        showSpinner: false,
      }
    }
    if (receiptIncomplete) {
      return {
        tone: "warning",
        primaryLabel: "Paid",
        detailLabel: "Receipt delivery incomplete",
        actionNeeded: true,
        showSpinner: false,
      }
    }
    if (
      vm.proofDeliveryStatus === "sent" &&
      vm.buyerIdentityKind === "guest_ephemeral"
    ) {
      return {
        tone: "success",
        primaryLabel: "Receipt sent",
        detailLabel: "Merchant follow-up uses phone and email",
        actionNeeded: false,
        showSpinner: false,
      }
    }
    return {
      tone: "info",
      primaryLabel: "Merchant confirmation",
      detailLabel: "Waiting for merchant",
      actionNeeded: false,
      showSpinner: true,
    }
  }
  // The buyer's own proof read back with no record here: sent, not paid (D2).
  if (vm.proofDeliveryStatus === "sent") {
    return {
      tone: "info",
      primaryLabel: "Payment proof sent",
      detailLabel: "Waiting for merchant",
      actionNeeded: false,
      showSpinner: true,
    }
  }
  if (vm.merchantStatus === "accepted") {
    return {
      tone: "info",
      primaryLabel: "In progress",
      detailLabel: "Merchant accepted",
      actionNeeded: false,
      showSpinner: false,
    }
  }
  if (vm.paymentStatus === "paying") {
    return {
      tone: "info",
      primaryLabel: "In progress",
      detailLabel: "Sending payment",
      actionNeeded: false,
      showSpinner: true,
    }
  }
  if (vm.invoiceStatus === "received") {
    return {
      tone: "info",
      primaryLabel: "In progress",
      detailLabel: "Invoice ready",
      actionNeeded: false,
      showSpinner: false,
    }
  }
  if (vm.orderDeliveryStatus === "sent") {
    return {
      tone: "warning",
      primaryLabel: "Pending",
      detailLabel: "Awaiting invoice",
      actionNeeded: false,
      showSpinner: false,
    }
  }
  return {
    tone: "neutral",
    primaryLabel: "Pending",
    detailLabel: "Starting order",
    actionNeeded: false,
    showSpinner: false,
  }
}
