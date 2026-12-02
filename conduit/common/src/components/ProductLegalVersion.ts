// Conduit's Product legal versions and official hosts, for Conduit's shop and
// seller app (scripts/conduit/make_apps.ts copies conduit/common into both).
// The page paths come from the component kit and are re-exported here for
// the archived legal versions.
export { PRODUCT_PRIVACY_PATH, PRODUCT_TERMS_PATH } from "@conduit-markets/ui"

export const PRODUCT_PRIVACY_CANONICAL_URL =
  "https://shop.conduit.market/privacy-policy" as const
export const PRODUCT_TERMS_CANONICAL_URL =
  "https://shop.conduit.market/terms-of-service" as const
export const WEBSITE_PRIVACY_URL =
  "https://conduit.market/privacy-policy" as const
export const WEBSITE_TERMS_URL =
  "https://conduit.market/terms-of-service" as const

export const PRODUCT_LEGAL_VERSION =
  "conduit-product-legal-v1.3-2026-09-17" as const
export const PRODUCT_LEGAL_EFFECTIVE_DATE = "2026-09-17" as const
export const PRODUCT_LEGAL_EFFECTIVE_DATE_LABEL = "September 17, 2026" as const
export const PRODUCT_LEGAL_LAST_UPDATED_DATE = "2026-09-17" as const
export const PRODUCT_LEGAL_LAST_UPDATED_DATE_LABEL =
  "September 17, 2026" as const

const OFFICIAL_PRODUCT_HOSTS = new Set<string>([
  "shop.conduit.market",
  "sell.conduit.market",
])

const CONDUIT_PRODUCT_PREVIEW_PROJECT_HOSTS = new Set<string>([
  "conduit-market-coo.pages.dev",
  "conduit-merchant-33n.pages.dev",
  "conduit-market-signet.pages.dev",
  "conduit-merchant-signet.pages.dev",
])

export type ProductLegalHostMode = "official" | "review-preview" | "independent"

export const PRODUCT_LEGAL_VERSION_HISTORY = Object.freeze([
  Object.freeze({
    version: "conduit-product-legal-v1.0-2026-08-09",
    effectiveDate: "2026-08-09",
    lastUpdatedDate: "2026-08-09",
    archivedSource:
      "conduit/common/src/legal/versions/product-legal-v1.0-2026-08-09.tsx",
  }),
  Object.freeze({
    version: "conduit-product-legal-v1.1-2026-08-09",
    effectiveDate: "2026-08-09",
    lastUpdatedDate: "2026-08-09",
    archivedSource:
      "conduit/common/src/legal/versions/product-legal-v1.1-2026-08-09.tsx",
  }),
  Object.freeze({
    version: "conduit-product-legal-v1.2-2026-09-17",
    effectiveDate: "2026-09-17",
    lastUpdatedDate: "2026-09-17",
    archivedSource:
      "conduit/common/src/legal/versions/product-legal-v1.2-2026-09-17.tsx",
  }),
  Object.freeze({
    version: PRODUCT_LEGAL_VERSION,
    effectiveDate: PRODUCT_LEGAL_EFFECTIVE_DATE,
    lastUpdatedDate: PRODUCT_LEGAL_LAST_UPDATED_DATE,
    archivedSource:
      "conduit/common/src/legal/versions/product-legal-v1.3-2026-09-17.tsx",
  }),
])

export function isOfficialProductHostname(hostname: string): boolean {
  return OFFICIAL_PRODUCT_HOSTS.has(hostname.trim().toLowerCase())
}

export function isConduitProductLegalPreviewHostname(
  hostname: string
): boolean {
  const normalizedHostname = hostname.trim().toLowerCase()

  for (const projectHostname of CONDUIT_PRODUCT_PREVIEW_PROJECT_HOSTS) {
    if (normalizedHostname === projectHostname) return true
    if (!normalizedHostname.endsWith(`.${projectHostname}`)) continue

    const deploymentLabel = normalizedHostname.slice(
      0,
      -(projectHostname.length + 1)
    )
    if (deploymentLabel && !deploymentLabel.includes(".")) return true
  }

  return false
}

export function getProductLegalHostMode(
  hostname: string,
  deploymentProfile: string
): ProductLegalHostMode {
  if (isOfficialProductHostname(hostname)) return "official"
  if (
    deploymentProfile.trim().toLowerCase() === "preview" &&
    isConduitProductLegalPreviewHostname(hostname)
  ) {
    return "review-preview"
  }
  return "independent"
}
