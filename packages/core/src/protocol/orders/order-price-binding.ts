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
 * the quote is at or above it. Fiat lines are bound by their source price;
 * their sats conversion depends on a rate the order cannot prove.
 */
export function getOrderItemPriceBindingError(
  item: OrderItem,
  product: ProductSchema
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
    if (isBelow(item.sourcePrice.amount, source.amount))
      return "Order line quotes less than the signed product price."
  } else if (fiat) {
    return "Order line is missing the signed product's source price."
  }
  if (fiat) return null
  const listed = getPriceSats(product, null, { currencyPolicy: "historical" })
  if (!listed) return "The signed product price cannot be converted to sats."
  if (item.priceAtPurchase < listed.sats)
    return "Order line quotes less than the signed product price."
  return null
}

export interface OrderInvoiceSuggestion {
  /** Never below the signed listing prices plus the order's shipping. */
  amountSats: number
  /** Listing prices plus shipping in sats. */
  listedTotalSats: number
  /** The buyer's quoted total is below the listing prices. */
  quoteBelowListing: boolean
}

/**
 * Suggested invoice amount from the merchant's own listings, or null when a
 * line cannot be priced from a listing (missing product, malformed price, or
 * a fiat price without a rate).
 */
export function suggestOrderInvoiceAmountSats(
  order: OrderSchema,
  products: readonly ProductSchema[],
  rateInput: PricingRateInput
): OrderInvoiceSuggestion | null {
  if (normalizeCurrencyIdentity(order.currency) !== "SATS") return null
  const merchant = order.merchantPubkey.toLowerCase()
  let listedItemsSats = 0
  for (const item of order.items) {
    const product = products.find(
      (candidate) =>
        candidate.id === item.productId &&
        candidate.pubkey.toLowerCase() === merchant
    )
    if (!product || product.priceEvidenceMalformed) return null
    const price = getPriceSats(product, rateInput, {
      currencyPolicy: "historical",
    })
    if (!price) return null
    listedItemsSats += price.sats * item.quantity
  }
  const listedTotalSats = listedItemsSats + (order.shippingCostSats ?? 0)
  if (!Number.isSafeInteger(listedTotalSats)) return null
  return {
    amountSats: Math.max(order.subtotal, listedTotalSats),
    listedTotalSats,
    quoteBelowListing: listedTotalSats > order.subtotal,
  }
}
