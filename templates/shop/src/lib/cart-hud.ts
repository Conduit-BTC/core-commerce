import { normalizePubkey } from "@conduit-markets/core"

type CartHudRouteMode = "expanded" | "compact" | "suppressed"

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
