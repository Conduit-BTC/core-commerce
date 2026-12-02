import { useCallback, useEffect, useMemo } from "react"
import { config } from "../config"
import { CHECKOUT_PRICE_REFRESH_TIMEOUT_MS } from "../engine/shop/checkout-session/index"
import type { CartItem } from "../protocol/cart/cart-model"
import type { CheckoutPricingRefreshState } from "../protocol/checkout/checkout-eligibility"
import {
  buildCheckoutPricingIntent,
  getCheckoutQuoteStaleAt,
} from "../protocol/checkout/checkout-payment"
import type { PricingRateInput } from "../protocol/pricing"
import type { CheckoutSession } from "./useCheckoutSession"
import { useTimeBoundaryNow } from "./useTimeBoundaryNow"

/** After a failed automatic price refresh, the next one waits this long. */
const CHECKOUT_PRICE_REFRESH_RETRY_MS = 30_000

/**
 * The checkout's price preview. A rate quote turns stale with time, not only
 * when the items or the rate change: the preview is priced again when the
 * quote expires (one timer at that moment, no polling).
 */
export function useCheckoutPricingPreview(
  checkoutItems: CartItem[],
  btcUsdRate: PricingRateInput
) {
  const maxAgeMs = config.pricing.rateMaxAgeMs
  const staleAt = getCheckoutQuoteStaleAt(btcUsdRate, maxAgeMs)
  const boundaries = useMemo(
    () => (staleAt === null ? [] : [staleAt]),
    [staleAt]
  )
  const quoteClock = useTimeBoundaryNow(boundaries)
  return useMemo(
    () =>
      buildCheckoutPricingIntent(
        checkoutItems,
        btcUsdRate,
        Date.now(),
        maxAgeMs
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- quoteClock advances when the quote expires
    [btcUsdRate, checkoutItems, maxAgeMs, quoteClock]
  )
}

/**
 * A stale quote's refresh: the rate is fetched again at once, and after a
 * failure no sooner than 30 s later unless forced. The state setters are
 * useCheckoutSession's and stable, so the lint rule is silenced on the deps.
 */
export function useCheckoutPriceRefresh(
  {
    pricingRefreshPending,
    setPricingRefreshPending,
    pricingRefreshFailedAt,
    setPricingRefreshFailedAt,
    refetchBtcUsdRate,
    btcUsdRateIsFetching,
  }: Pick<
    CheckoutSession,
    | "pricingRefreshPending"
    | "setPricingRefreshPending"
    | "pricingRefreshFailedAt"
    | "setPricingRefreshFailedAt"
    | "refetchBtcUsdRate"
    | "btcUsdRateIsFetching"
  >,
  checkoutItems: CartItem[],
  pricingPreview: ReturnType<typeof useCheckoutPricingPreview>
) {
  const pricingPreviewIsStale =
    pricingPreview.status === "error" && pricingPreview.code === "stale_quote"
  const pricingRefreshState: CheckoutPricingRefreshState =
    pricingPreview.status === "ok"
      ? "ready"
      : pricingPreview.code === "stale_quote"
        ? pricingRefreshPending || btcUsdRateIsFetching
          ? "refreshing"
          : "stale_retryable"
        : "unavailable"

  const refreshCheckoutPricing = useCallback(
    async (force = false): Promise<void> => {
      if (pricingRefreshPending) return

      const now = Date.now()
      if (
        !force &&
        pricingRefreshFailedAt !== null &&
        now - pricingRefreshFailedAt < CHECKOUT_PRICE_REFRESH_RETRY_MS
      ) {
        return
      }

      setPricingRefreshPending(true)
      try {
        const refetched = await Promise.race([
          refetchBtcUsdRate().then((result) => result.data ?? null),
          new Promise<null>((resolve) =>
            window.setTimeout(
              () => resolve(null),
              CHECKOUT_PRICE_REFRESH_TIMEOUT_MS
            )
          ),
        ])
        const next = buildCheckoutPricingIntent(
          checkoutItems,
          refetched,
          Date.now(),
          config.pricing.rateMaxAgeMs
        )
        setPricingRefreshFailedAt(next.status === "ok" ? null : Date.now())
      } catch {
        setPricingRefreshFailedAt(Date.now())
      } finally {
        setPricingRefreshPending(false)
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- session setters are stable
    [
      checkoutItems,
      pricingRefreshFailedAt,
      pricingRefreshPending,
      refetchBtcUsdRate,
    ]
  )

  useEffect(() => {
    if (!pricingPreviewIsStale) {
      if (pricingRefreshFailedAt !== null) setPricingRefreshFailedAt(null)
      return
    }
    void refreshCheckoutPricing(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- session setters are stable
  }, [pricingPreviewIsStale, pricingRefreshFailedAt, refreshCheckoutPricing])

  return { pricingPreviewIsStale, pricingRefreshState, refreshCheckoutPricing }
}
