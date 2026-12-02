import {
  decodeLightningInvoicePaymentHash,
  normalizeLightningInvoice,
} from "../../../protocol/checkout/lightning-invoice"
import {
  deriveOrderFlow,
  getEffectiveMerchantOrderStatus,
  getMerchantPaymentEvidence,
  isMerchantOrderPaid,
  orderFlowFromCheckoutMode,
  type OrderFlow,
} from "../../../protocol/orders/order-status"
import {
  extractOrderSummary,
  type OrderSummary,
} from "../../../protocol/orders/order-summary"
import { isKnownOrderStatus } from "../../../protocol/orders/order-schema"
import { validateLightningInvoiceForPayment } from "../../wallet/lightning-network"
import { getUnclearWalletAnswer } from "../../../protocol/checkout/payment-rails"
import type { OrderDeliveryStatus } from "../../../protocol/orders/model"
import type {
  OrderInvoiceStatus,
  OrderLifecycle,
  OrderLifecyclePhase,
  OrderPaymentStatus,
  OrderProofDeliveryStatus,
  OrderZapReceiptStatus,
} from "../../../protocol/checkout/model"
import type { ParsedOrderMessage } from "../../../protocol/orders/order-message"
import type { CartItemFulfillment } from "../../../protocol/cart/cart-model"
import {
  type OrderViewItem,
  type MerchantInvoiceAction,
  type OrderViewModel,
  type BuildOrderViewModelInput,
  isCompletedMerchantStatus,
  isBuyerOrderPaid,
  deriveItemDisplayTitle,
} from "../../../protocol/orders/order-view"

type MerchantStatusProjection = {
  status: OrderViewModel["merchantStatus"]
  reopenedCancellationId?: string
}

function projectMerchantStatus(
  messages: ParsedOrderMessage[] | undefined,
  merchantPubkey: string | undefined,
  buyerPubkey: string | undefined,
  fallback: string | null
): MerchantStatusProjection {
  if (messages && merchantPubkey && buyerPubkey) {
    const projection = getEffectiveMerchantOrderStatus(messages, {
      merchantPubkey,
      buyerPubkey,
    })
    if (projection.knownStatus) {
      return {
        status: projection.knownStatus,
        ...(projection.reopenedCancellationId
          ? { reopenedCancellationId: projection.reopenedCancellationId }
          : {}),
      }
    }
  }
  return {
    status: fallback && isKnownOrderStatus(fallback) ? fallback : null,
  }
}

function deriveMerchantInvoiceAction({
  orderId,
  lifecycle,
  summary,
  merchantStatus,
  merchantPaymentConfirmed,
  effectivePhase,
  nowSeconds,
}: {
  orderId: string
  lifecycle: OrderLifecycle | null | undefined
  summary: OrderSummary | null
  merchantStatus: OrderViewModel["merchantStatus"]
  merchantPaymentConfirmed: boolean
  effectivePhase: OrderLifecyclePhase
  nowSeconds: number
}): MerchantInvoiceAction | null {
  const evidence = summary?.latestMerchantInvoice
  if (
    !lifecycle ||
    lifecycle.checkoutMode !== "pay_later" ||
    lifecycle.orderDeliveryStatus !== "sent" ||
    !evidence ||
    evidence.orderId !== orderId ||
    lifecycle.paymentStatus === "paid" ||
    merchantPaymentConfirmed ||
    isMerchantOrderPaid({ status: merchantStatus }) ||
    effectivePhase === "completed" ||
    effectivePhase === "cancelled" ||
    merchantStatus === "cancelled" ||
    merchantStatus === "refund_requested" ||
    isCompletedMerchantStatus(merchantStatus)
  ) {
    return null
  }

  const invoice = normalizeLightningInvoice(evidence.invoice)
  const sameActiveInvoice =
    lifecycle.invoiceStatus === "manual_required" &&
    lifecycle.paymentStatus === "manual_required" &&
    !!lifecycle.invoice &&
    normalizeLightningInvoice(lifecycle.invoice).toLowerCase() ===
      invoice.toLowerCase()
  const awaitingMerchantInvoice =
    lifecycle.invoiceStatus === "not_requested" &&
    lifecycle.paymentStatus === "not_started" &&
    !lifecycle.invoice
  if (!awaitingMerchantInvoice && !sameActiveInvoice) return null

  const common = {
    orderId,
    messageId: evidence.messageId,
    createdAt: evidence.createdAt,
    senderPubkey: evidence.senderPubkey,
    recipientPubkey: evidence.recipientPubkey,
    invoice,
  }
  if (lifecycle.totalMsats <= 0) {
    return {
      ...common,
      status: "blocked",
      expiresAt: null,
      reason: "This order does not require a Lightning payment.",
      canReport: false,
    }
  }

  const paymentHash = decodeLightningInvoicePaymentHash(invoice)
  if (!paymentHash) {
    return {
      ...common,
      status: "blocked",
      expiresAt: null,
      reason:
        "The invoice returned by the merchant is missing a valid payment hash.",
      canReport: false,
    }
  }

  const validation = validateLightningInvoiceForPayment({
    invoice,
    expectedAmountMsats: lifecycle.totalMsats,
    nowSeconds,
  })
  if (!validation.ok) {
    const reportValidation = validateLightningInvoiceForPayment({
      invoice,
      expectedAmountMsats: lifecycle.totalMsats,
      nowSeconds,
      allowExpired: true,
    })
    return {
      ...common,
      status: "blocked",
      paymentHash,
      expiresAt: validation.metadata.expiresAt,
      reason: validation.reason,
      canReport: reportValidation.ok,
    }
  }

  return {
    ...common,
    status: "payable",
    paymentHash,
    expiresAt: validation.metadata.expiresAt!,
  }
}

export function buildOrderViewModel(
  input: BuildOrderViewModelInput
): OrderViewModel {
  const { lifecycle, conversation } = input
  const messages = input.messages ?? conversation?.messages ?? undefined

  // The merchant is the order's, not whoever sent the first order message;
  // with no record, the buyer is the author of an order sent to it.
  const merchantPubkey =
    lifecycle?.merchantPubkey ??
    input.merchantPubkey ??
    conversation?.merchantPubkey ??
    ""
  const buyerPubkey =
    lifecycle?.buyerPubkey ??
    messages?.find(
      (message) =>
        message.type === "order" &&
        (!merchantPubkey || message.recipientPubkey === merchantPubkey)
    )?.senderPubkey ??
    messages?.find(
      (message) =>
        message.type === "status_update" &&
        message.senderPubkey === merchantPubkey
    )?.recipientPubkey ??
    ""
  const summary: OrderSummary | null = messages
    ? extractOrderSummary(
        messages,
        buyerPubkey && merchantPubkey
          ? { buyerPubkey, merchantPubkey }
          : undefined
      )
    : null

  const paymentAttempt =
    input.paymentAttempt?.orderId === input.orderId &&
    input.paymentAttempt.buyerPubkey === buyerPubkey &&
    input.paymentAttempt.merchantPubkey === merchantPubkey
      ? input.paymentAttempt
      : null

  // --- Items / totals -----------------------------------------------------
  const items: OrderViewItem[] = lifecycle
    ? lifecycle.items.map((item) => ({
        productId: item.productId,
        familyProductId: item.familyProductId,
        selectedSpecifications: item.selectedSpecifications?.map(
          (specification) => ({ ...specification })
        ),
        displayTitle:
          item.title?.trim() || deriveItemDisplayTitle(item.productId),
        format: item.format ?? "physical",
        quantity: item.quantity,
        priceAtPurchase: item.priceAtPurchase,
        currency: item.currency,
        shippingPolicyQuote: item.shippingPolicyQuote,
        shippingAllocatedCostSats: item.shippingAllocatedCostSats,
        ...(item.sourcePrice ? { sourcePrice: item.sourcePrice } : {}),
        ...(item.shippingCostSats !== undefined
          ? { shippingCostSats: item.shippingCostSats }
          : {}),
        ...(item.sourceShippingCost
          ? { sourceShippingCost: item.sourceShippingCost }
          : {}),
        ...((item as typeof item & { fulfillment?: CartItemFulfillment })
          .fulfillment
          ? {
              fulfillment: (
                item as typeof item & { fulfillment: CartItemFulfillment }
              ).fulfillment,
            }
          : {}),
      }))
    : (summary?.items ?? []).map((item) => ({
        productId: item.productId,
        familyProductId: item.familyProductId,
        selectedSpecifications: item.selectedSpecifications?.map(
          (specification) => ({ ...specification })
        ),
        displayTitle:
          item.title?.trim() || deriveItemDisplayTitle(item.productId),
        format: item.format,
        quantity: item.quantity,
        priceAtPurchase: item.priceAtPurchase,
        currency: item.currency,
        shippingPolicyQuote: item.shippingPolicyQuote,
        shippingAllocatedCostSats: item.shippingAllocatedCostSats,
        ...(item.sourcePrice ? { sourcePrice: item.sourcePrice } : {}),
        ...(item.shippingCostSats !== undefined
          ? { shippingCostSats: item.shippingCostSats }
          : {}),
        ...(item.sourceShippingCost
          ? { sourceShippingCost: item.sourceShippingCost }
          : {}),
        ...((item as typeof item & { fulfillment?: CartItemFulfillment })
          .fulfillment
          ? {
              fulfillment: (
                item as typeof item & { fulfillment: CartItemFulfillment }
              ).fulfillment,
            }
          : {}),
      }))

  const totalSats = lifecycle?.totalSats ?? (summary ? summary.subtotal : null)

  // --- Buyer-side statuses (lifecycle wins; else derive from messages) ----
  const hasOrderMessage = !!summary && summary.items.length > 0
  const orderDeliveryStatus: OrderDeliveryStatus =
    lifecycle?.orderDeliveryStatus ?? (hasOrderMessage ? "sent" : "not_started")

  const invoiceFromMessages = summary?.invoiceSent ?? false
  const baseInvoiceStatus: OrderInvoiceStatus =
    lifecycle?.invoiceStatus ??
    (invoiceFromMessages ? "received" : "not_requested")

  const proofFromMessages = summary?.paymentProofReceived ?? false
  // A shipping update is not payment; only the merchant's "paid" status is.
  // With no record here the buyer's own proof message is a proof sent, not
  // paid: only the seller's wallet check or the seller marks it paid (D2).
  const merchantPaymentConfirmed = summary?.paymentConfirmed === true
  const basePaymentStatus: OrderPaymentStatus = merchantPaymentConfirmed
    ? "paid"
    : (lifecycle?.paymentStatus ?? "not_started")

  const proofDeliveryStatus: OrderProofDeliveryStatus =
    lifecycle?.proofDeliveryStatus ??
    paymentAttempt?.proofDeliveryStatus ??
    (proofFromMessages ? "sent" : "not_started")

  const zapReceiptStatus: OrderZapReceiptStatus =
    lifecycle?.zapReceiptStatus ?? "not_applicable"

  const merchantStatusProjection = projectMerchantStatus(
    messages,
    merchantPubkey,
    buyerPubkey,
    conversation?.status ?? null
  )
  const merchantStatus = merchantStatusProjection.status
  // With no record here and no merchant confirmation, the buyer's own proof
  // message is named when its secret matches its invoice; it is a proof
  // sent, not paid. A proof that only names a zap receipt shows none.
  const ownProofEvidence =
    !lifecycle &&
    !merchantPaymentConfirmed &&
    summary?.paymentProofSecretMatches
      ? "buyer_proof"
      : undefined
  const merchantEvidence =
    messages && merchantPubkey && buyerPubkey
      ? getMerchantPaymentEvidence(messages, { merchantPubkey, buyerPubkey })
      : undefined
  const paymentEvidence =
    lifecycle?.paymentStatus === "paid" &&
    lifecycle.paymentEvidence === "payment_secret"
      ? "payment_secret"
      : (merchantEvidence ?? ownProofEvidence)
  const basePaymentPaid = isBuyerOrderPaid({
    paymentStatus: basePaymentStatus,
    merchantStatus,
  })

  const tracking =
    summary &&
    (summary.trackingCarrier || summary.trackingNumber || summary.trackingUrl)
      ? {
          carrier: summary.trackingCarrier,
          number: summary.trackingNumber,
          url: summary.trackingUrl,
        }
      : null

  const phase: OrderLifecyclePhase =
    merchantStatus === "cancelled"
      ? "cancelled"
      : isCompletedMerchantStatus(merchantStatus)
        ? "completed"
        : lifecycle?.phase === "cancelled" &&
            merchantStatusProjection.reopenedCancellationId
          ? basePaymentPaid || merchantStatus !== "pending"
            ? "in_progress"
            : "pending"
          : lifecycle?.phase === "completed" || lifecycle?.phase === "cancelled"
            ? lifecycle.phase
            : basePaymentPaid
              ? "in_progress"
              : (lifecycle?.phase ??
                (orderDeliveryStatus === "sent" ? "in_progress" : "pending"))

  const merchantInvoiceAction = deriveMerchantInvoiceAction({
    orderId: input.orderId,
    lifecycle,
    summary,
    merchantStatus,
    merchantPaymentConfirmed,
    effectivePhase: phase,
    nowSeconds: input.nowSeconds ?? Math.floor(Date.now() / 1_000),
  })
  const invoiceStatus: OrderInvoiceStatus =
    merchantInvoiceAction?.status === "payable"
      ? "manual_required"
      : merchantInvoiceAction?.status === "blocked"
        ? "failed"
        : baseInvoiceStatus
  const paymentStatus: OrderPaymentStatus =
    merchantInvoiceAction?.status === "payable"
      ? "manual_required"
      : basePaymentStatus
  const paymentPaid = isBuyerOrderPaid({
    paymentStatus,
    merchantStatus,
  })

  const publicReceiptNotObserved =
    paymentStatus === "ambiguous" && zapReceiptStatus === "receipt_not_observed"
  const unclearWalletAnswer =
    paymentStatus === "ambiguous"
      ? getUnclearWalletAnswer(lifecycle?.lastError)
      : null
  const actionNeeded =
    orderDeliveryStatus === "failed" ||
    (!paymentPaid &&
      (invoiceStatus === "failed" ||
        paymentStatus === "manual_required" ||
        paymentStatus === "failed" ||
        (paymentStatus === "ambiguous" && !publicReceiptNotObserved))) ||
    // Once the merchant confirmed the payment, no receipt needs resending.
    (!merchantPaymentConfirmed &&
      (proofDeliveryStatus === "retry_needed" ||
        proofDeliveryStatus === "failed"))

  // Buyer knows the flow authoritatively from checkoutMode; fall back to the
  // merchant-side heuristic when there's no lifecycle record (relay-only view).
  const flow: OrderFlow = lifecycle?.checkoutMode
    ? orderFlowFromCheckoutMode(lifecycle.checkoutMode)
    : deriveOrderFlow({
        status: null,
        paymentObserved: paymentStatus === "paid",
        invoiceSent:
          invoiceStatus === "received" || invoiceStatus === "manual_required",
      })

  return {
    orderId: input.orderId,
    merchantPubkey,
    buyerIdentityKind:
      lifecycle?.buyerIdentityKind ?? summary?.buyerIdentityKind ?? null,
    checkoutMode: lifecycle?.checkoutMode ?? null,
    flow,
    publicZapSigner: lifecycle?.publicZapSigner ?? null,
    publicZapFallback: lifecycle?.publicZapFallback === true,
    createdAt: lifecycle?.createdAt ?? conversation?.latestAt ?? Date.now(),
    updatedAt: lifecycle?.updatedAt ?? conversation?.latestAt ?? Date.now(),
    items,
    requiresShipping:
      items.length === 0 || items.some((item) => item.format !== "digital"),
    totalSats,
    currency: lifecycle?.currency ?? summary?.currency ?? "SATS",
    shippingAddress:
      lifecycle?.shippingAddress ?? summary?.shippingAddress ?? null,
    contactNote: lifecycle?.contactNote ?? summary?.orderNote ?? null,
    orderDeliveryStatus,
    invoiceStatus,
    paymentStatus,
    proofDeliveryStatus,
    zapReceiptStatus,
    addressValidity: lifecycle?.addressValidity ?? "not_required",
    ...(paymentEvidence ? { paymentEvidence } : {}),
    merchantStatus,
    merchantPaymentConfirmed,
    ...(merchantStatusProjection.reopenedCancellationId
      ? {
          reopenedCancellationId:
            merchantStatusProjection.reopenedCancellationId,
        }
      : {}),
    tracking,
    phase,
    invoice:
      merchantInvoiceAction?.invoice ??
      lifecycle?.invoice ??
      paymentAttempt?.invoice,
    priorExpiredManualInvoices: (
      lifecycle?.priorExpiredManualInvoices ?? []
    ).filter(
      (entry, index, entries) =>
        entries.findIndex(
          (candidate) =>
            candidate.invoice.toLowerCase() === entry.invoice.toLowerCase() &&
            candidate.paymentHash.toLowerCase() ===
              entry.paymentHash.toLowerCase()
        ) === index
    ),
    paymentHash:
      merchantInvoiceAction?.paymentHash ??
      lifecycle?.paymentHash ??
      paymentAttempt?.paymentHash,
    preimage: lifecycle?.preimage ?? paymentAttempt?.preimage,
    feeMsats: lifecycle?.feeMsats ?? paymentAttempt?.feeMsats,
    zapRequestId: lifecycle?.zapRequestId ?? paymentAttempt?.zapRequestId,
    zapReceiptId: lifecycle?.zapReceiptId ?? paymentAttempt?.zapReceiptId,
    actionNeeded,
    ...(unclearWalletAnswer ? { unclearWalletAnswer } : {}),
    merchantInvoiceAction,
    hasLifecycle: !!lifecycle,
  }
}
