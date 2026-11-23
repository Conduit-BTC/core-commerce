// Local product write rules: the commit and legacy-stage input shapes, the signed product coordinate, and the exact rejected-listing recovery lineage.

import {
  EVENT_KINDS,
  isValidSignedPublicNostrEvent,
  type SignedPublicNostrEvent,
} from "../kernel"
import type { LocalProductShippingJob } from "../shipping/model"
import type {
  LocalProductStockCheckpoint,
  ProductDeletionDeliveryJob,
  ProductListingDeliveryJob,
} from "./model"
import {
  getProductListingDeliveryJobId,
  isTerminalRecoverableProductListingJob,
} from "./product-listing-delivery-family"
import { isProductListingEventReplayEligible } from "./product-listing-delivery-job"

export interface LocalProductWriteExpectedRevision {
  addressId: string
  /** Null only for a coordinate with no known locally signed revision. */
  eventId: string | null
}

export interface LocalProductWriteStockInput {
  orderId: string
  adjustment: LocalProductStockCheckpoint["adjustment"]
  /** Only a terminally rejected local revision may be re-signed. */
  replacesSignedEventId?: string
}

/** Prepared, exact signed bytes. This function never signs or touches a relay. */
export interface LocalProductWriteCommitInput {
  intentId: string
  merchantPubkey: string
  expectedRevisions: readonly LocalProductWriteExpectedRevision[]
  /** Unchanged captured family members that must still match at local commit. */
  additionalExpectedRevisions?: readonly LocalProductWriteExpectedRevision[]
  listingJob?: ProductListingDeliveryJob
  deletionJob?: ProductDeletionDeliveryJob
  shippingJobs?: readonly LocalProductShippingJob[]
  stock?: LocalProductWriteStockInput
  /** Explicitly reconcile unfinished listing-only deliveries on affected coordinates. */
  reconcileListingJobIds?: readonly string[]
  /** Recheck the pinned account session after waiting for local coordination. */
  shouldContinue?: () => boolean
  now?: () => number
}

export type LocalLegacyProductWriteRecovery =
  | { kind: "mixed_deletion"; previousDeletionEventId: string }
  | { kind: "listing_republish"; previousListingJobId: string }
  | { kind: "stock_republish"; previousStockEventId: string }

export interface LocalLegacyProductWriteStageInput {
  merchantPubkey: string
  expectedRevisions: readonly LocalProductWriteExpectedRevision[]
  signedListings: readonly SignedPublicNostrEvent[]
  signedDeletion?: SignedPublicNostrEvent
  recovery: LocalLegacyProductWriteRecovery
  shouldContinue?: () => boolean
}

export function productAddressId(event: SignedPublicNostrEvent): string {
  if (
    !isValidSignedPublicNostrEvent(event) ||
    event.kind !== EVENT_KINDS.PRODUCT
  ) {
    throw new Error("Product write requires an exact signed listing")
  }
  const dTags = event.tags.filter(([name]) => name === "d")
  const dTag = dTags.length === 1 ? dTags[0]?.[1] : undefined
  if (!dTag) throw new Error("Signed product coordinate is missing")
  return `${EVENT_KINDS.PRODUCT}:${event.pubkey}:${dTag}`
}

export function isExactNewerListingSuccessor(
  previous: ProductListingDeliveryJob,
  successor: ProductListingDeliveryJob
): boolean {
  if (
    previous.id === successor.id ||
    previous.merchantPubkey !== successor.merchantPubkey ||
    previous.companionDeletionJobId ||
    successor.companionDeletionJobId ||
    (previous.prerequisiteShippingEventIds?.length ?? 0) > 0 ||
    (successor.prerequisiteShippingEventIds?.length ?? 0) > 0 ||
    successor.replacesRejectedListingJobId !== previous.id ||
    previous.signedEvents.length !== successor.signedEvents.length
  ) {
    return false
  }
  try {
    if (
      previous.id !== getProductListingDeliveryJobId(previous.signedEvents) ||
      successor.id !== getProductListingDeliveryJobId(successor.signedEvents)
    ) {
      return false
    }
    const previousByAddress = new Map<string, SignedPublicNostrEvent>()
    for (const event of previous.signedEvents) {
      if (
        event.pubkey !== previous.merchantPubkey ||
        !isValidSignedPublicNostrEvent(event)
      ) {
        return false
      }
      previousByAddress.set(productAddressId(event), event)
    }
    if (previousByAddress.size !== previous.signedEvents.length) return false
    const nextAddresses = new Set<string>()
    for (const event of successor.signedEvents) {
      if (
        event.pubkey !== successor.merchantPubkey ||
        !isValidSignedPublicNostrEvent(event)
      ) {
        return false
      }
      const addressId = productAddressId(event)
      const source = previousByAddress.get(addressId)
      if (
        !source ||
        nextAddresses.has(addressId) ||
        event.created_at <= source.created_at
      ) {
        return false
      }
      nextAddresses.add(addressId)
    }
    return nextAddresses.size === previousByAddress.size
  } catch {
    return false
  }
}

export function getExactRejectedListingSuccessors(
  job: ProductListingDeliveryJob,
  byId: ReadonlyMap<string, ProductListingDeliveryJob>
): ProductListingDeliveryJob[] {
  const descendants: ProductListingDeliveryJob[] = []
  const seen = new Set([job.id])
  let current = job
  while (current.replacedByListingJobId) {
    const successor = byId.get(current.replacedByListingJobId)
    if (
      !successor ||
      seen.has(successor.id) ||
      successor.readyForDelivery !== true ||
      !isExactNewerListingSuccessor(current, successor)
    ) {
      break
    }
    descendants.push(successor)
    seen.add(successor.id)
    current = successor
  }
  return descendants
}

export function exactListingRecoveryLineage(
  previous: ProductListingDeliveryJob,
  listings: readonly ProductListingDeliveryJob[],
  byId: ReadonlyMap<string, ProductListingDeliveryJob>
): ProductListingDeliveryJob[] | null {
  if (previous.replacesRejectedListingJobId) {
    const source = byId.get(previous.replacesRejectedListingJobId)
    if (
      !source ||
      !getExactRejectedListingSuccessors(source, byId).some(
        (successor) => successor.id === previous.id
      )
    ) {
      return null
    }
  }
  return [
    previous,
    ...listings.filter(
      (ancestor) =>
        ancestor.id !== previous.id &&
        ancestor.merchantPubkey === previous.merchantPubkey &&
        getExactRejectedListingSuccessors(ancestor, byId).some(
          (successor) => successor.id === previous.id
        )
    ),
  ]
}

/**
 * An exact failed listing can be deliberately re-signed onto the current plan.
 * Historical relay targets remain evidence, not required convergence coverage.
 * A delivered tip uses ordinary editing instead of a special recovery action.
 */
export function requiredProductListingRecoveryRelayUrls(
  previousId: string,
  listings: readonly ProductListingDeliveryJob[]
): string[] | null {
  const byId = new Map(listings.map((job) => [job.id, job]))
  const previous = byId.get(previousId)
  if (
    byId.size !== listings.length ||
    !previous ||
    previous.replacedByListingJobId !== undefined ||
    previous.companionDeletionJobId !== undefined ||
    (previous.prerequisiteShippingEventIds?.length ?? 0) > 0 ||
    !isTerminalRecoverableProductListingJob(previous) ||
    previous.signedEvents.some(
      (event) => !isProductListingEventReplayEligible(previous, event.id)
    ) ||
    !exactListingRecoveryLineage(previous, listings, byId)
  )
    return null
  return []
}
