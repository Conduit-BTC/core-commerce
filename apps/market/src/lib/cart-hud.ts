import { normalizePubkey, type CartHudCheckoutCapability } from "@conduit/core"

export type CartHudRouteMode = "expanded" | "compact" | "suppressed"

export function getCartHudRouteMode(pathname: string): CartHudRouteMode {
  if (
    pathname === "/" ||
    pathname === "/products" ||
    pathname === "/products/"
  ) {
    return "expanded"
  }
  if (
    pathname.startsWith("/store/") ||
    (pathname.lastIndexOf("/") === 0 && !!normalizePubkey(pathname.slice(1))) ||
    pathname === "/events" ||
    pathname.startsWith("/events/")
  ) {
    return "expanded"
  }
  if (pathname.startsWith("/products/")) return "compact"
  return "suppressed"
}

export function getCartHudCheckoutFallbackMessage(
  capability: CartHudCheckoutCapability
): string {
  if (capability.state === "zap_ready") {
    return "Ready to zap out. Checkout confirms the merchant payment endpoint before paying."
  }
  if (capability.blockers.includes("price_unavailable")) {
    return "Checkout is needed to refresh the cart total."
  }
  if (capability.blockers.includes("shipping_unavailable")) {
    return "Checkout is needed to confirm shipping."
  }
  if (capability.blockers.includes("merchant_lightning_unavailable")) {
    return "Checkout is needed to choose an available payment path."
  }
  if (capability.blockers.includes("wallet_unavailable")) {
    return "Checkout is needed because an automatic wallet payment is not ready."
  }
  return "Checkout is needed to confirm shipping and payment readiness."
}
