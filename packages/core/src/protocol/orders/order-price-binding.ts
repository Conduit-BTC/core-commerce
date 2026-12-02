// Binds a buyer's order quote to the merchant's signed listing prices.
import type { ProductSchema } from "../catalog/product-schema"
import {
  formatSats,
  getPriceSats,
  isFiatCurrencyCode,
  isPricingRateQuoteFresh,
  normalizeCurrencyIdentity,
  type PricingRateInput,
} from "../pricing"
import {
  convertShippingMinor,
  type ShippingPolicyQuote,
} from "../shipping/shipping-policy-quote"
import type { OrderSchema } from "./order-schema"

type OrderItem = OrderSchema["items"][number]

/**
 * The seller's price-check settings, from its store settings (the engine
 * passes `config.checkout.underpaymentTolerancePercent` and
 * `config.pricing.rateMaxAgeMs`).
 */
export type OrderPriceBindingPolicy = {
  /**
   * How far, in percent (0 to 10), a fiat line's sats quote may trail its
   * conversion at the seller's current rate. 0: not at all.
   */
  underpaymentTolerancePercent: number
  /** A rate older than this (milliseconds) counts as no rate. */
  rateMaxAgeMs: number
}

const BELOW_LISTING = "Order line quotes less than the signed product price."
const RATE_REQUIRED =
  "Refresh exchange rates before accepting this fiat-priced order."

function isBelow(quoted: number, listed: number): boolean {
  return quoted < listed - 1e-9 * Math.max(1, Math.abs(listed))
}

/**
 * The rate a fiat line is checked at: an observed quote older than the
 * seller's maximum rate age (e.g. the stored one the rate query falls back
 * to) is no rate. A configured rate is used however old.
 */
function currentRate(
  rateInput: PricingRateInput,
  nowMs: number,
  maxAgeMs: number
): PricingRateInput {
  return typeof rateInput === "object" &&
    !isPricingRateQuoteFresh(rateInput, nowMs, maxAgeMs)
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
 * the quote is at or above it. Fiat lines need a rate no older than
 * `policy.rateMaxAgeMs`: their sats quote may trail its conversion only by
 * `policy.underpaymentTolerancePercent`.
 * `fiatQuoteAccepted` skips that rate check for an order already accepted.
 * `buyerQuoteAccepted` skips every price comparison, for a merchant who chose
 * to accept the buyer's price; the line must still be well formed.
 */
export function getOrderItemPriceBindingError(
  item: OrderItem,
  product: ProductSchema,
  rateInput: PricingRateInput,
  policy: OrderPriceBindingPolicy,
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
  const rate = fiat ? currentRate(rateInput, nowMs, policy.rateMaxAgeMs) : null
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
        // In tenths of a percent and integer sats, so 6.1% of 17,000 sats is
        // exactly 15,963, not one more from floating-point error.
        Math.ceil(
          (listed.sats *
            (1000 - Math.round(policy.underpaymentTolerancePercent * 10))) /
            1000
        )
      )
    : listed.sats
  return item.priceAtPurchase < floor ? BELOW_LISTING : null
}

/** The reason an order's shipping is left for the seller to confirm. */
export const SHIPPING_NOT_POLICY_PRICED =
  "Shipping isn't priced by your shipping policy: confirm it yourself."

/**
 * The order's shipping as the seller's own signed shipping policy prices it,
 * never the buyer's `shippingCostSats`:
 * - "not_required": no line ships (digital only);
 * - "policy": every shipped line carries a policy quote, and `sats` is what
 *   the quotes charge. The order schema re-derives each quote from the
 *   merchant's signed policy event (`shippingPolicyQuoteSchema`), so `order`
 *   must be one `orderSchema` parsed. A quote may charge 0 (free shipping);
 * - "unpriced": a shipped line has no policy quote (shipping coordinated with
 *   the seller, a fixed per-listing rate, or a hand-built order), so the
 *   order's shipping figure is only the buyer's word.
 */
export function getOrderPolicyShipping(
  order: Pick<OrderSchema, "items">
):
  | { status: "not_required" }
  | { status: "policy"; sats: number }
  | { status: "unpriced"; reason: string } {
  const unpriced = {
    status: "unpriced",
    reason: SHIPPING_NOT_POLICY_PRICED,
  } as const
  // The schema groups a policy's lines under one quote per policy.
  const quotes = new Map<string, ShippingPolicyQuote>()
  for (const item of order.items) {
    if (item.format === "digital" || item.fulfillment?.type === "digital")
      continue
    const quote = item.shippingPolicyQuote
    if (!quote) return unpriced
    quotes.set(quote.policyCoordinate, quote)
  }
  if (quotes.size === 0) return { status: "not_required" }
  let sats = 0
  for (const quote of quotes.values()) {
    try {
      // As the schema checks the lines' allocations: a quote without its
      // sats amount counts only when its own amount is in bitcoin units.
      sats +=
        quote.amountSats ??
        convertShippingMinor(quote.amountMinor, quote.currency, "SATS")
    } catch {
      return unpriced
    }
  }
  return Number.isSafeInteger(sats) ? { status: "policy", sats } : unpriced
}

/**
 * Why the order total is below its own lines plus shipping, or null.
 * Shipping counts at the seller's policy price when the policy prices it;
 * otherwise the order's own figure is held to (it is the buyer's word, and
 * `getOrderPolicyShipping` says so).
 */
export function getOrderSubtotalBindingError(
  order: OrderSchema
): string | null {
  if (normalizeCurrencyIdentity(order.currency) !== "SATS")
    return "Order total must be quoted in sats."
  const lines = order.items.reduce(
    (sum, item) => sum + item.priceAtPurchase * item.quantity,
    0
  )
  const shipping = getOrderPolicyShipping(order)
  const shippingSats =
    shipping.status === "policy" ? shipping.sats : (order.shippingCostSats ?? 0)
  return order.subtotal < lines + shippingSats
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
   * The lines are bound, but shipping is not priced by the seller's policy:
   * the seller sets the amount, shipping included.
   */
  | { status: "shipping_unpriced"; reason: string }

/**
 * The invoice amount to suggest. The buyer's app only pays an invoice for the
 * order total, so a bound order suggests exactly that and nothing else. An
 * accepted order keeps the sats quote it was accepted at, whatever the rate.
 * Shipping the seller's policy does not price is never suggested.
 */
export function suggestOrderInvoiceAmountSats(
  order: OrderSchema,
  products: readonly ProductSchema[],
  rateInput: PricingRateInput,
  policy: OrderPriceBindingPolicy,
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
      ? getOrderItemPriceBindingError(item, product, rateInput, policy, options)
      : null
    if (!product || error === RATE_REQUIRED) unverified = true
    else if (error) return { status: "below_listing", reason: error }
  }
  if (unverified) return { status: "unverified" }
  const shipping = getOrderPolicyShipping(order)
  return shipping.status === "unpriced"
    ? { status: "shipping_unpriced", reason: shipping.reason }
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
