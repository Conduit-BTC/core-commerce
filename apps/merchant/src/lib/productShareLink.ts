import { config, getProductUrl } from "@conduit/core"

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
