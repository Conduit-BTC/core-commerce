// Product deletion delivery jobs: the exact clones the outbox relies on.

import type { SignedPublicNostrEvent, VerifiedNostrEvent } from "../kernel"
import type {
  ProductDeletionDeliveryJob,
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

export function cloneRelayDelivery<T extends object>(
  deliveries: readonly T[]
): T[] {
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
