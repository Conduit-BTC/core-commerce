import { useCallback } from "react"
import { config } from "../config"
import {
  getShopperPriceDisplay,
  getShopperSatsDisplay,
  type CommercePriceLike,
  type ShopperPriceDisplayOptions,
} from "../protocol/pricing"
import { useBtcUsdRate } from "./useBtcUsdRate"
import { useShopperPricePreference } from "./useShopperPricePreference"

export function useShopperPricing() {
  const rateQuery = useBtcUsdRate()
  const {
    preference,
    setCurrency,
    setSatsStandard,
    updateExistingDevicePriceOverrideAfterPresetSave,
  } = useShopperPricePreference()
  const quote = rateQuery.data ?? null

  const formatPrice = useCallback(
    (price: CommercePriceLike, options?: ShopperPriceDisplayOptions) =>
      getShopperPriceDisplay(price, preference, quote, {
        maxRateAgeMs: config.pricing.rateMaxAgeMs,
        ...options,
      }),
    [preference, quote]
  )
  const formatSatsAmount = useCallback(
    (sats: number) =>
      getShopperSatsDisplay(sats, preference, quote, {
        maxRateAgeMs: config.pricing.rateMaxAgeMs,
      }),
    [preference, quote]
  )

  return {
    preference,
    rateQuery,
    quote,
    formatPrice,
    formatSatsAmount,
    setCurrency,
    setSatsStandard,
    updateExistingDevicePriceOverrideAfterPresetSave,
  }
}
