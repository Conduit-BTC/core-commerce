import { useMemo } from "react"
import type { CartItem } from "../protocol/cart/cart-model"
import {
  buildCheckoutPricingIntent,
  getCheckoutQuoteStaleAt,
} from "../protocol/checkout/checkout-payment"
import type { PricingRateInput } from "../protocol/pricing"
import { useTimeBoundaryNow } from "./useTimeBoundaryNow"

/**
 * The checkout's price preview. A rate quote turns stale with time, not only
 * when the items or the rate change: the preview is priced again when the
 * quote expires (one timer at that moment, no polling).
 */
export function useCheckoutPricingPreview(
  checkoutItems: CartItem[],
  btcUsdRate: PricingRateInput
) {
  const staleAt = getCheckoutQuoteStaleAt(btcUsdRate)
  const boundaries = useMemo(
    () => (staleAt === null ? [] : [staleAt]),
    [staleAt]
  )
  const quoteClock = useTimeBoundaryNow(boundaries)
  return useMemo(
    () => buildCheckoutPricingIntent(checkoutItems, btcUsdRate, Date.now()),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- quoteClock advances when the quote expires
    [btcUsdRate, checkoutItems, quoteClock]
  )
}
