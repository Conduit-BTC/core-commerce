/**
 * Known issues batch 14: checkout's price preview (`useCheckoutPricingPreview`,
 * used by `useCheckoutOffer`) kept the time of its first pricing, so a quote
 * turned stale only when the items or the rate changed, never with time.
 * Rendered with react-dom (`support/render-hook.ts`) and real timers: the
 * rate quote here expires 50 ms after the first render.
 */
import { afterAll, beforeAll, expect, it } from "bun:test"
import { type BtcUsdRateQuote, type CartItem } from "../src/internal"
import { DEFAULT_PRICING_RATE_MAX_AGE_MS } from "../src/protocol/pricing"
import { useCheckoutPricingPreview } from "../src/react/useCheckoutPricingPreview"
import { installHookWindow, renderHook } from "./support/render-hook"

const MERCHANT = "a".repeat(64)
/** A digital item priced in dollars: paying for it needs a fresh quote. */
const ITEMS: CartItem[] = [
  {
    productId: `30402:${MERCHANT}:ebook`,
    merchantPubkey: MERCHANT,
    title: "Ebook",
    price: 10,
    currency: "USD",
    quantity: 1,
    format: "digital",
  } as CartItem,
]

let restoreWindow: () => void
beforeAll(() => {
  restoreWindow = installHookWindow()
})
afterAll(() => restoreWindow())

it("known issues 14: a quote turns stale when it expires, with nothing else changing (was: it stayed ready)", async () => {
  const rate: BtcUsdRateQuote = {
    rate: 100_000,
    fetchedAt: Date.now() - DEFAULT_PRICING_RATE_MAX_AGE_MS + 50,
    source: "coinbase",
  }
  const view = await renderHook(
    (props: { items: CartItem[]; rate: BtcUsdRateQuote }) =>
      useCheckoutPricingPreview(props.items, props.rate),
    { items: ITEMS, rate }
  )
  expect(view.result.status).toBe("ok")

  await view.run(() => new Promise((resolve) => setTimeout(resolve, 150)))

  expect(view.result).toMatchObject({ status: "error", code: "stale_quote" })
  await view.unmount()
})
