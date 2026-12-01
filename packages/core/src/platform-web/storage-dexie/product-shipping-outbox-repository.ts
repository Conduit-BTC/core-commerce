import type {
  CommittedProductShippingDelivery,
  ProductShippingOutboxRepository,
} from "../../engine/ports/product-shipping-outbox-repository"
import type { LocalProductWriteFrontier } from "../../protocol/catalog"
import {
  cloneJob,
  listingCoordinate,
  sameRelayPlan,
} from "../../protocol/shipping/local-product-shipping-job"
import { sameSignedPublicEvent } from "../../protocol/kernel"
import {
  db,
  shippingJobPendingSince,
  type LocalProductShippingOutboxRow,
} from "./database"
import { currentProductWriteRevision } from "./local-product-coordinate-lock"

export function createDexieProductShippingOutboxRepository(helpers: {
  verifiedContext: (
    context: CommittedProductShippingDelivery,
    requireCurrent?: boolean
  ) => CommittedProductShippingDelivery
}): ProductShippingOutboxRepository {
  const { verifiedContext } = helpers
  async function readCommitted(
    eventId: string,
    requireCurrent = true
  ): Promise<CommittedProductShippingDelivery | undefined> {
    const shippingJob = await db.localProductShippingOutbox.get(eventId)
    if (!shippingJob) return undefined
    const intents = await db.localProductWriteIntents
      .where("shippingEventIds")
      .equals(eventId)
      .toArray()
    if (intents.length !== 1 || !intents[0]?.listingJobId) {
      throw new Error("Shipping delivery lacks a unique committed intent")
    }
    const listingJob = await db.productListingOutbox.get(
      intents[0].listingJobId
    )
    if (!listingJob) {
      throw new Error("Shipping delivery companion listing is missing")
    }
    // Each frontier row is read once and used for both lists.
    const addressIds = listingJob.signedEvents.map(listingCoordinate)
    const currentFrontiers =
      await db.localProductWriteFrontiers.bulkGet(addressIds)
    const currentRevisions = await Promise.all(
      addressIds.map(async (addressId, index) => ({
        addressId,
        ...(await currentProductWriteRevision(
          addressId,
          currentFrontiers[index]
        )),
      }))
    )
    return verifiedContext(
      {
        shippingJob,
        intent: intents[0],
        listingJob,
        currentFrontiers: currentFrontiers.filter(
          (frontier): frontier is LocalProductWriteFrontier =>
            frontier !== undefined
        ),
        currentRevisions,
      },
      requireCurrent
    )
  }
  return {
    getCommitted(eventId) {
      return db.transaction(
        "r",
        [
          db.localProductShippingOutbox,
          db.localProductWriteIntents,
          db.localProductWriteFrontiers,
          db.productListingOutbox,
          db.products,
          db.productTombstones,
        ],
        () => readCommitted(eventId)
      )
    },
    async listPendingIds() {
      // Index keys only: pending ids, oldest first (ties by id), and whether
      // every row carries the index field.
      const outbox = db.localProductShippingOutbox
      const read = () =>
        db.transaction("r", outbox, () =>
          Promise.all([
            outbox.count(),
            outbox.orderBy("pendingSince").count(),
            outbox.where("pendingSince").aboveOrEqual(0).primaryKeys(),
          ])
        )
      const [rows, indexed, pendingIds] = await read()
      if (indexed === rows) return pendingIds
      // A tab still running version-1 code reopens the upgraded database by
      // itself and writes rows without the field. Fill it in, once.
      await db.transaction("rw", outbox, () =>
        outbox
          .filter((job) => job.pendingSince !== shippingJobPendingSince(job))
          .modify((job) => {
            job.pendingSince = shippingJobPendingSince(job)
          })
      )
      return (await read())[2]
    },
    acknowledge(eventId, relayUrl, expected) {
      return db.transaction(
        "rw",
        [
          db.localProductShippingOutbox,
          db.localProductWriteIntents,
          db.localProductWriteFrontiers,
          db.productListingOutbox,
          db.products,
          db.productTombstones,
        ],
        async () => {
          const context = await readCommitted(eventId, false)
          if (!context) throw new Error("Shipping delivery job is missing")
          const current = context.shippingJob
          if (
            !sameSignedPublicEvent(current.signedEvent, expected.signedEvent) ||
            !sameRelayPlan(current.relayUrls, expected.relayUrls) ||
            !current.relayUrls.includes(relayUrl)
          ) {
            throw new Error("Signed shipping delivery intent changed")
          }
          if (current.acknowledgedRelayUrls.includes(relayUrl)) {
            return cloneJob(current)
          }
          const updated: LocalProductShippingOutboxRow = {
            ...current,
            acknowledgedRelayUrls: [...current.acknowledgedRelayUrls, relayUrl],
          }
          updated.pendingSince = shippingJobPendingSince(updated)
          await db.localProductShippingOutbox.put(updated)
          return cloneJob(updated)
        }
      )
    },
  }
}

export function getLocalProductShippingOutboxRow(eventId: string) {
  return db.localProductShippingOutbox.get(eventId)
}
