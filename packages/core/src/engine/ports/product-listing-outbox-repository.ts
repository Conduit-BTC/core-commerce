import type { ProductListingDeliveryJob } from "../../protocol/catalog"

/**
 * The small persistence boundary keeps delivery deterministic and testable.
 * Production uses Dexie; tests and non-browser runtimes may inject another
 * repository with equivalent atomic-update behavior.
 */
export interface ProductListingOutboxRepository {
  add(job: ProductListingDeliveryJob): Promise<void>
  get(id: string): Promise<ProductListingDeliveryJob | undefined>
  /** Pending and partial jobs, and delivered jobs with a relay pair still to settle. */
  listUndelivered(): Promise<ProductListingDeliveryJob[]>
  /** Optional for injected repositories that do not support terminal recovery. */
  listFailed?(merchantPubkey: string): Promise<ProductListingDeliveryJob[]>
  /** Atomically compare selected local evidence and claim one exact replay pair. */
  claimReplayAttempt?(
    id: string,
    eventId: string,
    relayUrl: string,
    timestamp: number
  ): Promise<ProductListingDeliveryJob | null>
  update(
    id: string,
    updater: (current: ProductListingDeliveryJob) => ProductListingDeliveryJob
  ): Promise<ProductListingDeliveryJob>
}
