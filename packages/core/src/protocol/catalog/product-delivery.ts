import { EVENT_KINDS } from "../kernel/kinds"
import { isTerminalRecoverableProductListingJob } from "./product-listing-delivery-family"
import { productDeletionEvidenceFromSignedEvent } from "./product-deletion"
import type {
  ProductDeletionDeliveryJob,
  ProductListingDeliveryJob,
} from "./model"
import type { PublishWithPlannerResult } from "../network/relay-results"

type ProductFamilyRecoveryRecord = {
  eventId: string
  dTag: string | null
  product: { pubkey: string }
}

export function getRejectedMixedDeletionRecoveryTargets(
  job: ProductDeletionDeliveryJob,
  merchantPubkey: string
): { eventId: string; addressId: string; sourceRelayUrls: string[] }[] | null {
  if (job.signedEvent.pubkey !== merchantPubkey) return null
  const eventIds = job.signedEvent.tags
    .filter(([name]) => name === "e")
    .map(([, eventId]) => eventId)
  const addresses = job.signedEvent.tags
    .filter(([name]) => name === "a")
    .map(([, addressId]) => addressId)
  const evidence = productDeletionEvidenceFromSignedEvent(job.signedEvent)
  if (
    !eventIds.length ||
    eventIds.length !== addresses.length ||
    new Set(eventIds).size !== eventIds.length ||
    new Set(addresses).size !== addresses.length ||
    evidence?.length !== eventIds.length + addresses.length ||
    eventIds.some((id) => !/^[0-9a-f]{64}$/.test(id ?? "")) ||
    addresses.some(
      (address) =>
        !address?.startsWith(`${EVENT_KINDS.PRODUCT}:${merchantPubkey}:`)
    )
  ) {
    return null
  }
  const sourceRelayUrls = job.relayPlan
    .filter((target) => target.roles.includes("source"))
    .map((target) => target.relayUrl)
  return eventIds.map((eventId, index) => ({
    eventId: eventId!,
    addressId: addresses[index]!,
    sourceRelayUrls,
  }))
}

/**
 * A failed outbox row is historical evidence, not permission to re-sign a
 * stale product. Only the current, same-author local revision may be
 * explicitly restarted against a new relay plan.
 */
export function getTerminalRejectedListingRecoveryDTags(
  job: ProductListingDeliveryJob,
  family: ProductFamilyRecoveryRecord & {
    variations: readonly ProductFamilyRecoveryRecord[]
  },
  companionDeletion?: ProductDeletionDeliveryJob
): string[] | null {
  if (!isTerminalRecoverableProductListingJob(job)) {
    return null
  }
  if (job.companionDeletionJobId) {
    // A failed mixed family must restart both signed intents together. Its
    // original deletion is still queued, never independently actionable.
    if (
      !companionDeletion ||
      companionDeletion.id !== job.companionDeletionJobId ||
      companionDeletion.companionListingJobId !== job.id ||
      companionDeletion.signedEvent.id !== companionDeletion.id ||
      companionDeletion.signedEvent.pubkey !== job.merchantPubkey ||
      companionDeletion.state !== "pending" ||
      companionDeletion.deliveryAttemptCount !== 0 ||
      companionDeletion.relayDelivery.some(
        (delivery) =>
          delivery.status !== "pending" || delivery.attemptCount !== 0
      ) ||
      !getRejectedMixedDeletionRecoveryTargets(
        companionDeletion,
        job.merchantPubkey
      )
    ) {
      return null
    }
  } else if (companionDeletion) {
    return null
  }
  return getExactCurrentListingFamilyDTags(job, family)
}

function getExactCurrentListingFamilyDTags(
  job: ProductListingDeliveryJob,
  family: ProductFamilyRecoveryRecord & {
    variations: readonly ProductFamilyRecoveryRecord[]
  }
): string[] | null {
  const records = [family, ...family.variations]
  if (records.some((record) => record.product.pubkey !== job.merchantPubkey)) {
    return null
  }
  const byDTag = new Map(records.map((record) => [record.dTag, record]))
  const dTags: string[] = []
  for (const event of job.signedEvents) {
    if (
      event.kind !== EVENT_KINDS.PRODUCT ||
      event.pubkey !== job.merchantPubkey
    ) {
      return null
    }
    const dTagsInEvent = event.tags.filter(([name]) => name === "d")
    const dTag = dTagsInEvent.length === 1 ? dTagsInEvent[0]?.[1] : undefined
    if (
      !dTag ||
      dTags.includes(dTag) ||
      byDTag.get(dTag)?.eventId !== event.id
    ) {
      return null
    }
    dTags.push(dTag)
  }
  return dTags
}

export type ProductWriteAction = "publish" | "delete"

export interface ProductWriteDeliveryResult extends PublishWithPlannerResult {
  /** An exact companion tombstone that remains actionable after a common listing ACK. */
  outstandingDeletion?: {
    jobId: string
    delivery: PublishWithPlannerResult
  }
}

export function reconcilePendingProductDeletionRetry<
  TState extends { action: ProductWriteAction },
>(current: TState | null, pendingDeletionRetry: TState): TState {
  return current?.action === "publish" ? current : pendingDeletionRetry
}
