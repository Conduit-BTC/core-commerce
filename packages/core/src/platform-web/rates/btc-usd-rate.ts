import {
  getPricingRateRefreshIntervalMs,
  normalizeFiatRates,
  type BtcUsdRateQuote,
} from "../../protocol/pricing/index"
import { fetchTrustedPricingRateQuote } from "./trusted-rate-provider"
import { fetchCommonPricingRateQuote } from "./common-rate-provider"
import { config } from "../../config"

export const STORAGE_KEY = "conduit:btc-usd-rate"
export const DISPLAY_STORAGE_KEY = "conduit:btc-usd-display-rate"
export const HISTORICAL_STORAGE_KEY =
  "conduit:btc-usd-rate:invoice-historical-1pct-v1"
export const BTC_USD_RATE_QUERY_KEY = ["btc-usd-rate"] as const
const HISTORICAL_RATE_QUERY_KEY = [
  ...BTC_USD_RATE_QUERY_KEY,
  "invoice-historical-1pct-v1",
] as const
export const BTC_USD_DISPLAY_RATE_QUERY_KEY = ["btc-usd-display-rate"] as const
/** How long a fetched rate stays fresh: the store setting `pricing.rateMaxAgeMs`. */
export function getBtcUsdRateStaleMs(): number {
  return config.pricing.rateMaxAgeMs
}

/** How often the rate is fetched again: before it turns stale. */
export function getBtcUsdRateRefreshIntervalMs(): number {
  return getPricingRateRefreshIntervalMs(config.pricing.rateMaxAgeMs)
}

type FiatUsdRates = Record<string, number>

function parseEnvFiatUsdRates(): FiatUsdRates | undefined {
  const raw = config.fixedRates.fiatUsd
  if (typeof raw !== "string" || !raw.trim()) return undefined

  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const rates = Object.entries(parsed).reduce<FiatUsdRates>(
      (accumulator, [currency, value]) => {
        const rate =
          typeof value === "number" ? value : Number.parseFloat(String(value))
        accumulator[currency] = rate
        return accumulator
      },
      {}
    )
    return normalizeFiatRates(rates)
  } catch {
    return undefined
  }
}

export function parseEnvRate(): BtcUsdRateQuote | null {
  const raw = config.fixedRates.btcUsd
  if (typeof raw !== "string") return null

  const rate = Number.parseFloat(raw)
  if (!Number.isFinite(rate) || rate <= 0) return null

  return {
    rate,
    fetchedAt: Date.now(),
    source: "env",
    fiatUsdRates: parseEnvFiatUsdRates(),
    fiatSource: "env",
  }
}

/** Current public observations are claims; historical verification is separate. */
function fetchCurrentPublicRate(): Promise<BtcUsdRateQuote> {
  return fetchCommonPricingRateQuote({
    includeFiatRates: true,
    sources: config.pricing.rateSources,
    totalTimeoutMs: config.advanced.pricing.rateFetchTimeoutMs,
  })
}

export function getBtcUsdRateQueryKey() {
  return config.checkoutPricingPolicy === "invoice-historical-1pct-v1"
    ? HISTORICAL_RATE_QUERY_KEY
    : BTC_USD_RATE_QUERY_KEY
}

export async function fetchBtcUsdRate(): Promise<BtcUsdRateQuote> {
  if (config.checkoutPricingPolicy === "invoice-historical-1pct-v1")
    return fetchCurrentPublicRate()
  const env = parseEnvRate()
  if (env) return env
  return fetchTrustedPricingRateQuote({
    includeFiatRates: true,
    sources: config.pricing.rateSources,
    timeoutMs: config.advanced.pricing.rateFetchTimeoutMs,
  })
}

/** Estimates only: this feed never supplies checkout pricing authority. */
export async function fetchDisplayBtcUsdRate(): Promise<BtcUsdRateQuote> {
  return parseEnvRate() ?? fetchCurrentPublicRate()
}

export function writeStoredRate(
  next: BtcUsdRateQuote,
  storageKey: string
): void {
  if (typeof window === "undefined") return

  try {
    window.localStorage.setItem(storageKey, JSON.stringify(next))
  } catch {
    // Keep price display non-blocking when storage is unavailable.
  }
}

export function readStoredRate(
  storageKey: string,
  allowEnv = true
): BtcUsdRateQuote | null {
  if (typeof window === "undefined") return null

  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return null

    const parsed = JSON.parse(raw) as Partial<BtcUsdRateQuote>
    if (
      typeof parsed.rate !== "number" ||
      !Number.isFinite(parsed.rate) ||
      parsed.rate <= 0 ||
      typeof parsed.fetchedAt !== "number" ||
      ((parsed.source !== "env" || !allowEnv) &&
        parsed.source !== "mempool" &&
        parsed.source !== "coinbase" &&
        parsed.source !== "kraken")
    ) {
      return null
    }

    const fiatUsdRates = normalizeFiatRates(parsed.fiatUsdRates ?? {})
    const fiatSource =
      parsed.fiatSource === "frankfurter" ||
      parsed.fiatSource === "floatrates" ||
      parsed.fiatSource === "ecb" ||
      parsed.fiatSource === "exchange-rate-api" ||
      parsed.fiatSource === "env" ||
      parsed.fiatSource === "mempool"
        ? parsed.fiatSource
        : undefined

    return {
      rate: parsed.rate,
      fetchedAt: parsed.fetchedAt,
      source: parsed.source,
      fiatUsdRates,
      fiatSource,
    }
  } catch {
    return null
  }
}

export function getConfiguredBtcUsdRate(): number | null {
  if (config.checkoutPricingPolicy === "invoice-historical-1pct-v1") return null
  return parseEnvRate()?.rate ?? null
}

export function getConfiguredPricingRateQuote(): BtcUsdRateQuote | null {
  if (config.checkoutPricingPolicy === "invoice-historical-1pct-v1") return null
  return parseEnvRate()
}
