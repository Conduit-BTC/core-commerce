// Commerce read model: read sources, sort modes, read plans and policies, capabilities, and product availability diagnostics.

export type CommerceReadSource = "commerce" | "public" | "local_cache"
export type CommerceSortMode =
  "newest" | "price_asc" | "price_desc" | "updated_at_desc"
export type CommerceReadPlanName =
  | "marketplace_products"
  | "merchant_storefront"
  | "product_detail"
  | "profile_batch"
  | "protected_conversation_list"
  | "conversation_detail"

export interface CommerceCapabilities {
  sortModes: CommerceSortMode[]
  textSearch: boolean
  protectedSummaries: boolean
  canonicalFreshness: boolean
  cursorPagination: boolean
}

export interface CommerceReadPolicy {
  maxRelays?: number
  connectTimeoutMs?: number
  fetchTimeoutMs?: number
}

export interface CommerceReadPlan {
  name: CommerceReadPlanName
  sources: CommerceReadSource[]
}

const READ_PLANS: Record<CommerceReadPlanName, CommerceReadSource[]> = {
  marketplace_products: ["public", "local_cache"],
  merchant_storefront: ["commerce", "public", "local_cache"],
  product_detail: ["commerce", "public", "local_cache"],
  profile_batch: ["public", "local_cache"],
  protected_conversation_list: ["commerce", "public", "local_cache"],
  conversation_detail: ["commerce", "public", "local_cache"],
}

export function resolveReadPlan(name: CommerceReadPlanName): CommerceReadPlan {
  return {
    name,
    sources: [...READ_PLANS[name]],
  }
}

/** Typed reason a requested product coordinate is not authoritatively live. */
export type ProductAvailabilityIssue =
  | "invalid_product_reference"
  | "lookup_unavailable"
  | "lookup_partial"
  | "product_missing"
  | "listing_filtered"
  | "cached_only"
  | "pending"

export interface ProductAvailabilityDiagnostic {
  /** The productId exactly as requested by the caller. */
  productId: string
  addressId: string | null
  /** Null only when a selected version has adequate positive live evidence. */
  issue: ProductAvailabilityIssue | null
  /** Relay coverage is evidence, not a claim of global Nostr completeness. */
  coverage?: {
    listing: ProductAvailabilityCoverage
    deletion: ProductAvailabilityCoverage
  }
}

export type ProductAvailabilityCoverage = "complete" | "partial" | "unavailable"

/**
 * Positive live evidence for one exact listing coordinate. This does not claim
 * complete relay coverage, global freshness, or an inventory reservation.
 */
export function hasExactLiveProductAvailabilityEvidence(
  diagnostic: ProductAvailabilityDiagnostic | undefined,
  expectedAddressId: string
): boolean {
  return (
    expectedAddressId.length > 0 &&
    diagnostic?.addressId === expectedAddressId &&
    diagnostic.issue === null &&
    diagnostic.coverage !== undefined &&
    diagnostic.coverage.listing !== "unavailable"
  )
}
