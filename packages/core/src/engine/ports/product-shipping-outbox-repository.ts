import type {
  LocalProductWriteFrontier,
  LocalProductWriteIntent,
  ProductListingDeliveryJob,
} from "../../protocol/catalog"
import type { LocalProductShippingJob } from "../../protocol/shipping"

export interface CommittedProductShippingDelivery {
  shippingJob: LocalProductShippingJob
  intent: LocalProductWriteIntent
  listingJob: ProductListingDeliveryJob
  currentFrontiers: LocalProductWriteFrontier[]
  currentRevisions: Array<{
    addressId: string
    eventId: string | null
    eventCreatedAt: number | null
    deletionCreatedAt: number
    exactEventDeleted: boolean
  }>
}

/**
 * Implementations must read one committed intent, listing, shipping job, and
 * current product frontiers together. ACK URLs are historical delivery evidence:
 * add them atomically only if the exact committed event and relay plan remain
 * unchanged, even when a newer product intent prevents actionable completion.
 */
export interface ProductShippingOutboxRepository {
  getCommitted(
    eventId: string
  ): Promise<CommittedProductShippingDelivery | undefined>
  listPendingIds(): Promise<string[]>
  acknowledge(
    eventId: string,
    relayUrl: string,
    expected: LocalProductShippingJob
  ): Promise<LocalProductShippingJob>
}
