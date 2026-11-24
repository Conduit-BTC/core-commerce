import {
  hasExactLiveProductAvailabilityEvidence,
  type ProductAvailabilityDiagnostic,
  type ProductAvailabilityIssue,
} from "../../protocol/catalog/commerce-read-model"
import type {
  CartAvailabilityReadDecision,
  CartProductAvailability,
} from "../../protocol/cart/cart-model"
import type { CommerceQueryMeta } from "../catalog/commerce"

type CartAvailabilityReadMeta = Pick<
  CommerceQueryMeta,
  "source" | "stale" | "degraded"
>

const AVAILABILITY_ISSUE_PRIORITY: readonly ProductAvailabilityIssue[] = [
  "invalid_product_reference",
  "product_missing",
  "listing_filtered",
  "lookup_unavailable",
  "lookup_partial",
  "cached_only",
  "pending",
]

export function getCartAvailabilityReadDecision(input: {
  productIds: readonly string[]
  availability: readonly CartProductAvailability[]
  meta: CartAvailabilityReadMeta | undefined
  diagnostics: readonly ProductAvailabilityDiagnostic[]
  querySucceeded: boolean
}): CartAvailabilityReadDecision {
  if (!input.querySucceeded) {
    return {
      status: "unverified",
      reason: "query_failed",
      diagnostics: input.diagnostics,
    }
  }

  const requestedProductIds = Array.from(new Set(input.productIds))
  const requestedProductIdSet = new Set(requestedProductIds)
  const diagnosticsByProductId = new Map(
    input.diagnostics.map((diagnostic) => [diagnostic.productId, diagnostic])
  )
  const availabilityByProductId = new Map(
    input.availability.map((entry) => [entry.productId, entry])
  )
  const exactEvidenceShape =
    requestedProductIds.length > 0 &&
    input.diagnostics.length === requestedProductIds.length &&
    diagnosticsByProductId.size === requestedProductIds.length &&
    input.availability.length === requestedProductIds.length &&
    availabilityByProductId.size === requestedProductIds.length &&
    input.diagnostics.every((diagnostic) =>
      requestedProductIdSet.has(diagnostic.productId)
    ) &&
    input.availability.every((entry) =>
      requestedProductIdSet.has(entry.productId)
    )

  if (!exactEvidenceShape) {
    return {
      status: "unverified",
      reason: "evidence_mismatch",
      diagnostics: input.diagnostics,
    }
  }

  const issue = AVAILABILITY_ISSUE_PRIORITY.find((candidate) =>
    input.diagnostics.some((diagnostic) => diagnostic.issue === candidate)
  )
  if (issue) {
    return {
      status: "unverified",
      reason: issue,
      diagnostics: input.diagnostics,
    }
  }

  const hasExactLiveEvidence = input.diagnostics.every((diagnostic) =>
    hasExactLiveProductAvailabilityEvidence(diagnostic, diagnostic.productId)
  )
  const hasRefreshedAvailability = input.availability.every(
    (entry) => entry.refreshed
  )
  if (
    input.meta?.source !== "commerce" ||
    !hasExactLiveEvidence ||
    !hasRefreshedAvailability
  ) {
    return {
      status: "unverified",
      reason: "evidence_mismatch",
      diagnostics: input.diagnostics,
    }
  }

  const partialCoverage = input.diagnostics.some(
    (diagnostic) =>
      diagnostic.coverage?.listing !== "complete" ||
      diagnostic.coverage.deletion !== "complete"
  )

  return {
    status: "verified_at_read",
    coverage: partialCoverage ? "partial" : "complete",
  }
}
