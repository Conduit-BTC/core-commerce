// Product listing delivery plan: the staging input for an exact signed listing family and the structural relay publish outcome.

import type { SignedPublicNostrEvent } from "../kernel"
import type {
  ProductListingRelayDeliveryStatus,
  ProductListingRelayTarget,
} from "./model"

export interface PersistProductListingDeliveryInput {
  merchantPubkey: string
  signedEvents: readonly SignedPublicNostrEvent[]
  relayTargets: readonly ProductListingRelayTarget[]
  companionDeletionJobId?: string
  prerequisiteShippingEventIds?: readonly string[]
  readyForDelivery?: boolean
  /** An explicit rejected predecessor; recovery must atomically link and arm. */
  replacesRejectedListingJobId?: string
}

export type ProductListingPublisherResult = {
  status: Exclude<ProductListingRelayDeliveryStatus, "pending">
}
