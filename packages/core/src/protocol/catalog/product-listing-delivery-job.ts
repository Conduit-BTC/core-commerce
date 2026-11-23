// Product listing delivery jobs: the exact clones, the immutable-intent comparisons and the replay-attempt step the outbox relies on.

import type { SignedPublicNostrEvent } from "../kernel"
import type {
  ProductListingDeliveryJob,
  ProductListingRelayDelivery,
  ProductListingRelayDeliveryStatus,
  ProductListingRelayTarget,
} from "./model"

export function cloneSignedEvent(
  event: SignedPublicNostrEvent
): SignedPublicNostrEvent {
  return {
    id: event.id,
    pubkey: event.pubkey,
    created_at: event.created_at,
    kind: event.kind,
    tags: event.tags.map((tag) => [...tag]),
    content: event.content,
    sig: event.sig,
  }
}

export function cloneRelayTargets(
  targets: readonly ProductListingRelayTarget[]
): ProductListingRelayTarget[] {
  return targets.map((target) => ({ ...target }))
}

function cloneRelayDelivery(
  deliveries: readonly ProductListingRelayDelivery[]
): ProductListingRelayDelivery[] {
  return deliveries.map((delivery) => ({ ...delivery }))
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

function signedEventMatches(
  left: SignedPublicNostrEvent,
  right: SignedPublicNostrEvent
): boolean {
  return (
    left.id === right.id &&
    left.pubkey === right.pubkey &&
    left.created_at === right.created_at &&
    left.kind === right.kind &&
    left.content === right.content &&
    left.sig === right.sig &&
    left.tags.length === right.tags.length &&
    left.tags.every(
      (tag, index) =>
        tag.length === right.tags[index]?.length &&
        tag.every(
          (value, valueIndex) => value === right.tags[index]?.[valueIndex]
        )
    )
  )
}

export function signedEventsMatch(
  left: readonly SignedPublicNostrEvent[],
  right: readonly SignedPublicNostrEvent[]
): boolean {
  return (
    left.length === right.length &&
    left.every((event, index) =>
      right[index] ? signedEventMatches(event, right[index]) : false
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

export function isRetryableStatus(
  status: ProductListingRelayDeliveryStatus
): boolean {
  return status === "pending" || status === "timed_out"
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
