import { encodeProductNaddr } from "./product-reference"
import {
  type ConduitBrowserLocation,
  type ConduitAppTarget,
  LOCAL_PORT_PAIRS,
  isConduitAppOrigin,
  isConduitMarketOrigin,
} from "../../protocol/kernel/app-links"
import {
  getConfiguredAppOrigins,
  getConfiguredBuildBranch,
  isLocalTestMode,
} from "../runtime/nip89-app-identity"

const CLOUDFLARE_PAGES_BRANCH_ALIAS_MAX_LENGTH = 28

function cloudflarePagesBranchAlias(
  branchName: string | undefined
): string | null {
  if (!branchName || branchName.trim().toLowerCase() === "main") return null

  const alias = branchName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .slice(0, CLOUDFLARE_PAGES_BRANCH_ALIAS_MAX_LENGTH)
    .replace(/^-+|-+$/g, "")

  return alias || null
}

function replaceHostSuffix(
  hostname: string,
  sourceHost: string,
  targetHost: string,
  previewBranchAlias?: string | null
): string | null {
  if (hostname === sourceHost) return targetHost
  if (!hostname.endsWith(`.${sourceHost}`)) return null
  if (previewBranchAlias) return `${previewBranchAlias}.${targetHost}`
  return `${hostname.slice(0, -sourceHost.length)}${targetHost}`
}

/**
 * Resolve the paired Market or Merchant origin for the current deployment:
 * the current origin when it is one, the paired preview or local host, or
 * else the store setting's URL (null when that is not set). In mock mode
 * (mock payments or the local test relay) the store setting is the live app,
 * which cannot see this data, so it is never the answer: null instead. A
 * preview host pairs by `deploymentBranch`, by default the build's branch.
 */
export function inferConduitAppOrigin(
  target: ConduitAppTarget,
  location: ConduitBrowserLocation | undefined = typeof window === "undefined"
    ? undefined
    : window.location,
  deploymentBranch: string | undefined = getConfiguredBuildBranch()
): string | null {
  const origins = getConfiguredAppOrigins()
  const fallback = isLocalTestMode() ? null : origins[target]
  if (!location) return fallback

  const { hostname, protocol, port } = location
  const currentOrigin = `${protocol}//${hostname}${port ? `:${port}` : ""}`
  if (isConduitAppOrigin(currentOrigin, target, origins)) return currentOrigin

  const sourceIndex = target === "merchant" ? 0 : 1
  const targetIndex = target === "merchant" ? 1 : 0
  const previewBranchAlias = cloudflarePagesBranchAlias(deploymentBranch)

  for (const pair of origins.previewHostPairs) {
    const pairedHostname = replaceHostSuffix(
      hostname,
      pair[sourceIndex],
      pair[targetIndex],
      previewBranchAlias
    )
    if (pairedHostname) return `${protocol}//${pairedHostname}`
  }

  for (const pair of LOCAL_PORT_PAIRS) {
    if (port === pair[sourceIndex]) {
      return `${protocol}//${hostname}:${pair[targetIndex]}`
    }
  }

  return fallback
}

/** Build a stable Market product URL from a kind-30402 address coordinate. */
export function buildMarketProductShareUrl(
  marketOrigin: string,
  productAddressId: string,
  sourceRelayUrls: readonly string[] = []
): string {
  let url: URL
  try {
    url = new URL(marketOrigin)
  } catch {
    throw new Error("Product share URL requires an absolute Market origin.")
  }
  if (!isConduitMarketOrigin(url, getConfiguredAppOrigins())) {
    throw new Error("Product share URL requires a safe Market origin.")
  }

  const naddr = encodeProductNaddr(productAddressId, sourceRelayUrls)
  url.pathname = `/products/${naddr}`
  return url.toString()
}
