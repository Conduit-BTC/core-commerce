import {
  isSatsLikeCurrency,
  normalizeCurrencyCode,
  type ProductFulfillmentFormat,
  type ProductShippingPricingMode,
  parsePlainDecimalAmount,
} from "@conduit-markets/core"

export function getProductShippingCurrencyLabel(currency: string): string {
  const normalized = normalizeCurrencyCode(currency)
  if (isSatsLikeCurrency(normalized)) return "sats"
  return normalized || "selected currency"
}

export function getProductShippingCostHelpText(
  value: string,
  format: ProductFulfillmentFormat,
  currency: string,
  pricingMode: ProductShippingPricingMode
): string {
  if (format === "digital") {
    return "Digital products do not need shipping details or preset shipping zones."
  }

  if (pricingMode === "coordinate_after_order") {
    return "No shipping amount will be published while coordination is enabled."
  }

  const trimmed = value.trim()
  const currencyLabel = getProductShippingCurrencyLabel(currency)
  if (!trimmed) {
    return `Enter 0 when shipping is included, or enter a fixed amount in ${currencyLabel}. A known amount keeps fast checkout available.`
  }

  let amount: number
  try {
    amount = parsePlainDecimalAmount(trimmed, "Shipping")
  } catch {
    return `Enter a non-negative amount in ${currencyLabel} using digits and a decimal point only.`
  }

  if (Number.isFinite(amount) && amount === 0) {
    return "Shipping is included in the product price. Buyers can use fast checkout without an added shipping charge."
  }

  if (Number.isFinite(amount) && amount > 0) {
    return `This fixed shipping amount will be added to the buyer total at checkout in ${currencyLabel}, keeping fast checkout available.`
  }

  return `Enter a non-negative shipping amount in ${currencyLabel}.`
}
