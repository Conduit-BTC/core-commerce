import { sameSignedPublicEvent } from "../../../protocol/kernel/verified-event"
import { commitLocalProductWrite } from "../../../platform-web/storage-dexie/local-product-write"
import {
  getProductListingDeliveryJobId,
  hasCommonAcknowledgedRelay,
} from "../../../protocol/catalog/product-listing-delivery-family"
import { isProductListingEventReplayEligible } from "../../../protocol/catalog/product-listing-delivery-job"
import { prepareProductListingDeliveryJob } from "../product-listing-delivery"
import { readCurrentProductWriteRevision } from "../../../platform-web/storage-dexie/local-product-coordinate-lock"
import {
  hasUnpublishedAcceptedInventory,
  resumeMerchantOrderAcceptancePublication as resumeCoreOrderAcceptancePublication,
} from "../merchant-order-acceptance"
import type { SignedPublicNostrEvent } from "../../../protocol/kernel/signed-event"
import {
  deliverQueuedProductListings,
  planCurrentProductListingRelayTargets,
} from "../merchant-listing-delivery"
import { getLocalProductWriteFrontierRow } from "../../../platform-web/storage-dexie/local-product-write-frontier-repository"
import { getLocalProductWriteIntentRow } from "../../../platform-web/storage-dexie/local-product-write-intent-repository"
import {
  getMerchantInventoryProductRow,
  getOwnMerchantInventoryAcceptedOrderRow,
} from "../../../platform-web/storage-dexie/merchant-inventory-default-database"
import {
  getProductListingOutboxRow,
  loadMerchantProductListingOutboxRows,
} from "../../../platform-web/storage-dexie/product-listing-outbox-repository"

type Session = {
  merchantPubkey: string
  authenticatedPubkey: string | null
  shouldContinue: () => boolean
}

/** Retained acceptance bytes join the existing product writer and delivery owner. */
async function publishMerchantInventoryProduct(
  input: Session,
  event: SignedPublicNostrEvent,
  dependencies = {
    plan: planCurrentProductListingRelayTargets,
    deliver: deliverQueuedProductListings,
  }
): Promise<boolean | "superseded"> {
  if (
    !input.shouldContinue() ||
    input.authenticatedPubkey !== input.merchantPubkey ||
    event.pubkey !== input.merchantPubkey
  )
    throw new Error("Merchant signer session changed")
  const d = event.tags.filter((tag) => tag[0] === "d")
  if (event.kind !== 30402 || d.length !== 1 || !d[0]?.[1])
    throw new Error("Inventory product projection is invalid")
  const coordinate = `30402:${event.pubkey}:${d[0][1]}`
  const inventory = await getMerchantInventoryProductRow(coordinate)
  if (
    !inventory?.publicationJobs.some(
      (work) =>
        !!work.signedEvent && sameSignedPublicEvent(work.signedEvent, event)
    )
  )
    throw new Error("Exact retained inventory projection is unavailable")
  const id = getProductListingDeliveryJobId([event])
  let queued = await getProductListingOutboxRow(id)
  if (!queued) {
    const current = await readCurrentProductWriteRevision(coordinate)
    if (
      current.eventId !== event.id &&
      (current.eventCreatedAt ?? -1) >= event.created_at
    ) {
      const frontier = await getLocalProductWriteFrontierRow(coordinate)
      const ownIntent =
        frontier && (await getLocalProductWriteIntentRow(frontier.intentId))
      if (
        ownIntent &&
        ownIntent.merchantPubkey === input.merchantPubkey &&
        (inventory.sourceProductEvent.id === current.eventId ||
          inventory.publicationJobs.some(
            (work) => work.signedEvent?.id === current.eventId
          ))
      )
        return "superseded"
      throw new Error("A newer product revision needs inventory reconciliation")
    }
    const relayTargets = await dependencies.plan(
      input.merchantPubkey,
      input.authenticatedPubkey,
      input.shouldContinue
    )
    queued = prepareProductListingDeliveryJob({
      merchantPubkey: input.merchantPubkey,
      signedEvents: [event],
      relayTargets,
      readyForDelivery: false,
    })
    const priorJobs = await loadMerchantProductListingOutboxRows(
      input.merchantPubkey
    )
    const retainedIds = new Set(
      inventory.publicationJobs.flatMap((work) =>
        work.signedEvent ? [work.signedEvent.id] : []
      )
    )
    const reconcileListingJobIds = priorJobs
      .filter(
        (job) =>
          job.signedEvents.length === 1 &&
          retainedIds.has(job.signedEvents[0]!.id) &&
          job.signedEvents[0]!.created_at < event.created_at &&
          !job.companionDeletionJobId &&
          !job.prerequisiteShippingEventIds?.length
      )
      .map((job) => job.id)
    await commitLocalProductWrite({
      reconcileListingJobIds,
      intentId: `inventory-product:${event.id}`,
      merchantPubkey: input.merchantPubkey,
      expectedRevisions: [{ addressId: coordinate, eventId: current.eventId }],
      listingJob: queued,
      shouldContinue: input.shouldContinue,
    })
  }
  if (!isProductListingEventReplayEligible(queued, event.id))
    return "superseded"
  await dependencies.deliver(id, {
    authenticatedPubkey: input.authenticatedPubkey,
    isAuthenticatedPubkeyCurrent: () => input.shouldContinue(),
    shouldContinue: input.shouldContinue,
    expectedSignedEvents: [event],
  })
  const delivered = await getProductListingOutboxRow(id)
  if (!delivered)
    throw new Error("Queued inventory product projection is unavailable")
  if (!isProductListingEventReplayEligible(delivered, event.id))
    return "superseded"
  return hasCommonAcknowledgedRelay(delivered)
}

export function resumeMerchantOrderAcceptancePublication(input: Session) {
  return resumeCoreOrderAcceptancePublication({
    ...input,
    publishProduct: (event) => publishMerchantInventoryProduct(input, event),
  })
}

/**
 * Sign and publish the listing revisions this device's stock moves left, as
 * acceptance does. Core keeps a failed listing publish for retry without
 * throwing, so the order's revisions are read back after it returns.
 * `pending` when one is still unpublished ("Retry acceptance publication");
 * `error` says why, when signing or publishing failed.
 */
export async function publishMerchantAcceptedInventory(
  input: Session & {
    orderId: string
    resume?: typeof resumeMerchantOrderAcceptancePublication
  }
): Promise<{ pending: boolean; error?: string }> {
  let error: string | undefined
  try {
    const result = await (
      input.resume ?? resumeMerchantOrderAcceptancePublication
    )({
      merchantPubkey: input.merchantPubkey,
      authenticatedPubkey: input.authenticatedPubkey,
      shouldContinue: input.shouldContinue,
    })
    error = result.error
    const accepted = await getOwnMerchantInventoryAcceptedOrderRow(
      input.merchantPubkey,
      input.orderId
    )
    const pending =
      !!accepted && (await hasUnpublishedAcceptedInventory(accepted))
    return pending && error ? { pending, error } : { pending }
  } catch (caught) {
    // A throw, or an unreadable result, keeps the retry.
    error ??= caught instanceof Error ? caught.message : undefined
    return error ? { pending: true, error } : { pending: true }
  }
}
