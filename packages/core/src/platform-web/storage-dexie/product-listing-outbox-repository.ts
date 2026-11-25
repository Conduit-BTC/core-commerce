import type { ProductListingOutboxRepository } from "../../engine/ports/product-listing-outbox-repository"
import type { ProductDeletionDeliveryJob } from "../../protocol/catalog"
import {
  cloneJob,
  isCurrentProductWriteRevision,
  isOpenRelayPair,
  isProductListingEventReplayEligible,
  isRetryableStatus,
  relayTargetsMatch,
  shippingPrerequisitesMatch,
  signedEventsMatch,
  startedDeliveryAttempt,
} from "../../protocol/catalog/product-listing-delivery-job"
import type { SignedPublicNostrEvent } from "../../protocol/kernel"
import { db } from "./database"
import { readCurrentProductWriteRevision } from "./local-product-coordinate-lock"

/** The device's current revision of this listing's coordinate. */
export function readCurrentListingRevision(event: SignedPublicNostrEvent) {
  const dTag = event.tags.find(([name]) => name === "d")?.[1]
  return readCurrentProductWriteRevision(
    `${event.kind}:${event.pubkey}:${dTag}`
  )
}

const dexieProductListingOutboxRepository: ProductListingOutboxRepository = {
  async claimReplayAttempt(id, eventId, relayUrl, timestamp) {
    return db.transaction(
      "rw",
      [
        db.productListingOutbox,
        db.products,
        db.localProductWriteFrontiers,
        db.productTombstones,
      ],
      async () => {
        const job = await db.productListingOutbox.get(id)
        const event = job?.signedEvents.find(
          (candidate) => candidate.id === eventId
        )
        if (
          !job ||
          !event ||
          !isProductListingEventReplayEligible(job, eventId)
        )
          return null
        // The engine checks this for every repository; here it is atomic
        // with the claim.
        if (
          !isCurrentProductWriteRevision(
            await readCurrentListingRevision(event),
            event
          )
        )
          return null
        const pair = job.relayDelivery.find(
          (delivery) =>
            delivery.eventId === eventId && delivery.relayUrl === relayUrl
        )
        if (!pair || !isRetryableStatus(pair.status)) return null
        const next = startedDeliveryAttempt(job, eventId, relayUrl, timestamp)
        await db.productListingOutbox.put(next)
        return cloneJob(next)
      }
    )
  },
  async add(job) {
    await db.productListingOutbox.add(cloneJob(job))
  },

  async get(id) {
    const job = await db.productListingOutbox.get(id)
    return job ? cloneJob(job) : undefined
  },

  async listUndelivered() {
    // A delivered job stays listed while another relay pair still settles.
    const jobs = await db.productListingOutbox
      .filter(
        (job) =>
          job.state === "pending" ||
          job.state === "partial" ||
          (job.state === "delivered" &&
            job.relayDelivery.some((pair) => isOpenRelayPair(job, pair)))
      )
      .toArray()
    return jobs.map(cloneJob)
  },

  async listFailed(merchantPubkey) {
    const jobs = await db.productListingOutbox
      .where("merchantPubkey")
      .equals(merchantPubkey)
      .filter((job) => job.state === "failed")
      .toArray()
    return jobs.map(cloneJob)
  },

  async update(id, updater) {
    return db.transaction("rw", db.productListingOutbox, async () => {
      const current = await db.productListingOutbox.get(id)
      if (!current) {
        throw new Error("Product listing delivery job not found")
      }

      const next = updater(cloneJob(current))
      if (next.id !== id) {
        throw new Error("Product listing delivery job id is immutable")
      }
      if (
        next.merchantPubkey !== current.merchantPubkey ||
        !signedEventsMatch(next.signedEvents, current.signedEvents) ||
        !relayTargetsMatch(next.relayTargets, current.relayTargets) ||
        next.companionDeletionJobId !== current.companionDeletionJobId ||
        next.replacesRejectedListingJobId !==
          current.replacesRejectedListingJobId ||
        !shippingPrerequisitesMatch(
          next.prerequisiteShippingEventIds,
          current.prerequisiteShippingEventIds
        )
      ) {
        throw new Error("Product listing delivery intent is immutable")
      }
      await db.productListingOutbox.put(cloneJob(next))
      return cloneJob(next)
    })
  },
}

export { dexieProductListingOutboxRepository }

export function loadProductListingOutboxRowsByDeletionAuthor(
  signedDeletion: Pick<SignedPublicNostrEvent, "pubkey">
) {
  return db.productListingOutbox
    .where("merchantPubkey")
    .equals(signedDeletion.pubkey)
    .toArray()
}

export function getCompanionProductListingOutboxRow(
  deletionJob: Pick<ProductDeletionDeliveryJob, "companionListingJobId">
) {
  return db.productListingOutbox.get(deletionJob.companionListingJobId!)
}

export function getProductListingOutboxRowForListingJob(input: {
  listingJobId: string
}) {
  return db.productListingOutbox.get(input.listingJobId)
}

export function getProductListingOutboxRow(id: string) {
  return db.productListingOutbox.get(id)
}

export function loadMerchantProductListingOutboxRows(merchantPubkey: string) {
  return db.productListingOutbox
    .where("merchantPubkey")
    .equals(merchantPubkey)
    .toArray()
}
