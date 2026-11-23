import {
  inferConduitAppOrigin,
  type ConduitBrowserLocation,
} from "@conduit/core"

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
