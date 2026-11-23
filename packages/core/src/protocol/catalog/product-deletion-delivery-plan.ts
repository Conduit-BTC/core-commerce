// Product deletion delivery plan: the relay-plan and staging inputs for an exact signed deletion and the structural relay publish outcome.

import type { SignedPublicNostrEvent } from "../kernel"
import type { ProductDeletionRelayDeliveryStatus } from "./model"

export interface ProductDeletionRelayPlanInput {
  /** Current relay output from the authenticated author's write planner. */
  currentWriteRelayUrls: readonly string[]
  /** Exact current-write subset contributed by the app layer. */
  currentAppRelayUrls?: readonly string[]
  /** Exact current-write subset contributed by the personal NIP-65 layer. */
  currentPersonalRelayUrls?: readonly string[]
  /** Untrusted source provenance retained with product observations. */
  sourceRelayUrls: readonly string[]
  canonicalConduitRelayUrl: string
}

export interface PersistProductDeletionDeliveryInput extends ProductDeletionRelayPlanInput {
  signedEvent: SignedPublicNostrEvent
  companionListingJobId?: string
}

export type ProductDeletionPublisherResult = {
  status: Exclude<ProductDeletionRelayDeliveryStatus, "pending">
}
