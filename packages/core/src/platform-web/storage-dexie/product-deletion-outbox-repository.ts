import type { ProductDeletionOutboxRepository } from "../../engine/ports/product-deletion-outbox-repository"
import { cloneJob } from "../../protocol/catalog/product-deletion-delivery-job"
import { sameSignedPublicEvent } from "../../protocol/kernel"
import { db } from "./database"

const dexieProductDeletionOutboxRepository: ProductDeletionOutboxRepository = {
  async add(job) {
    await db.productDeletionOutbox.add(cloneJob(job))
  },

  async get(id) {
    const job = await db.productDeletionOutbox.get(id)
    return job ? cloneJob(job) : undefined
  },

  async listUndelivered() {
    const jobs = await db.productDeletionOutbox
      .filter(
        (job) =>
          job.state !== "delivered" && job.state !== "superseded_unpublished"
      )
      .toArray()
    return jobs.map(cloneJob)
  },

  async update(id, updater) {
    return db.transaction("rw", db.productDeletionOutbox, async () => {
      const current = await db.productDeletionOutbox.get(id)
      if (!current) {
        throw new Error("Product deletion delivery job not found")
      }

      const next = updater(cloneJob(current))
      if (next.id !== id) {
        throw new Error("Product deletion delivery job id is immutable")
      }
      if (
        !sameSignedPublicEvent(next.signedEvent, current.signedEvent) ||
        next.companionListingJobId !== current.companionListingJobId
      ) {
        throw new Error("Product deletion delivery intent is immutable")
      }
      await db.productDeletionOutbox.put(cloneJob(next))
      return cloneJob(next)
    })
  },
}

export { dexieProductDeletionOutboxRepository }

export function getProductDeletionOutboxRow(eventId: string) {
  return db.productDeletionOutbox.get(eventId)
}
