import { decodeLightningInvoiceAmount } from "../checkout"
import { isLightningPaymentPreimageForInvoice } from "../checkout/lightning-invoice"
import { MSATS_PER_SAT, normalizeCurrencyIdentity } from "../pricing"
import { isMerchantOrderAccepted, isMerchantOrderPaid } from "./order-status"
import {
  isPaymentProofEvidenceMessage,
  type ParsedOrderMessage,
} from "./order-message"
import type {
  OrderItemFulfillmentSchema,
  PaymentRequestMessageSchema,
} from "./order-schema"
import type { ShippingPolicyQuote } from "../shipping/shipping-policy-quote"

export type OrderSummary = {
  buyerIdentityKind: "signed_in" | "guest_ephemeral" | null
  /** Validated private buyer routing hint, not settlement evidence. */
  items: Array<{
    productId: string
    familyProductId?: string
    selectedSpecifications?: Array<{ key: string; value: string }>
    title?: string
    format: "physical" | "digital"
    fulfillment?: OrderItemFulfillmentSchema
    quantity: number
    priceAtPurchase: number
    currency: string
    shippingCostSats?: number
    shippingPolicyQuote?: ShippingPolicyQuote
    shippingAllocatedCostSats?: number
    sourceShippingCost?: {
      amount: number
      currency: string
      normalizedCurrency: string
    }
    shippingOptionId?: string
    shippingOptionDTag?: string
    sourcePrice?: {
      amount: number
      currency: string
      normalizedCurrency: string
    }
  }>
  itemSubtotal: number | null
  shippingCostSats: number | null
  shippingCostStatus: "not_required" | "included" | "priced" | "manual" | null
  subtotal: number
  /** The order message's currency; empty when no order message was read. */
  currency: string
  shippingAddress: {
    name: string
    street: string
    city: string
    state?: string
    postalCode: string
    country: string
  } | null
  guestContact: {
    email?: string
    phone?: string
  } | null
  orderNote: string | null
  invoiceSent: boolean
  invoiceCount: number
  /** In sats, from the invoice, else from a message amount in sats or msats. */
  invoiceAmount: number | null
  /** "SATS" whenever `invoiceAmount` is set. */
  invoiceCurrency: string | null
  latestMerchantInvoice: {
    messageId: string
    orderId: string
    createdAt: number
    senderPubkey: string
    recipientPubkey: string
    invoice: string
  } | null
  paymentProofReceived: boolean
  /** The latest proof counts because its payment secret hashes to its invoice. */
  paymentProofSecretMatches: boolean
  paymentProofCount: number
  paymentProofAmount: number | null
  paymentProofCurrency: string | null
  paymentReportReceived: boolean
  externalPaymentReportReceived: boolean
  paymentReportCount: number
  paymentReportAmount: number | null
  paymentReportCurrency: string | null
  accepted: boolean
  paymentConfirmed: boolean
  shippingUpdateReceived: boolean
  trackingCarrier: string | null
  trackingNumber: string | null
  trackingUrl: string | null
}

interface OrderSummaryParticipants {
  buyerPubkey: string
  merchantPubkey: string
}

function normalizeSummaryCurrency(currency: unknown): string {
  if (typeof currency !== "string") return ""
  const normalized = currency.trim().toUpperCase()
  return normalized === "SAT" ? "SATS" : normalized
}

function isExternalPaymentReport(
  message: ParsedOrderMessage
): message is Extract<ParsedOrderMessage, { type: "payment_proof" }> {
  if (message.type !== "payment_proof") return false
  const verificationState = message.payload.verification?.state
  if (
    verificationState === "verification_failed" ||
    verificationState === "disputed"
  ) {
    return false
  }

  // A wallet can report success without returning a usable preimage. The
  // buyer app then sends the invoice with no preimage and asks the merchant
  // to verify, which is the same kind of claim as an external-wallet report.
  return (
    Boolean(message.payload.invoice) &&
    (message.payload.action === "external_invoice" ||
      message.payload.source === "external" ||
      verificationState === "needs_merchant_verification")
  )
}

/**
 * The invoice's amount in sats: the invoice's own amount, else the message's
 * when it names sats or msats. Null when neither says how many sats.
 */
function invoiceAmountSats(
  payload: PaymentRequestMessageSchema
): number | null {
  const msats = decodeLightningInvoiceAmount(payload.invoice).msats
  if (msats !== null) return msats / MSATS_PER_SAT
  if (payload.amount === undefined || payload.currency === undefined)
    return null
  const unit = normalizeCurrencyIdentity(payload.currency)
  if (unit === "SATS") return payload.amount
  if (unit === "MSATS") return payload.amount / MSATS_PER_SAT
  return null
}

/**
 * Without participants, the roles the order messages name: their author is
 * the buyer and their recipient the merchant, only when they all agree.
 */
function orderMessageRoles(
  messages: readonly ParsedOrderMessage[]
): OrderSummaryParticipants | undefined {
  const orders = messages.filter((message) => message.type === "order")
  const first = orders[0]
  if (
    !first ||
    orders.some(
      (order) =>
        order.senderPubkey !== first.senderPubkey ||
        order.recipientPubkey !== first.recipientPubkey
    )
  )
    return undefined
  return {
    buyerPubkey: first.senderPubkey,
    merchantPubkey: first.recipientPubkey,
  }
}

export function isExternalPaymentReportMessage(
  message: ParsedOrderMessage
): boolean {
  return isExternalPaymentReport(message)
}

/**
 * Extract a structured order summary from a list of parsed order messages.
 *
 * Finds the buyer's first `order` message for items/shipping, the latest
 * `payment_request` for invoice info, the latest payment proof with evidence
 * for buyer-paid confirmation, and the latest `shipping_update` for tracking.
 */
export function extractOrderSummary(
  messages: ParsedOrderMessage[],
  participants?: OrderSummaryParticipants
): OrderSummary {
  const roles = participants ?? orderMessageRoles(messages)
  const buyerPubkey = roles?.buyerPubkey ?? ""
  const merchantPubkey = roles?.merchantPubkey ?? ""
  const isBuyerToMerchant = (message: ParsedOrderMessage) =>
    !!buyerPubkey &&
    !!merchantPubkey &&
    message.senderPubkey === buyerPubkey &&
    message.recipientPubkey === merchantPubkey
  const isMerchantToBuyer = (message: ParsedOrderMessage) =>
    !!buyerPubkey &&
    !!merchantPubkey &&
    message.senderPubkey === merchantPubkey &&
    message.recipientPubkey === buyerPubkey
  const firstOrder = messages.find(
    (message) => message.type === "order" && isBuyerToMerchant(message)
  )
  const latestInvoice = [...messages]
    .reverse()
    .find(
      (
        message
      ): message is Extract<ParsedOrderMessage, { type: "payment_request" }> =>
        message.type === "payment_request" && isMerchantToBuyer(message)
    )
  const invoiceCount = messages.filter(
    (message) =>
      message.type === "payment_request" && isMerchantToBuyer(message)
  ).length
  const paymentProofMessages = messages.filter(
    (
      message
    ): message is Extract<ParsedOrderMessage, { type: "payment_proof" }> =>
      isPaymentProofEvidenceMessage(message) && isBuyerToMerchant(message)
  )
  const latestPaymentProof = [...paymentProofMessages].reverse()[0]
  const paymentProofCount = paymentProofMessages.length
  const paymentReportMessages = messages.filter(
    (
      message
    ): message is Extract<ParsedOrderMessage, { type: "payment_proof" }> =>
      isBuyerToMerchant(message) &&
      (isPaymentProofEvidenceMessage(message) ||
        isExternalPaymentReport(message))
  )
  const latestPaymentReport = [...paymentReportMessages].reverse()[0]
  const paymentReportCount = paymentReportMessages.length
  const externalPaymentReportMessages = messages.filter(
    (message) => isBuyerToMerchant(message) && isExternalPaymentReport(message)
  )
  const latestShipping = [...messages]
    .reverse()
    .find(
      (
        message
      ): message is Extract<ParsedOrderMessage, { type: "shipping_update" }> =>
        message.type === "shipping_update" && isMerchantToBuyer(message)
    )
  const merchantStatuses = messages.filter(
    (
      message
    ): message is Extract<ParsedOrderMessage, { type: "status_update" }> =>
      message.type === "status_update" && isMerchantToBuyer(message)
  )
  const accepted = merchantStatuses.some((message) =>
    isMerchantOrderAccepted({ status: message.payload.status })
  )
  const paymentConfirmed = merchantStatuses.some((message) =>
    isMerchantOrderPaid({ status: message.payload.status })
  )

  const items =
    firstOrder?.type === "order"
      ? firstOrder.payload.items.map((item) => ({
          productId: item.productId,
          familyProductId: item.familyProductId,
          selectedSpecifications: item.selectedSpecifications?.map(
            (specification) => ({ ...specification })
          ),
          title: item.title,
          format: item.format,
          fulfillment: item.fulfillment,
          quantity: item.quantity,
          priceAtPurchase: item.priceAtPurchase,
          currency: item.currency,
          shippingCostSats: item.shippingCostSats,
          shippingPolicyQuote: item.shippingPolicyQuote,
          shippingAllocatedCostSats: item.shippingAllocatedCostSats,
          sourceShippingCost: item.sourceShippingCost,
          shippingOptionId: item.shippingOptionId,
          shippingOptionDTag: item.shippingOptionDTag,
          sourcePrice: item.sourcePrice,
        }))
      : []

  const subtotal =
    firstOrder?.type === "order" ? firstOrder.payload.subtotal : 0
  const currency =
    firstOrder?.type === "order" ? firstOrder.payload.currency : ""
  const itemCurrenciesMatch = items.every(
    (item) =>
      normalizeSummaryCurrency(item.currency) ===
      normalizeSummaryCurrency(currency)
  )
  const calculatedItemSubtotal =
    firstOrder?.type === "order" && itemCurrenciesMatch
      ? items.reduce(
          (total, item) => total + item.priceAtPurchase * item.quantity,
          0
        )
      : null
  const itemSubtotalIsSats = normalizeSummaryCurrency(currency) === "SATS"
  const itemSubtotal =
    calculatedItemSubtotal !== null &&
    Number.isFinite(calculatedItemSubtotal) &&
    (!itemSubtotalIsSats || Number.isSafeInteger(calculatedItemSubtotal))
      ? calculatedItemSubtotal
      : null
  const shippingCostSats =
    firstOrder?.type === "order"
      ? (firstOrder.payload.shippingCostSats ?? null)
      : null
  const shippingCostStatus =
    firstOrder?.type === "order"
      ? (firstOrder.payload.shippingCostStatus ?? null)
      : null
  const shippingAddress =
    firstOrder?.type === "order" && firstOrder.payload.shippingAddress
      ? {
          name: firstOrder.payload.shippingAddress.name,
          street: firstOrder.payload.shippingAddress.street,
          city: firstOrder.payload.shippingAddress.city,
          state: firstOrder.payload.shippingAddress.state,
          postalCode: firstOrder.payload.shippingAddress.postalCode,
          country: firstOrder.payload.shippingAddress.country,
        }
      : null

  const guestContact =
    firstOrder?.type === "order" && firstOrder.payload.guestContact
      ? {
          email: firstOrder.payload.guestContact.email,
          phone: firstOrder.payload.guestContact.phone,
        }
      : null

  const orderNote =
    firstOrder?.type === "order" && firstOrder.payload.note
      ? firstOrder.payload.note
      : null

  const invoiceSent = latestInvoice?.type === "payment_request"
  const invoiceAmount = latestInvoice
    ? invoiceAmountSats(latestInvoice.payload)
    : null
  const invoiceCurrency = invoiceAmount === null ? null : "SATS"
  const paymentProofReceived = Boolean(latestPaymentProof)
  const proofInvoice = latestPaymentProof?.payload.invoice?.trim()
  const proofPreimage = latestPaymentProof?.payload.preimage?.trim()
  const paymentProofSecretMatches =
    !!proofInvoice &&
    !!proofPreimage &&
    isLightningPaymentPreimageForInvoice(proofInvoice, proofPreimage)
  const paymentProofAmount = latestPaymentProof?.payload.amount ?? null
  const paymentProofCurrency = latestPaymentProof?.payload.currency ?? null
  const paymentReportReceived = Boolean(latestPaymentReport)
  const paymentReportAmount = latestPaymentReport?.payload.amount ?? null
  const paymentReportCurrency = latestPaymentReport?.payload.currency ?? null

  const trackingCarrier =
    latestShipping?.type === "shipping_update"
      ? (latestShipping.payload.carrier ?? null)
      : null
  const trackingNumber =
    latestShipping?.type === "shipping_update"
      ? (latestShipping.payload.trackingNumber ?? null)
      : null
  const trackingUrl =
    latestShipping?.type === "shipping_update"
      ? (latestShipping.payload.trackingUrl ?? null)
      : null

  return {
    buyerIdentityKind:
      firstOrder?.type === "order"
        ? (firstOrder.payload.buyerIdentityKind ?? null)
        : null,
    items,
    itemSubtotal,
    shippingCostSats,
    shippingCostStatus,
    subtotal,
    currency,
    shippingAddress,
    guestContact,
    orderNote,
    invoiceSent,
    invoiceCount,
    invoiceAmount,
    invoiceCurrency,
    latestMerchantInvoice:
      latestInvoice?.type === "payment_request"
        ? {
            messageId: latestInvoice.id,
            orderId: latestInvoice.orderId,
            createdAt: latestInvoice.createdAt,
            senderPubkey: latestInvoice.senderPubkey,
            recipientPubkey: latestInvoice.recipientPubkey,
            invoice: latestInvoice.payload.invoice,
          }
        : null,
    paymentProofReceived,
    paymentProofSecretMatches,
    paymentProofCount,
    paymentProofAmount,
    paymentProofCurrency,
    paymentReportReceived,
    externalPaymentReportReceived: externalPaymentReportMessages.length > 0,
    paymentReportCount,
    paymentReportAmount,
    paymentReportCurrency,
    accepted,
    paymentConfirmed,
    shippingUpdateReceived: Boolean(latestShipping),
    trackingCarrier,
    trackingNumber,
    trackingUrl,
  }
}
