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
