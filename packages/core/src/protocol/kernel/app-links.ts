// Links between the buyer app (Market) and the seller app (Merchant): where
// each is deployed, which origins are safe link targets, the Merchant order
// review URL and the checkout link item shape. The deployments come from the
// store settings; callers pass them in.

export type ConduitBrowserLocation = Pick<
  Location,
  "hostname" | "protocol" | "port"
>

export type ConduitAppTarget = "market" | "merchant"

/** Where the two apps are deployed. */
export interface ConduitAppOrigins {
  /** The shop's public origin, or null when not set. */
  market: string | null
  /** The seller app's origin, or null when not set. */
  merchant: string | null
  /**
   * Preview deployments as [Market host, Merchant host] pairs; a host
   * matches itself and its subdomains.
   */
  previewHostPairs: readonly (readonly [string, string])[]
}

export const LOCAL_PORT_PAIRS = [
  ["7000", "7001"],
  ["5173", "5174"],
  ["3000", "3001"],
] as const

export function isConduitAppOrigin(
  origin: string | URL,
  target: ConduitAppTarget,
  origins: ConduitAppOrigins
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
  if (origins[target] && url.origin === origins[target]) return true
  const targetIndex = target === "market" ? 0 : 1
  if (
    origins.previewHostPairs.some(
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

export function isConduitMarketOrigin(
  origin: string | URL,
  origins: ConduitAppOrigins
): boolean {
  return isConduitAppOrigin(origin, "market", origins)
}

export function isConduitMerchantOrigin(
  origin: string | URL,
  origins: ConduitAppOrigins
): boolean {
  return isConduitAppOrigin(origin, "merchant", origins)
}

/** Build a safe Merchant order-detail URL from a deployment origin. */
export function buildMerchantOrderReviewUrl(
  merchantOrigin: string,
  orderId: string,
  origins: ConduitAppOrigins
): string {
  const trimmedOrderId = orderId.trim()
  if (!trimmedOrderId) throw new Error("Order review URL requires an order id.")

  let url: URL
  try {
    url = new URL(merchantOrigin)
  } catch {
    throw new Error("Order review URL requires an absolute merchant origin.")
  }
  if (!isConduitMerchantOrigin(url, origins)) {
    throw new Error("Order review URL requires a safe merchant origin.")
  }

  url.pathname = "/orders"
  url.searchParams.set("order", trimmedOrderId)
  return url.toString()
}

export type MarketCheckoutLinkItem = { product: string; quantity: number }
