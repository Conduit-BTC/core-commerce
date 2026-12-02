import { config, getIdentityUrl, getProductUrl } from "@conduit-markets/core"

/** The shop's page for a product, or null when no shop address is known. */
export function getShareableProductUrl(
  productAddressId: string,
  sourceRelayUrls: readonly string[]
): string | null {
  try {
    return getProductUrl(productAddressId, sourceRelayUrls)
  } catch {
    return null
  }
}

/**
 * The shop's profile page for an account, or null when no shop address is
 * known: core then gives a path on this site, and the seller app has no
 * route for it.
 */
export function getShopIdentityUrl(pubkey: string): string | null {
  const url = getIdentityUrl(pubkey)
  return url.startsWith("/") ? null : url
}

/**
 * The note shown once above the product cards when they have no share links.
 * In mock mode (mock payments or the local test relay; core's
 * `isLocalTestMode`) core never links to the configured shop, only to one on
 * a paired local port.
 */
export function getProductShareHint(
  cfg: Pick<
    typeof config,
    "lightningNetwork" | "e2eRelayIsolationEnabled"
  > = config
): string {
  return cfg.lightningNetwork === "mock" || cfg.e2eRelayIsolationEnabled
    ? "In mock mode share links only point at a shop on this computer: run the shop on the port paired with this app (shop 3000, seller app 3001)."
    : "Set the shop address (app.shopUrl in the store settings) to get share links for your products."
}
