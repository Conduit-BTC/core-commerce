import { normalizeCheckoutSourceDomain } from "../../protocol/checkout"
import { encodeProductNaddr } from "./product-reference"
import { isCheckoutPartnerCode } from "../../protocol/checkout/checkout-intent"
import { parseCheckoutIntentFragment } from "../shop/checkout-intent"
import {
  type ConduitBrowserLocation,
  type ConduitAppTarget,
  LOCAL_PORT_PAIRS,
  isConduitAppOrigin,
  isConduitMarketOrigin,
  type MarketCheckoutLinkItem,
} from "../../protocol/kernel/app-links"
import { getConfiguredAppOrigins } from "../runtime/nip89-app-identity"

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
 * else the store setting's URL (null when that is not set).
 */
export function inferConduitAppOrigin(
  target: ConduitAppTarget,
  location: ConduitBrowserLocation | undefined = typeof window === "undefined"
    ? undefined
    : window.location,
  deploymentBranch?: string
): string | null {
  const origins = getConfiguredAppOrigins()
  if (!location) return origins[target]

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

  return origins[target]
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

function checkoutLinkBase(marketOrigin: string, partner?: string): URL {
  let url: URL
  try {
    url = new URL(marketOrigin)
  } catch {
    throw new Error("Checkout link requires an absolute Market origin.")
  }
  if (!isConduitMarketOrigin(url, getConfiguredAppOrigins()))
    throw new Error("Checkout link requires a safe Market origin.")
  if (partner !== undefined && !isCheckoutPartnerCode(partner))
    throw new Error("Checkout link requires a valid partner code.")
  url.pathname = "/checkout"
  return url
}

/** A public one-product checkout link; current signed terms are resolved on arrival. */
export function buildMarketCheckoutBuyUrl(
  marketOrigin: string,
  productNaddr: string,
  quantity = 1,
  partner?: string,
  source?: string
): string {
  const url = checkoutLinkBase(marketOrigin, partner)
  const hash = new URLSearchParams({ buy: encodeProductNaddr(productNaddr) })
  if (quantity !== 1) hash.set("qty", String(quantity))
  if (partner) hash.set("partner", partner)
  if (source !== undefined) {
    const domain = normalizeCheckoutSourceDomain(source)
    if (!domain) throw new Error("Checkout source requires a public domain.")
    hash.set("source", domain)
  }
  if (parseCheckoutIntentFragment(hash.toString()).status !== "valid")
    throw new Error("Checkout link has invalid items or quantity.")
  url.hash = hash.toString()
  return url.toString()
}

/** A public one-merchant cart link; checkout validates the signed merchant on arrival. */
export function buildMarketCheckoutCartUrl(
  marketOrigin: string,
  items: readonly MarketCheckoutLinkItem[],
  partner?: string,
  source?: string
): string {
  const url = checkoutLinkBase(marketOrigin, partner)
  const hash = new URLSearchParams({
    cart: JSON.stringify({
      v: 1,
      items: items.map((item) => ({
        product: encodeProductNaddr(item.product),
        quantity: item.quantity,
      })),
    }),
  })
  if (partner) hash.set("partner", partner)
  if (source !== undefined) {
    const domain = normalizeCheckoutSourceDomain(source)
    if (!domain) throw new Error("Checkout source requires a public domain.")
    hash.set("source", domain)
  }
  if (parseCheckoutIntentFragment(hash.toString()).status !== "valid")
    throw new Error("Checkout link has invalid items or quantity.")
  url.hash = hash.toString()
  return url.toString()
}
