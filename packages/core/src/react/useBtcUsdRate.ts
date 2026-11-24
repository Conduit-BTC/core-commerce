// BTC/USD rate hooks: the economic and display rate queries over the stored, environment and fetched rate.

import { useQuery } from "@tanstack/react-query"
import { config } from "../config"
import {
  STORAGE_KEY,
  DISPLAY_STORAGE_KEY,
  HISTORICAL_STORAGE_KEY,
  BTC_USD_DISPLAY_RATE_QUERY_KEY,
  BTC_USD_RATE_STALE_MS,
  BTC_USD_RATE_REFRESH_INTERVAL_MS,
  parseEnvRate,
  getBtcUsdRateQueryKey,
  fetchBtcUsdRate,
  fetchDisplayBtcUsdRate,
  writeStoredRate,
  readStoredRate,
} from "../platform-web/rates/btc-usd-rate"

function useRateQuery(displayOnly: boolean) {
  const historical =
    !displayOnly &&
    config.checkoutPricingPolicy === "invoice-historical-1pct-v1"
  const env = historical ? null : parseEnvRate()
  const storageKey = displayOnly
    ? DISPLAY_STORAGE_KEY
    : historical
      ? HISTORICAL_STORAGE_KEY
      : STORAGE_KEY
  // Historical observations never borrow environment or legacy display storage.
  const stored = env ?? readStoredRate(storageKey, !historical)

  return useQuery({
    queryKey: displayOnly
      ? BTC_USD_DISPLAY_RATE_QUERY_KEY
      : getBtcUsdRateQueryKey(),
    queryFn: async () => {
      try {
        const next = await (displayOnly
          ? fetchDisplayBtcUsdRate()
          : fetchBtcUsdRate())
        writeStoredRate(next, storageKey)
        return next
      } catch (error) {
        if (stored) return stored
        throw error
      }
    },
    initialData: stored ?? undefined,
    initialDataUpdatedAt: stored?.fetchedAt,
    staleTime: env ? Number.POSITIVE_INFINITY : BTC_USD_RATE_STALE_MS,
    gcTime: 30 * 60_000,
    refetchOnMount: true,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: env ? false : BTC_USD_RATE_REFRESH_INTERVAL_MS,
  })
}

/** Current observations; new fiat preparation independently enforces its policy. */
export function useBtcUsdRate() {
  return useRateQuery(false)
}

/** Approximate wallet/dashboard values, isolated from the economic query cache. */
export function useDisplayBtcUsdRate() {
  return useRateQuery(true)
}
