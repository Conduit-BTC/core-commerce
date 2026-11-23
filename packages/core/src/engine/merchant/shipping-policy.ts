// Fetch, publish and withdraw the merchant shipping policy event.
import { getAccountSigner } from "../account/session-signer"
import type {
  AccountSigner,
  UnsignedNostrEvent,
} from "../ports/nostr-event-signer"
import type { ConduitAppId } from "../../protocol/kernel"
import { publishWithPlanner } from "../../legacy/relay-publish"
import {
  buildShippingOptionDeletionEventDraft,
  getShippingOptionsByCoordinatesDetailed,
  rememberPublishedShippingEvidence,
  type ShippingOptionReadOptions,
} from "../catalog/shipping"
import type { ShippingOptionEventDraft } from "../../protocol/shipping/model"
import {
  isValidSignedPublicNostrEvent,
  type SignedPublicNostrEvent,
} from "../../protocol/kernel"

import {
  ownerPubkey,
  MERCHANT_SHIPPING_POLICY_D_TAG,
  getMerchantShippingPolicyCoordinate,
  type ShippingPolicy,
} from "../../protocol/shipping/shipping-policy-model"

import { buildShippingPolicyEventDraft } from "../../legacy/shipping-policy-model"

export interface ShippingPolicyRevision {
  eventId: string
  createdAt: number
}
export type MerchantShippingPolicyReadResult =
  | {
      state: "found"
      policy: ShippingPolicy
      revision: ShippingPolicyRevision
      signedEvent: SignedPublicNostrEvent
      coverageComplete: boolean
      source: "relay" | "retained"
    }
  | { state: "not_found"; coverageComplete: true }
  | {
      state: "withdrawn"
      revision: ShippingPolicyRevision
      coverageComplete: boolean
    }
  | {
      state: "unavailable"
      reason: "relay_read" | "invalid_policy" | "conflicting"
      coverageComplete: boolean
      revision?: ShippingPolicyRevision
    }

export async function fetchMerchantShippingPolicy(
  pubkey: string,
  options: ShippingOptionReadOptions = {}
): Promise<MerchantShippingPolicyReadResult> {
  const coordinate = getMerchantShippingPolicyCoordinate(pubkey)
  const result = await getShippingOptionsByCoordinatesDetailed(
    [coordinate],
    options
  )
  const coverageComplete = result.coverage === "complete"
  const events = result.signedEvents.filter((event) =>
    event.tags.some(
      (tag) => tag[0] === "d" && tag[1] === MERCHANT_SHIPPING_POLICY_D_TAG
    )
  )
  const latest = events.sort(
    (a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id)
  )[0]
  const revision = latest
    ? { eventId: latest.id, createdAt: latest.created_at }
    : undefined
  const option = result.options.find((value) => value.id === coordinate)
  if (option?.shippingPolicy && option.signedEvent)
    return {
      state: "found",
      policy: option.shippingPolicy,
      revision: { eventId: option.eventId, createdAt: option.createdAt / 1000 },
      signedEvent: option.signedEvent,
      coverageComplete,
      source: option.readSource ?? "relay",
    }
  const withdrawal = result.deletionEvents
    .filter(
      (event) =>
        event.pubkey === ownerPubkey(pubkey) &&
        event.tags.some(
          (tag) =>
            (tag[0] === "e" && latest && tag[1] === latest.id) ||
            (tag[0] === "a" &&
              tag[1] === coordinate &&
              (!latest || event.created_at >= latest.created_at))
        )
    )
    .sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id))[0]
  if (withdrawal)
    return {
      state: "withdrawn",
      // A withdrawal revision is its signed deletion frontier. It remains
      // usable for a replacement even when relays suppress the prior option.
      revision: { eventId: withdrawal.id, createdAt: withdrawal.created_at },
      coverageComplete,
    }

  if (latest)
    return {
      state: "unavailable",
      reason:
        new Set(
          events
            .filter((event) => event.created_at === latest.created_at)
            .map((event) => event.id)
        ).size > 1
          ? "conflicting"
          : "invalid_policy",
      coverageComplete,
      revision,
    }
  return coverageComplete
    ? { state: "not_found", coverageComplete: true }
    : { state: "unavailable", reason: "relay_read", coverageComplete: false }
}

interface ShippingPolicyMutationDependencies {
  signer?: AccountSigner
  fetchPolicy?: typeof fetchMerchantShippingPolicy
  publishEvent?: typeof publishWithPlanner
  readOptions?: ShippingOptionReadOptions
  shouldContinue?: () => boolean
  now?: () => number
}
function ensureSession(
  dependencies?: ShippingPolicyMutationDependencies
): void {
  if (dependencies?.shouldContinue?.() === false)
    throw new Error("Merchant session changed during shipping update.")
}
async function prepareMutation(
  pubkey: string,
  acceptedRevision: ShippingPolicyRevision | null | undefined,
  dependencies?: ShippingPolicyMutationDependencies
) {
  const owner = ownerPubkey(pubkey)
  ensureSession(dependencies)
  const signer = dependencies?.signer ?? getAccountSigner()
  if (!signer || (await signer.getPublicKey()).toLowerCase() !== owner)
    throw new Error(
      "Connect the matching merchant signer before saving shipping."
    )
  ensureSession(dependencies)
  const current = await (
    dependencies?.fetchPolicy ?? fetchMerchantShippingPolicy
  )(owner, {
    ...dependencies?.readOptions,
    accountPubkey: owner,
    authenticatedPubkey: owner,
    shouldContinue: dependencies?.shouldContinue,
  })
  ensureSession(dependencies)
  if (
    !current.coverageComplete ||
    (current.state === "unavailable" && !current.revision)
  )
    throw new Error(
      "Shipping could not be read completely. Retry before replacing it."
    )
  if (current.state === "found" && current.source === "retained")
    throw new Error(
      "Current shipping revision was not observed on relays. Retry before replacing it."
    )
  const observedRevision =
    current.state === "not_found" ? null : current.revision
  if (
    (acceptedRevision?.eventId ?? null) !== (observedRevision?.eventId ?? null)
  )
    throw new Error("Shipping changed. Reload before saving.")
  const createdAt = Math.max(
    Math.floor((dependencies?.now?.() ?? Date.now()) / 1000),
    (observedRevision?.createdAt ?? 0) + 1
  )
  return { owner, signer, current, createdAt }
}
async function signAndPublishPolicyDraft(
  owner: string,
  signer: AccountSigner,
  createdAt: number,
  draft:
    | ShippingOptionEventDraft
    | ReturnType<typeof buildShippingOptionDeletionEventDraft>,
  dependencies?: ShippingPolicyMutationDependencies
): Promise<SignedPublicNostrEvent> {
  ensureSession(dependencies)
  const event: UnsignedNostrEvent = {
    kind: draft.kind,
    pubkey: owner,
    created_at: createdAt,
    tags: draft.tags,
    content: draft.content,
  }
  const signedEvent = await signer.signEvent(event)
  ensureSession(dependencies)
  if (
    !isValidSignedPublicNostrEvent(signedEvent) ||
    signedEvent.pubkey !== owner
  )
    throw new Error("Signer returned invalid shipping evidence.")
  const result = await (dependencies?.publishEvent ?? publishWithPlanner)(
    signedEvent,
    {
      intent: "commerce_author_event",
      authorPubkey: owner,
      accountPubkey: owner,
      authenticatedPubkey: owner,
      deliveryMode: "standard",
      shouldContinue: dependencies?.shouldContinue,
    }
  )
  if (!result.successfulRelayUrls.length)
    throw new Error("No relay accepted the shipping update.")
  await rememberPublishedShippingEvidence(signedEvent)
  ensureSession(dependencies)
  return signedEvent
}
export async function publishMerchantShippingPolicy(input: {
  pubkey: string
  policy: ShippingPolicy
  acceptedRevision?: ShippingPolicyRevision | null
  clientAppId?: ConduitAppId
  dependencies?: ShippingPolicyMutationDependencies
}): Promise<ShippingPolicyRevision> {
  const draft = buildShippingPolicyEventDraft(input)
  const prepared = await prepareMutation(
    input.pubkey,
    input.acceptedRevision,
    input.dependencies
  )
  const event = await signAndPublishPolicyDraft(
    prepared.owner,
    prepared.signer,
    prepared.createdAt,
    draft,
    input.dependencies
  )
  return { eventId: event.id, createdAt: event.created_at }
}
export async function withdrawMerchantShippingPolicy(input: {
  pubkey: string
  acceptedRevision: ShippingPolicyRevision
  clientAppId?: ConduitAppId
  dependencies?: ShippingPolicyMutationDependencies
}): Promise<void> {
  const prepared = await prepareMutation(
    input.pubkey,
    input.acceptedRevision,
    input.dependencies
  )
  if (
    prepared.current.state === "not_found" ||
    prepared.current.state === "withdrawn"
  )
    throw new Error("Shipping is already withdrawn.")
  const draft = buildShippingOptionDeletionEventDraft({
    merchantPubkey: prepared.owner,
    coordinate: getMerchantShippingPolicyCoordinate(prepared.owner),
    eventId: input.acceptedRevision.eventId,
    clientAppId: input.clientAppId,
  })
  await signAndPublishPolicyDraft(
    prepared.owner,
    prepared.signer,
    prepared.createdAt,
    draft,
    input.dependencies
  )
}
