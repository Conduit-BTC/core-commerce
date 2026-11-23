// Product deletion delivery jobs: the exact clones and the signed-event comparison the outbox relies on.

import type { SignedPublicNostrEvent, VerifiedNostrEvent } from "../kernel"
import type {
  ProductDeletionDeliveryJob,
  ProductDeletionRelayDelivery,
  ProductDeletionRelayTarget,
} from "./model"

export function cloneSignedEvent(
  event: SignedPublicNostrEvent | VerifiedNostrEvent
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

export function cloneRelayPlan(
  plan: readonly ProductDeletionRelayTarget[]
): ProductDeletionRelayTarget[] {
  return plan.map((target) => ({
    relayUrl: target.relayUrl,
    roles: [...target.roles],
    // Layer flags record positive provenance at staging time. Preserve them for
    // diagnostics; retry derives current candidates from author_write and lets
    // the shared admission gate prove which authority remains available.
    ...(target.appRelay === true ? { appRelay: true } : {}),
    ...(target.personalRelay === true ? { personalRelay: true } : {}),
  }))
}

function cloneRelayDelivery(
  deliveries: readonly ProductDeletionRelayDelivery[]
): ProductDeletionRelayDelivery[] {
  return deliveries.map((delivery) => ({ ...delivery }))
}

export function cloneJob(
  job: ProductDeletionDeliveryJob
): ProductDeletionDeliveryJob {
  return {
    ...job,
    signedEvent: cloneSignedEvent(job.signedEvent),
    relayPlan: cloneRelayPlan(job.relayPlan),
    relayDelivery: cloneRelayDelivery(job.relayDelivery),
  }
}

export function signedEventMatches(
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
