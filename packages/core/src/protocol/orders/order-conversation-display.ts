// Order message previews and product labels, moved from the ui package.
import { getOrderStatusDisplay } from "./order-status"
import type { ParsedOrderMessage } from "./order-message"

export type OrderAmountDisplay = {
  primary: string
  secondary?: string | null
}

export type OrderAmountFormatter = (
  amount: number,
  currency: string,
  sourcePrice?: {
    amount: number
    currency: string
    normalizedCurrency: string
  }
) => OrderAmountDisplay

export function defaultOrderAmountDisplay(
  amount: number,
  currency: string
): OrderAmountDisplay {
  return { primary: `${amount} ${currency}` }
}

export function formatProductReference(productId: string): {
  title: string
  detail: string
} {
  const normalized = productId.trim()
  const segments = normalized.split(":").filter(Boolean)
  const rawLabel =
    segments.length > 0 ? segments[segments.length - 1] : normalized
  const displaySource = rawLabel || normalized

  const title =
    displaySource
      .replace(/[-_]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/\b\w/g, (char) => char.toUpperCase()) || "Product"

  return {
    title,
    detail: normalized,
  }
}

export function getConversationPreview(
  message: ParsedOrderMessage,
  formatAmount: OrderAmountFormatter = defaultOrderAmountDisplay
): string {
  switch (message.type) {
    case "order":
      return `Order for ${
        formatAmount(message.payload.subtotal, message.payload.currency).primary
      }`
    case "payment_request":
      return message.payload.note ?? "Invoice sent"
    case "status_update":
      return (
        message.payload.note ??
        `Status updated to ${getOrderStatusDisplay(message.payload.status).label}`
      )
    case "shipping_update":
      return message.payload.note ?? "Shipping updated"
    case "receipt":
      return message.payload.note ?? "Payment received"
    case "message":
      return message.payload.note
    case "payment_proof":
      return "Payment proof shared"
    default:
      return "Order update"
  }
}
