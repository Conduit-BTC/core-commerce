// Signed product listing families in the delivery outbox: the family check, the job id and the common-acknowledgement and terminal-rejection tests.

import {
  EVENT_KINDS,
  isValidSignedPublicNostrEvent,
  type SignedPublicNostrEvent,
} from "../kernel"
import type { ProductListingDeliveryJob } from "./model"

export function assertSignedProductFamily(input: {
  merchantPubkey: string
  signedEvents: readonly SignedPublicNostrEvent[]
}): void {
  if (input.signedEvents.length === 0) {
    throw new Error("Product listing delivery requires a signed product family")
  }

  const eventIds = new Set<string>()
  for (const event of input.signedEvents) {
    if (
      event.kind !== EVENT_KINDS.PRODUCT ||
      event.pubkey.toLowerCase() !== input.merchantPubkey ||
      !isValidSignedPublicNostrEvent(event)
    ) {
      throw new Error(
        "Product listing outbox requires valid signed kind-30402 events from one merchant"
      )
    }
    if (eventIds.has(event.id)) {
      throw new Error("Product listing delivery event ids must be unique")
    }
    eventIds.add(event.id)
  }
}

export function getProductListingDeliveryJobId(
  signedEvents: readonly SignedPublicNostrEvent[]
): string {
  if (signedEvents.length === 0) {
    throw new Error("Product listing delivery requires a signed product family")
  }
  return `product-listing:${signedEvents.map((event) => event.id).join(":")}`
}

export function hasCommonAcknowledgedRelay(
  job: ProductListingDeliveryJob
): boolean {
  return (
    job.signedEvents.length > 0 &&
    job.relayTargets.some((target) =>
      job.signedEvents.every((event) =>
        job.relayDelivery.some(
          (delivery) =>
            delivery.eventId === event.id &&
            delivery.relayUrl === target.relayUrl &&
            delivery.status === "acked"
        )
      )
    )
  )
}

/**
 * A failed signed family needs a new intentional delivery only when its exact
 * relay matrix has no retryable pair and no relay acknowledged the whole
 * family. Per-event ACKs on different relays do not release a companion
 * deletion or make the family usable as a whole.
 */
export function isTerminalRecoverableProductListingJob(
  job: ProductListingDeliveryJob
): boolean {
  if (
    job.state !== "failed" ||
    job.readyForDelivery === false ||
    job.deliveryAttemptCount < 1 ||
    job.signedEvents.length === 0 ||
    job.relayTargets.length === 0 ||
    job.relayDelivery.length !==
      job.signedEvents.length * job.relayTargets.length
  ) {
    return false
  }

  try {
    assertSignedProductFamily(job)
  } catch {
    return false
  }

  const expectedPairs = new Set(
    job.signedEvents.flatMap((event) =>
      job.relayTargets.map((target) => `${event.id}:${target.relayUrl}`)
    )
  )
  if (expectedPairs.size !== job.relayDelivery.length) return false
  if (hasCommonAcknowledgedRelay(job)) return false

  return job.relayDelivery.every((delivery) => {
    const pair = `${delivery.eventId}:${delivery.relayUrl}`
    if (
      !expectedPairs.has(pair) ||
      (delivery.status !== "acked" && delivery.status !== "rejected") ||
      delivery.attemptCount < 1
    ) {
      return false
    }
    expectedPairs.delete(pair)
    return true
  })
}
