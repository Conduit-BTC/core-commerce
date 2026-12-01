import {
  isValidSignedPublicNostrEvent,
  type SignedPublicNostrEvent,
} from "./signed-event"
import { HEX_64 } from "./hex"

// The verified-event table: the one piece of module-level state protocol/ is
// allowed to hold (see docs/architecture/blueprint.md). An event counts as
// verified only when it is in this table, and it gets there only after its
// signature has been checked.
//
// This file is the trusted side of that rule. `mintVerifiedPublicEvent` and
// `rememberVerifiedPublicEvent` record an event as verified without checking
// anything, so they must only ever be called with a verdict that came from
// the signature check. The only modules allowed to import this file are
// ./verified-event.ts (which re-exports the safe names) and
// platform-web/relay/public-event-verification.ts (the admission owner, which
// runs the check in a Worker). tests/verified-event-table-owners.test.ts
// enforces that, and the package blocks this file as a subpath.

// Process-local cryptographic evidence, never persisted or inferred from a
// display cache. Bound both entries and retained signed text, evicting oldest
// proofs instead of clearing the entire cache during a large catalog read.
const MAX_PROOFS = 20_000
const MAX_PROOF_CHARS = 8 * 1024 * 1024
const proofs = new Map<
  string,
  { event: SignedPublicNostrEvent; chars: number }
>()
let proofChars = 0
// Retain provenance for admitted objects while they remain in use, even if the
// cross-object lookup cache evicts their bytes during a large progressive read.
let objectProofs = new WeakMap<object, SignedPublicNostrEvent>()

export function signedPublicEventProofKey(
  event: SignedPublicNostrEvent
): string {
  if (typeof event?.sig !== "string" || typeof event?.id !== "string") return ""
  return `${event.id.toLowerCase()}:${event.sig.toLowerCase()}`
}

/** The same signed event field for field; a missing event is never the same. */
export function sameSignedPublicEvent(
  left: SignedPublicNostrEvent | undefined,
  right: SignedPublicNostrEvent | undefined
): boolean {
  return (
    !!left &&
    typeof right?.id === "string" &&
    typeof right.sig === "string" &&
    left.id === right.id &&
    left.sig === right.sig &&
    left.pubkey === right.pubkey &&
    left.created_at === right.created_at &&
    left.kind === right.kind &&
    left.content === right.content &&
    Array.isArray(right.tags) &&
    left.tags.length === right.tags.length &&
    left.tags.every((tag, index) => {
      const other = right.tags[index]
      return (
        Array.isArray(other) &&
        tag.length === other.length &&
        tag.every((value, valueIndex) => value === other[valueIndex])
      )
    })
  )
}

export function snapshotSignedPublicEvent(
  event: SignedPublicNostrEvent
): SignedPublicNostrEvent {
  const tags = event.tags.map((tag) => [...tag])
  for (const tag of tags) Object.freeze(tag)
  Object.freeze(tags)
  return Object.freeze({
    id: event.id,
    pubkey: event.pubkey,
    created_at: event.created_at,
    kind: event.kind,
    content: event.content,
    sig: event.sig,
    tags,
  })
}

export function signedPublicEventChars(event: SignedPublicNostrEvent): number {
  return (
    320 +
    event.content.length +
    event.tags.reduce(
      (total, tag) =>
        total + tag.reduce((sum, value) => sum + value.length + 4, 2),
      0
    )
  )
}

export function hasVerifiedPublicEvent(event: SignedPublicNostrEvent): boolean {
  const retained = objectProofs.get(event)
  if (retained && sameSignedPublicEvent(retained, event)) return true
  const proof = proofs.get(signedPublicEventProofKey(event))
  return !!proof && sameSignedPublicEvent(proof.event, event)
}

/** Internal admission boundary: call only after successful cryptographic verification. */
export function rememberVerifiedPublicEvent(
  event: SignedPublicNostrEvent
): void {
  const key = signedPublicEventProofKey(event)
  const chars = signedPublicEventChars(event)
  if (chars > MAX_PROOF_CHARS) return
  const previous = proofs.get(key)
  if (previous && sameSignedPublicEvent(previous.event, event)) {
    objectProofs.set(event, previous.event)
    proofs.delete(key)
    proofs.set(key, previous)
    return
  }
  if (previous) {
    proofs.delete(key)
    proofChars -= previous.chars
  }
  while (proofs.size >= MAX_PROOFS || proofChars + chars > MAX_PROOF_CHARS) {
    const oldest = proofs.keys().next().value
    if (oldest === undefined) break
    proofChars -= proofs.get(oldest)!.chars
    proofs.delete(oldest)
  }
  const snapshot = event
  objectProofs.set(event, snapshot)
  objectProofs.set(snapshot, snapshot)
  proofs.set(key, { event: snapshot, chars })
  proofChars += chars
}

function clearVerifiedPublicEvents(): void {
  proofs.clear()
  proofChars = 0
  objectProofs = new WeakMap()
}

declare const verifiedNostrEventBrand: unique symbol
export type VerifiedNostrEvent = Readonly<
  Omit<SignedPublicNostrEvent, "tags">
> & {
  readonly tags: readonly (readonly string[])[]
  readonly [verifiedNostrEventBrand]: true
}
let admitted = new WeakSet<object>()
export function isVerifiedNostrEvent(
  event: unknown
): event is VerifiedNostrEvent {
  return typeof event === "object" && event !== null && admitted.has(event)
}
/** Trusted: call only with an event whose signature check has just passed. */
export function mintVerifiedPublicEvent(
  event: SignedPublicNostrEvent
): VerifiedNostrEvent {
  admitted.add(event)
  rememberVerifiedPublicEvent(event)
  return event as unknown as VerifiedNostrEvent
}

const HEX_128 = /^[0-9a-f]{128}$/

export function isCanonicalSignedPublicNostrEvent(
  event: SignedPublicNostrEvent
): event is SignedPublicNostrEvent {
  return (
    HEX_64.test(event.id) &&
    HEX_64.test(event.pubkey) &&
    HEX_128.test(event.sig) &&
    Number.isSafeInteger(event.created_at) &&
    event.created_at >= 0 &&
    Number.isSafeInteger(event.kind) &&
    event.kind >= 0 &&
    event.kind <= 65_535 &&
    typeof event.content === "string" &&
    Array.isArray(event.tags) &&
    event.tags.every(
      (tag) =>
        Array.isArray(tag) &&
        tag.length > 0 &&
        tag.every((value) => typeof value === "string")
    )
  )
}

type SchnorrItem = SignedPublicNostrEvent

/**
 * The synchronous check: verify each event's id and signature on the calling
 * thread, remembering the ones that pass. An event already in the table is
 * not checked again.
 */
export function verifySchnorrSync(items: SchnorrItem[]): boolean[] {
  return items.map((item) => {
    if (hasVerifiedPublicEvent(item)) return true
    const valid = isValidSignedPublicNostrEvent(item)
    if (valid) rememberVerifiedPublicEvent(item)
    return valid
  })
}

/** Forget every proof and every admitted event. For tests. */
export function resetVerifiedPublicEventTable(): void {
  clearVerifiedPublicEvents()
  admitted = new WeakSet()
}
