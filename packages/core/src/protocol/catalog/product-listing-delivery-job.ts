// Product listing delivery jobs: the exact clones, the immutable-intent comparisons and the replay-attempt step the outbox relies on.

import { sameSignedPublicEvent, type SignedPublicNostrEvent } from "../kernel"
import type {
  ProductListingDeliveryJob,
  ProductListingRelayDeliveryStatus,
  ProductListingRelayTarget,
} from "./model"
import {
  cloneRelayDelivery,
  cloneSignedEvent,
} from "./product-deletion-delivery-job"

export function cloneRelayTargets(
  targets: readonly ProductListingRelayTarget[]
): ProductListingRelayTarget[] {
  return targets.map((target) => ({ ...target }))
}

export function cloneJob(
  job: ProductListingDeliveryJob
): ProductListingDeliveryJob {
  return {
    ...job,
    signedEvents: job.signedEvents.map(cloneSignedEvent),
    relayTargets: cloneRelayTargets(job.relayTargets),
    relayDelivery: cloneRelayDelivery(job.relayDelivery),
    ...(job.localReplaySupersededBy
      ? { localReplaySupersededBy: { ...job.localReplaySupersededBy } }
      : {}),
    ...(job.prerequisiteShippingEventIds
      ? { prerequisiteShippingEventIds: [...job.prerequisiteShippingEventIds] }
      : {}),
  }
}

export function signedEventsMatch(
  left: readonly SignedPublicNostrEvent[],
  right: readonly SignedPublicNostrEvent[]
): boolean {
  return (
    left.length === right.length &&
    left.every((event, index) =>
      right[index] ? sameSignedPublicEvent(event, right[index]) : false
    )
  )
}

export function relayTargetsMatch(
  left: readonly ProductListingRelayTarget[],
  right: readonly ProductListingRelayTarget[]
): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

export function shippingPrerequisitesMatch(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined
): boolean {
  return JSON.stringify(left ?? []) === JSON.stringify(right ?? [])
}

/** Relay outcomes are immutable delivery evidence, not local replay authority. */
export function isProductListingEventReplayEligible(
  job: ProductListingDeliveryJob,
  eventId: string
): boolean {
  return (
    job.state !== "superseded_unpublished" &&
    job.signedEvents.some((event) => event.id === eventId) &&
    !Object.prototype.hasOwnProperty.call(
      job.localReplaySupersededBy ?? {},
      eventId
    )
  )
}

/** The device's selected revision of one product coordinate. */
export interface ProductWriteRevision {
  eventId: string | null
  eventCreatedAt: number | null
  deletionCreatedAt: number
  exactEventDeleted: boolean
}

/** Only the coordinate's current, undeleted revision may be published. */
export function isCurrentProductWriteRevision(
  current: ProductWriteRevision,
  event: Pick<SignedPublicNostrEvent, "id" | "created_at">
): boolean {
  return (
    current.eventId === event.id &&
    current.eventCreatedAt === event.created_at &&
    !current.exactEventDeleted &&
    event.created_at > current.deletionCreatedAt
  )
}

export function isRetryableStatus(
  status: ProductListingRelayDeliveryStatus
): boolean {
  return status === "pending" || status === "timed_out"
}

/** Attempts after which a live listing's missed relay pair is settled. */
export const MAX_DELIVERED_PAIR_ATTEMPTS = 10

/**
 * Whether a relay pair still needs delivering. Once the listing is live
 * ("delivered"), a pair that has missed it this many times is settled: it
 * keeps its status (not delivered to that relay) and is no longer retried.
 */
export function isOpenRelayPair(
  job: Pick<ProductListingDeliveryJob, "state">,
  pair: { status: ProductListingRelayDeliveryStatus; attemptCount: number }
): boolean {
  return (
    isRetryableStatus(pair.status) &&
    (job.state !== "delivered" ||
      pair.attemptCount < MAX_DELIVERED_PAIR_ATTEMPTS)
  )
}

export function startedDeliveryAttempt(
  current: ProductListingDeliveryJob,
  eventId: string,
  relayUrl: string,
  timestamp: number
): ProductListingDeliveryJob {
  return {
    ...current,
    relayDelivery: current.relayDelivery.map((delivery) =>
      delivery.eventId === eventId &&
      delivery.relayUrl === relayUrl &&
      isRetryableStatus(delivery.status)
        ? {
            ...delivery,
            status: "pending",
            attemptCount: delivery.attemptCount + 1,
            lastAttemptAt: timestamp,
          }
        : delivery
    ),
    updatedAt: timestamp,
  }
}
