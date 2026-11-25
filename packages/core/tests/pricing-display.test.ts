import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createElement } from "react"
import { renderToString } from "react-dom/server"
import { config } from "../src"
import {
  BTC_USD_RATE_QUERY_KEY,
  fetchBtcUsdRate,
  getBtcUsdRateQueryKey,
  getConfiguredBtcUsdRate,
  getConfiguredPricingRateQuote,
  useBtcUsdRate,
  useDisplayBtcUsdRate,
} from "../src/internal"
import {
  BTC_USD_DISPLAY_RATE_QUERY_KEY,
  fetchDisplayBtcUsdRate,
} from "../src/platform-web/rates/btc-usd-rate"
import { PRICING_PROVIDER_URLS } from "../src/platform-web/rates/common-rate-provider"
import type { BtcUsdRateQuote } from "../src"
import { stubFetch } from "../../../tests/support/fetch-stub"

const ECONOMIC_STORAGE = "conduit:btc-usd-rate"
const DISPLAY_STORAGE = "conduit:btc-usd-display-rate"
const HISTORICAL_STORAGE = "conduit:btc-usd-rate:invoice-historical-1pct-v1"
const originalFetch = globalThis.fetch
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window")
const originalConfig = {
  policy: config.checkoutPricingPolicy,
}
const originalEnv = [
  process.env.VITE_BTC_USD_RATE,
  process.env.VITE_FIAT_USD_RATES,
]
const stored = new Map<string, string>()
const calls: string[] = []
const clients: QueryClient[] = []

beforeEach(() => {
  config.checkoutPricingPolicy = "signed-v1"
  delete process.env.VITE_BTC_USD_RATE
  delete process.env.VITE_FIAT_USD_RATES
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => stored.set(key, value),
      },
    },
  })
})

afterEach(() => {
  globalThis.fetch = originalFetch
  config.checkoutPricingPolicy = originalConfig.policy
  for (const [index, name] of [
    "VITE_BTC_USD_RATE",
    "VITE_FIAT_USD_RATES",
  ].entries()) {
    if (originalEnv[index] === undefined) delete process.env[name]
    else process.env[name] = originalEnv[index]
  }
  if (originalWindow)
    Object.defineProperty(globalThis, "window", originalWindow)
  else Reflect.deleteProperty(globalThis, "window")
  for (const client of clients.splice(0)) client.clear()
  stored.clear()
  calls.length = 0
})

function publicPrices(
  options: { primaryDown?: boolean; allDown?: boolean } = {}
) {
  globalThis.fetch = stubFetch(async (input) => {
    const url = String(input)
    calls.push(url)
    if (options.allDown) return new Response("Unavailable", { status: 503 })
    if (url === PRICING_PROVIDER_URLS.mempool && !options.primaryDown)
      return Response.json({ USD: 80_000 })
    if (url === PRICING_PROVIDER_URLS.coinbase)
      return Response.json({
        data: { base: "BTC", currency: "USD", amount: "81000" },
      })
    if (url === PRICING_PROVIDER_URLS.frankfurter)
      return Response.json({
        base: "USD",
        amount: 1,
        date: new Date().toISOString().slice(0, 10),
        rates: { EUR: 0.9 },
      })
    return new Response("Unavailable", { status: 503 })
  })
}

function renderRate(client: QueryClient, useRate = useDisplayBtcUsdRate) {
  let observed: ReturnType<typeof useBtcUsdRate> | undefined
  function Rate() {
    observed = useRate()
    return null
  }
  renderToString(
    createElement(QueryClientProvider, { client }, createElement(Rate))
  )
  return observed!
}

function client() {
  const result = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(result)
  return result
}

function quote(rate: number): BtcUsdRateQuote {
  return { rate, source: "mempool", fetchedAt: Date.now() - 60_000 }
}

describe("display-only currency estimates", () => {
  it("uses public rates", async () => {
    publicPrices()
    const result = await fetchDisplayBtcUsdRate()
    expect(result.rate).toBe(80_000)
    expect(result.source).toBe("mempool")
    expect(result.fiatUsdRates?.EUR).toBeCloseTo(1 / 0.9)
    expect(calls).toContain(PRICING_PROVIDER_URLS.mempool)
  })

  it("fails over between public providers", async () => {
    publicPrices({ primaryDown: true })
    const result = await fetchDisplayBtcUsdRate()
    expect(result.rate).toBe(81_000)
    expect(result.source).toBe("coinbase")
    expect(calls).toContain(PRICING_PROVIDER_URLS.coinbase)
  })

  it("refreshes display cache/storage without changing the economic cache/storage", async () => {
    publicPrices()
    const economic = quote(70_000)
    const display = quote(75_000)
    stored.set(ECONOMIC_STORAGE, JSON.stringify(economic))
    stored.set(DISPLAY_STORAGE, JSON.stringify(display))
    const queries = client()
    queries.setQueryData(BTC_USD_RATE_QUERY_KEY, economic)
    expect(renderRate(queries).data?.rate).toBe(75_000)
    expect(renderRate(queries, useBtcUsdRate).data?.rate).toBe(70_000)

    // SSR has no mounted observer; hydrate the observed value before refetching.
    queries.setQueryData(BTC_USD_DISPLAY_RATE_QUERY_KEY, display)
    await queries.refetchQueries({
      queryKey: BTC_USD_DISPLAY_RATE_QUERY_KEY,
      exact: true,
    })
    expect(
      queries.getQueryData<BtcUsdRateQuote>(BTC_USD_DISPLAY_RATE_QUERY_KEY)
        ?.rate
    ).toBe(80_000)
    expect(JSON.parse(stored.get(DISPLAY_STORAGE)!).rate).toBe(80_000)
    expect(queries.getQueryData(BTC_USD_RATE_QUERY_KEY)).toEqual(economic)
    expect(JSON.parse(stored.get(ECONOMIC_STORAGE)!)).toEqual(economic)
  })

  it("uses only the display's saved estimate during a public-provider outage", async () => {
    publicPrices({ allDown: true })
    stored.set(ECONOMIC_STORAGE, JSON.stringify(quote(70_000)))
    expect(renderRate(client()).data).toBeUndefined()
    const display = quote(75_000)
    stored.set(DISPLAY_STORAGE, JSON.stringify(display))
    const queries = client()
    expect(renderRate(queries).data).toEqual(display)
    queries.setQueryData(BTC_USD_DISPLAY_RATE_QUERY_KEY, display)
    await queries.refetchQueries({
      queryKey: BTC_USD_DISPLAY_RATE_QUERY_KEY,
      exact: true,
    })
    expect(queries.getQueryData(BTC_USD_DISPLAY_RATE_QUERY_KEY)).toEqual(
      display
    )
    expect(JSON.parse(stored.get(DISPLAY_STORAGE)!)).toEqual(display)
    expect(calls.length).toBeGreaterThan(0)
  })

  it("prefers the configured environment rate outside historical pricing", async () => {
    process.env.VITE_BTC_USD_RATE = "100000"
    publicPrices()
    expect((await fetchBtcUsdRate()).source).toBe("env")
    expect((await fetchDisplayBtcUsdRate()).source).toBe("env")
    expect(calls).toEqual([])
    delete process.env.VITE_BTC_USD_RATE
    expect((await fetchBtcUsdRate()).rate).toBe(80_000)
  })

  it("uses current public observations for historical pricing while display overrides remain display-only", async () => {
    config.checkoutPricingPolicy = "invoice-historical-1pct-v1"
    process.env.VITE_BTC_USD_RATE = "100000"
    publicPrices()
    expect(getConfiguredBtcUsdRate()).toBeNull()
    expect(getConfiguredPricingRateQuote()).toBeNull()
    const observed = await fetchBtcUsdRate()
    expect(observed.rate).toBe(80_000)
    expect(observed.source).toBe("mempool")
    expect((await fetchDisplayBtcUsdRate()).source).toBe("env")
  })

  it("refreshes historical pricing in its own policy cache and storage", async () => {
    const signed = quote(70_000)
    const display = quote(75_000)
    const historical = quote(79_000)
    stored.set(ECONOMIC_STORAGE, JSON.stringify(signed))
    stored.set(DISPLAY_STORAGE, JSON.stringify(display))
    stored.set(HISTORICAL_STORAGE, JSON.stringify(historical))
    const queries = client()
    queries.setQueryData(BTC_USD_RATE_QUERY_KEY, signed)
    queries.setQueryData(BTC_USD_DISPLAY_RATE_QUERY_KEY, display)
    config.checkoutPricingPolicy = "invoice-historical-1pct-v1"
    const historicalKey = getBtcUsdRateQueryKey()
    expect(historicalKey).toEqual([
      "btc-usd-rate",
      "invoice-historical-1pct-v1",
    ])
    process.env.VITE_BTC_USD_RATE = "100000"
    publicPrices()
    expect(renderRate(queries, useBtcUsdRate).data).toEqual(historical)
    queries.setQueryData(historicalKey, historical)
    await queries.refetchQueries({ queryKey: historicalKey, exact: true })
    expect(queries.getQueryData<BtcUsdRateQuote>(historicalKey)?.rate).toBe(
      80_000
    )
    expect(JSON.parse(stored.get(HISTORICAL_STORAGE)!).rate).toBe(80_000)
    expect(queries.getQueryData(BTC_USD_RATE_QUERY_KEY)).toEqual(signed)
    expect(queries.getQueryData(BTC_USD_DISPLAY_RATE_QUERY_KEY)).toEqual(
      display
    )
    expect(JSON.parse(stored.get(ECONOMIC_STORAGE)!)).toEqual(signed)
    expect(JSON.parse(stored.get(DISPLAY_STORAGE)!)).toEqual(display)
    delete process.env.VITE_BTC_USD_RATE
    config.checkoutPricingPolicy = "signed-v1"
    expect(getBtcUsdRateQueryKey()).toBe(BTC_USD_RATE_QUERY_KEY)
    expect(renderRate(queries, useBtcUsdRate).data).toEqual(signed)
  })
})
