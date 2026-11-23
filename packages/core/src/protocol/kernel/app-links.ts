// First-party app links: the Market and Merchant origin tables, the first-party origin checks, the Merchant order review URL and the checkout link item shape.

export type ConduitBrowserLocation = Pick<
  Location,
  "hostname" | "protocol" | "port"
>

export type ConduitAppTarget = "market" | "merchant"

export const PRODUCTION_ORIGINS: Record<ConduitAppTarget, string> = {
  market: "https://shop.conduit.market",
  merchant: "https://sell.conduit.market",
}

export const APP_HOST_PAIRS = [
  ["conduit-market-coo.pages.dev", "conduit-merchant-33n.pages.dev"],
] as const

export const LOCAL_PORT_PAIRS = [
  ["7000", "7001"],
  ["5173", "5174"],
  ["3000", "3001"],
] as const

export function isConduitAppOrigin(
  origin: string | URL,
  target: ConduitAppTarget
): boolean {
  let url: URL
  try {
    url = typeof origin === "string" ? new URL(origin) : origin
  } catch {
    return false
  }
  if (
    url.username ||
    url.password ||
    (url.pathname !== "/" && url.pathname !== "") ||
    url.search ||
    url.hash
  ) {
    return false
  }
  if (url.origin === PRODUCTION_ORIGINS[target]) return true
  const targetIndex = target === "market" ? 0 : 1
  if (
    APP_HOST_PAIRS.some(
      (pair) =>
        url.hostname === pair[targetIndex] ||
        url.hostname.endsWith(`.${pair[targetIndex]}`)
    )
  ) {
    return url.protocol === "https:"
  }
  return (
    (url.protocol === "http:" || url.protocol === "https:") &&
    LOCAL_PORT_PAIRS.some((pair) => url.port === pair[targetIndex])
  )
}

export function isConduitMarketOrigin(origin: string | URL): boolean {
  return isConduitAppOrigin(origin, "market")
}

export function isConduitMerchantOrigin(origin: string | URL): boolean {
  return isConduitAppOrigin(origin, "merchant")
}

/** Build a safe Merchant order-detail URL from a deployment origin. */
export function buildMerchantOrderReviewUrl(
  merchantOrigin: string,
  orderId: string
): string {
  const trimmedOrderId = orderId.trim()
  if (!trimmedOrderId) throw new Error("Order review URL requires an order id.")

  let url: URL
  try {
    url = new URL(merchantOrigin)
  } catch {
    throw new Error("Order review URL requires an absolute merchant origin.")
  }
  if (!isConduitMerchantOrigin(url)) {
    throw new Error("Order review URL requires a safe merchant origin.")
  }

  url.pathname = "/orders"
  url.searchParams.set("order", trimmedOrderId)
  return url.toString()
}

export type MarketCheckoutLinkItem = { product: string; quantity: number }
