// Binds a buyer's order quote to the merchant's signed listing prices.
import type { ProductSchema } from "../catalog/product-schema"
import {
  getPriceSats,
  isFiatCurrencyCode,
  normalizeCurrencyIdentity,
  type PricingRateInput,
} from "../pricing"
import type { OrderSchema } from "./order-schema"

type OrderItem = OrderSchema["items"][number]

/** Exchange-rate movement allowed between checkout and merchant review. */
export const FIAT_ORDER_QUOTE_RATE_TOLERANCE = 0.1

const BELOW_LISTING = "Order line quotes less than the signed product price."
const RATE_REQUIRED =
  "Refresh exchange rates before accepting this fiat-priced order."

function isBelow(quoted: number, listed: number): boolean {
  return quoted < listed - 1e-9 * Math.max(1, Math.abs(listed))
}

function listingSourcePrice(product: ProductSchema) {
  return (
    product.sourcePrice ?? {
      amount: product.price,
      currency: product.currency,
      normalizedCurrency: product.currency,
    }
  )
}

/**
 * Why an order line quotes less than the signed product price, or null when
 * the quote is at or above it. Fiat lines need a rate: their sats quote may
 * trail the current conversion only by `FIAT_ORDER_QUOTE_RATE_TOLERANCE`.
 * `fiatQuoteAccepted` skips that rate check for an order already accepted.
 * `buyerQuoteAccepted` skips every price comparison, for a merchant who chose
 * to accept the buyer's price; the line must still be well formed.
 */
export function getOrderItemPriceBindingError(
  item: OrderItem,
  product: ProductSchema,
  rateInput: PricingRateInput,
  {
    fiatQuoteAccepted = false,
    buyerQuoteAccepted = false,
  }: { fiatQuoteAccepted?: boolean; buyerQuoteAccepted?: boolean } = {}
): string | null {
  if (product.priceEvidenceMalformed)
    return "The signed product has no valid price."
  if (normalizeCurrencyIdentity(item.currency) !== "SATS")
    return "Order line price must be quoted in sats."
  const source = listingSourcePrice(product)
  const sourceCurrency = normalizeCurrencyIdentity(
    source.normalizedCurrency || source.currency
  )
  const fiat = isFiatCurrencyCode(sourceCurrency)
  if (item.sourcePrice) {
    if (
      normalizeCurrencyIdentity(item.sourcePrice.normalizedCurrency) !==
      sourceCurrency
    )
      return "Order line currency does not match the signed product price."
    if (!buyerQuoteAccepted && isBelow(item.sourcePrice.amount, source.amount))
      return BELOW_LISTING
  } else if (fiat) {
    return "Order line is missing the signed product's source price."
  }
  if (buyerQuoteAccepted || (fiat && fiatQuoteAccepted)) return null
  const listed = getPriceSats(product, fiat ? rateInput : null, {
    currencyPolicy: "historical",
  })
  if (!listed)
    return fiat
      ? RATE_REQUIRED
      : "The signed product price cannot be converted to sats."
  const floor = fiat
    ? Math.max(
        1,
        Math.floor(listed.sats * (1 - FIAT_ORDER_QUOTE_RATE_TOLERANCE))
      )
    : listed.sats
  return item.priceAtPurchase < floor ? BELOW_LISTING : null
}

/** Why the order total is below its own lines plus shipping, or null. */
export function getOrderSubtotalBindingError(
  order: OrderSchema
): string | null {
  if (normalizeCurrencyIdentity(order.currency) !== "SATS")
    return "Order total must be quoted in sats."
  const lines = order.items.reduce(
    (sum, item) => sum + item.priceAtPurchase * item.quantity,
    0
  )
  return order.subtotal < lines + (order.shippingCostSats ?? 0)
    ? "Order total is less than its items plus shipping."
    : null
}

export type OrderInvoiceSuggestion =
  /** Every line is bound to a listing: invoice the buyer's exact total. */
  | { status: "bound"; amountSats: number }
  | { status: "below_listing"; reason: string }
  /** A listing or rate is not available to check the quote against. */
  | { status: "unverified" }

/**
 * The invoice amount to suggest. The buyer's app only pays an invoice for the
 * order total, so a bound order suggests exactly that and nothing else. An
 * accepted order keeps the sats quote it was accepted at, whatever the rate.
 */
export function suggestOrderInvoiceAmountSats(
  order: OrderSchema,
  products: readonly ProductSchema[],
  rateInput: PricingRateInput,
  options: { fiatQuoteAccepted?: boolean; buyerQuoteAccepted?: boolean } = {}
): OrderInvoiceSuggestion {
  const subtotalError = getOrderSubtotalBindingError(order)
  if (subtotalError) return { status: "below_listing", reason: subtotalError }
  const merchant = order.merchantPubkey.toLowerCase()
  for (const item of order.items) {
    const product = products.find(
      (candidate) =>
        candidate.id === item.productId &&
        candidate.pubkey.toLowerCase() === merchant
    )
    if (!product) return { status: "unverified" }
    const error = getOrderItemPriceBindingError(
      item,
      product,
      rateInput,
      options
    )
    if (error === RATE_REQUIRED) return { status: "unverified" }
    if (error) return { status: "below_listing", reason: error }
  }
  return { status: "bound", amountSats: order.subtotal }
}
