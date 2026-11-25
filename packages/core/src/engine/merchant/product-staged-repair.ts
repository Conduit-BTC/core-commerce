import { EVENT_KINDS } from "../../protocol/kernel/kinds"
import { retireSupersededStagedProductWriteFromLocalEvidence } from "../../platform-web/storage-dexie/local-product-write"
import { getProductDeletionOutboxRow } from "../../platform-web/storage-dexie/product-deletion-outbox-repository"
import { getProductListingOutboxRowForListingJob } from "../../platform-web/storage-dexie/product-listing-outbox-repository"
import { PendingProductStockDeliveryStore } from "../../platform-web/storage/product-stock-store"
import { withMerchantStockLock } from "./product-stock"

/** Products' explicit local-only repair, ordered with merchant stock writes. */
export async function repairSupersededStagedProductWrite(input: {
  merchantPubkey: string
  listingJobId: string
  shouldContinue?: () => boolean
}): Promise<void> {
  // Saved jobs and the storage step use the trimmed, lowercase hex key.
  const merchantPubkey = input.merchantPubkey.trim().toLowerCase()
  await withMerchantStockLock(merchantPubkey, async () => {
    const job = await getProductListingOutboxRowForListingJob(input)
    if (!job || job.merchantPubkey !== merchantPubkey) {
      throw new Error("Staged product delivery was not found for this merchant")
    }
    const affected = new Set(
      job.signedEvents.flatMap((event) =>
        event.tags
          .filter(([name]) => name === "d")
          .map(
            ([, value]) => `${EVENT_KINDS.PRODUCT}:${merchantPubkey}:${value}`
          )
      )
    )
    const deletion = job.companionDeletionJobId
      ? await getProductDeletionOutboxRow(job.companionDeletionJobId)
      : undefined
    for (const [, addressId] of deletion?.signedEvent.tags.filter(
      ([name]) => name === "a"
    ) ?? []) {
      affected.add(addressId)
    }
    if (
      new PendingProductStockDeliveryStore()
        .getPersistedForMerchant(merchantPubkey)
        .some((pending) => affected.has(pending.adjustment.addressId))
    ) {
      throw new Error("A signed stock update still needs reconciliation")
    }
    await retireSupersededStagedProductWriteFromLocalEvidence({
      ...input,
      merchantPubkey,
    })
  })
}
