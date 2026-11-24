import type { ProductListingDeliveryJob } from "../../protocol/catalog"
import { db } from "./database"

export function loadLocalProductWriteIntentRowsByListingJob(
  job: Pick<ProductListingDeliveryJob, "id">
) {
  return db.localProductWriteIntents
    .where("listingJobId")
    .equals(job.id)
    .toArray()
}

export function getLocalProductWriteIntentRow(intentId: string) {
  return db.localProductWriteIntents.get(intentId)
}
