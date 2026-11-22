import {
  buildMarketProductShareUrl,
  inferConduitAppOrigin,
  pubkeyToNpub,
  type ConduitBrowserLocation,
} from "@conduit/core"

// Maps the current merchant host to its paired market origin so links open the
// buyer/merchant profile on the market app (including preview + local dev).
export function inferMarketOrigin(
  location: ConduitBrowserLocation | undefined = typeof window === "undefined"
    ? undefined
    : window.location
): string {
  return inferConduitAppOrigin(
    "market",
    location,
    import.meta.env.VITE_BUILD_BRANCH
  )
}

export function inferMerchantOrigin(
  location: ConduitBrowserLocation | undefined = typeof window === "undefined"
    ? undefined
    : window.location
): string {
  return inferConduitAppOrigin(
    "merchant",
    location,
    import.meta.env.VITE_BUILD_BRANCH
  )
}

export function getIdentityUrl(pubkey: string): string {
  return `${inferMarketOrigin()}/${encodeURIComponent(pubkeyToNpub(pubkey))}`
}

export function getProductUrl(
  productAddressId: string,
  sourceRelayUrls: readonly string[] = []
): string {
  return buildMarketProductShareUrl(
    inferMarketOrigin(),
    productAddressId,
    sourceRelayUrls
  )
}

export interface MerchantAuthHandoffSearch {
  authRequired?: true
}

export function parseMerchantAuthHandoffSearch(
  search: Record<string, unknown>
): MerchantAuthHandoffSearch {
  const authRequired =
    search.authRequired === true || search.authRequired === "true"
  return {
    ...(authRequired ? { authRequired: true as const } : {}),
  }
}
