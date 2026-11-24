// Local product shipping jobs: the clone, the exact-event and relay-plan comparisons and the listing coordinate the outbox relies on.

import { EVENT_KINDS, type SignedPublicNostrEvent } from "../kernel"
import type { LocalProductShippingJob } from "./model"

export function cloneJob(
  job: LocalProductShippingJob
): LocalProductShippingJob {
  return structuredClone(job)
}

export function sameSignedEvent(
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
    JSON.stringify(left.tags) === JSON.stringify(right.tags)
  )
}

export function sameRelayPlan(
  left: readonly string[],
  right: readonly string[]
): boolean {
  return (
    left.length === right.length &&
    left.every((relayUrl) => right.includes(relayUrl))
  )
}

export function listingCoordinate(event: SignedPublicNostrEvent): string {
  const dTags = event.tags.filter(([name]) => name === "d")
  const dTag = dTags.length === 1 ? dTags[0]?.[1] : undefined
  if (!dTag) throw new Error("Signed product coordinate is invalid")
  return `${EVENT_KINDS.PRODUCT}:${event.pubkey}:${dTag}`
}
