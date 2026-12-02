// Binds a buyer's order quote to the merchant's signed listing prices.
import type { ProductSchema } from "../catalog/product-schema"
import { CHECKOUT_QUOTE_MAX_AGE_MS } from "../checkout/checkout-payment"
import {
  formatSats,
  getPriceSats,
  isFiatCurrencyCode,
  isPricingRateQuoteFresh,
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

/**
 * The rate a fiat line is checked at: an observed quote older than checkout
 * allows (e.g. the stored one the rate query falls back to) is no rate. A
 * configured rate is used however old.
 */
function currentRate(
  rateInput: PricingRateInput,
  nowMs: number
): PricingRateInput {
  return typeof rateInput === "object" &&
    !isPricingRateQuoteFresh(rateInput, nowMs, CHECKOUT_QUOTE_MAX_AGE_MS)
    ? null
    : rateInput
}

type OrderPriceBindingOptions = {
  fiatQuoteAccepted?: boolean
  buyerQuoteAccepted?: boolean
  /** The time a rate's age is measured at; now by default. */
  nowMs?: number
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
 * the quote is at or above it. Fiat lines need a current rate: their sats
 * quote may trail its conversion only by `FIAT_ORDER_QUOTE_RATE_TOLERANCE`.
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
    nowMs = Date.now(),
  }: OrderPriceBindingOptions = {}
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
  const rate = fiat ? currentRate(rateInput, nowMs) : null
  const listed = getPriceSats(product, rate, {
    currencyPolicy: "historical",
  })
  if (!listed)
    return fiat
      ? RATE_REQUIRED
      : "The signed product price cannot be converted to sats."
  const floor = fiat
    ? Math.max(
        1,
        Math.ceil(listed.sats * (1 - FIAT_ORDER_QUOTE_RATE_TOLERANCE))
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
  options: OrderPriceBindingOptions = {}
): OrderInvoiceSuggestion {
  const subtotalError = getOrderSubtotalBindingError(order)
  if (subtotalError) return { status: "below_listing", reason: subtotalError }
  const merchant = order.merchantPubkey.toLowerCase()
  // A line that cannot be checked does not hide a later line's blocker.
  let unverified = false
  for (const item of order.items) {
    const product = products.find(
      (candidate) =>
        candidate.id === item.productId &&
        candidate.pubkey.toLowerCase() === merchant
    )
    const error = product
      ? getOrderItemPriceBindingError(item, product, rateInput, options)
      : null
    if (!product || error === RATE_REQUIRED) unverified = true
    else if (error) return { status: "below_listing", reason: error }
  }
  return unverified
    ? { status: "unverified" }
    : { status: "bound", amountSats: order.subtotal }
}

/**
 * The seller's warning when the invoice amount differs from the order's sats
 * total. The buyer's app pays and reports only an invoice for exactly that
 * total (`validateLightningInvoiceForPayment` against the saved order's
 * `totalMsats`); the seller may still send it.
 */
export function getInvoiceTotalMismatchWarning(
  order: Pick<OrderSchema, "subtotal" | "currency">,
  invoiceAmountSats: number | null
): string | null {
  if (
    !invoiceAmountSats ||
    normalizeCurrencyIdentity(order.currency) !== "SATS" ||
    invoiceAmountSats === order.subtotal
  ) {
    return null
  }
  return `This differs from the order total (${formatSats(order.subtotal)}). The buyer's app will refuse an invoice for a different amount.`
}
