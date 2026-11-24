import type { ProductDeletionDeliveryJob } from "../../protocol/catalog"

/**
 * The small persistence boundary keeps delivery deterministic and testable.
 * Production uses Dexie; tests and non-browser runtimes can inject another
 * durable repository with the same atomic-update behavior.
 */
export interface ProductDeletionOutboxRepository {
  add(job: ProductDeletionDeliveryJob): Promise<void>
  get(id: string): Promise<ProductDeletionDeliveryJob | undefined>
  listUndelivered(): Promise<ProductDeletionDeliveryJob[]>
  update(
    id: string,
    updater: (current: ProductDeletionDeliveryJob) => ProductDeletionDeliveryJob
  ): Promise<ProductDeletionDeliveryJob>
}
