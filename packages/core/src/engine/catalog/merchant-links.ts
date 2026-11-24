import { inferConduitAppOrigin } from "./app-links"
import type { ConduitBrowserLocation } from "../../protocol/kernel/app-links"

/**
 * Map the current Market host to its paired Merchant origin so order
 * notifications stay inside the production, preview, signet, or local
 * environment that created them. Null when no seller app is known.
 */
export function inferMerchantOrigin(
  location: ConduitBrowserLocation | undefined = typeof window === "undefined"
    ? undefined
    : window.location
): string | null {
  return inferConduitAppOrigin(
    "merchant",
    location,
    import.meta.env.VITE_BUILD_BRANCH
  )
}
