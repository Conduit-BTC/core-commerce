import {
  compareCommercePrices as compareCoreCommercePrices,
  getComparablePriceValue as getCoreComparablePriceValue,
  getConfiguredPricingRateQuote,
  type CommercePriceLike,
  type CommercePriceSortDirection,
  type PricingRateInput,
} from "@conduit-markets/core"

export function getComparablePriceValue(
  product: CommercePriceLike,
  btcUsdRate: PricingRateInput = getConfiguredPricingRateQuote()
): number | null {
  return getCoreComparablePriceValue(product, btcUsdRate)
}

export function compareCommercePrices(
  a: CommercePriceLike,
  b: CommercePriceLike,
  btcUsdRate: PricingRateInput = getConfiguredPricingRateQuote(),
  direction: CommercePriceSortDirection = "asc"
): number {
  return compareCoreCommercePrices(a, b, btcUsdRate, direction)
}
