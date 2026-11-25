import type {
  ProductDeletionDeliveryJob,
  ProductDeletionDeliveryState,
  ProductDeletionRelayDelivery,
  ProductDeletionRelayDeliveryStatus,
  ProductDeletionRelayRole,
  ProductDeletionRelayTarget,
  ProductListingDeliveryJob,
} from "../../db"
import { normalizePublicWebSocketUrl } from "../../protocol/network"
import {
  isProductDeletedByNip09,
  validateProductDeletionEvent,
} from "../../protocol/catalog/product-deletion"
import { EVENT_KINDS, sameSignedPublicEvent } from "../../protocol/kernel"
import {
  getProductListingDeliveryJobId,
  hasCommonAcknowledgedRelay,
} from "../../protocol/catalog/product-listing-delivery-family"
import type { SignedPublicNostrEvent } from "../../protocol/kernel"
import { admitPublicEvent } from "../../platform-web/relay/public-event-verification"
import type { VerifiedNostrEvent } from "../../protocol/kernel"
import { getConfiguredIsolatedE2eRelayUrl } from "../runtime/relay-settings"
import {
  normalizeUntrustedRelayHintsForContext,
  tryNormalizeRelayUrl,
} from "../../protocol/network"
import { config } from "../../config"
import {
  configuredRelayTargets,
  filterEligibleAccountRelayTargets,
} from "../account/account-network-local-state"
import type { AccountNetworkLocalStateRepository } from "../ports/account-network-local-state-repository"
import {
  mergeRelayTargets,
  relayTargetsFromUrls,
  type RelayTarget,
} from "../../protocol/network/relay-authority"
import {
  cloneJob,
  cloneRelayPlan,
  cloneSignedEvent,
} from "../../protocol/catalog/product-deletion-delivery-job"
import type { ProductDeletionOutboxRepository } from "../ports/product-deletion-outbox-repository"
import { dexieProductDeletionOutboxRepository } from "../../platform-web/storage-dexie/product-deletion-outbox-repository"
import {
  backoffRetryDelayMs,
  getCurrentAuthenticatedPubkey,
  getNow,
  getRetryDelayMs,
} from "./product-listing-delivery"
import {
  getCompanionProductListingOutboxRow,
  loadProductListingOutboxRowsByDeletionAuthor,
} from "../../platform-web/storage-dexie/product-listing-outbox-repository"
import type {
  PersistProductDeletionDeliveryInput,
  ProductDeletionPublisherResult,
  ProductDeletionRelayPlanInput,
} from "../../protocol/catalog/product-deletion-delivery-plan"

const DEFAULT_DELIVERY_LEASE_MS = 30_000
const ROLE_ORDER: readonly ProductDeletionRelayRole[] = [
  "author_write",
  "source",
  "conduit",
]

/** Historical ACKs remain source hints even when a superseded cache row is pruned.
 * They never restore listing authority or confer owner-selected relay access.
 */
async function collectProductDeletionAcknowledgedSourceRelayUrls(
  signedDeletion: SignedPublicNostrEvent,
  listingJobs: readonly ProductListingDeliveryJob[]
): Promise<string[]> {
  // Verification waits outside any persistence transaction. Preserve the ACK
  // observations while admitting their exact signed historical bytes.
  const jobs = structuredClone(listingJobs)
  const deletion = await assertSignedDeletionEvent(signedDeletion)
  const validated = validateProductDeletionEvent(deletion)
  if (!validated) throw new Error("Product deletion evidence is invalid")
  const relayUrls = new Set<string>()
  for (const job of jobs) {
    if (job.merchantPubkey !== deletion.pubkey) continue
    for (const event of job.signedEvents) {
      if (
        event.kind !== EVENT_KINDS.PRODUCT ||
        event.pubkey !== deletion.pubkey
      )
        continue
      const admission = await admitPublicEvent(event)
      if (
        admission.status === "unavailable" ||
        admission.status === "cancelled"
      )
        throw new Error("Historical product ACK verification unavailable")
      if (admission.status !== "verified") continue
      const dTag = event.tags.find(([name]) => name === "d")?.[1]
      if (
        !dTag ||
        !isProductDeletedByNip09(
          {
            authorPubkey: event.pubkey,
            eventId: event.id,
            addressId: `${event.kind}:${event.pubkey}:${dTag}`,
            createdAt: event.created_at,
          },
          validated.evidence
        )
      )
        continue
      for (const delivery of job.relayDelivery) {
        if (delivery.eventId === event.id && delivery.status === "acked") {
          relayUrls.add(delivery.relayUrl)
        }
      }
    }
  }
  return [...relayUrls]
}

export async function readProductDeletionAcknowledgedSourceRelayUrls(
  signedDeletion: SignedPublicNostrEvent
): Promise<string[]> {
  const jobs =
    await loadProductListingOutboxRowsByDeletionAuthor(signedDeletion)
  return collectProductDeletionAcknowledgedSourceRelayUrls(signedDeletion, jobs)
}

/**
 * A delivery adapter must classify relay outcomes structurally. Provider error
 * text is intentionally excluded from durable state and diagnostics.
 */
export type ProductDeletionRelayPublisher = (input: {
  relayUrl: string
  roles: ProductDeletionRelayRole[]
  signedEvent: SignedPublicNostrEvent
  /** The revalidated event author whose local whole-relay cutoff applies. */
  accountPubkey: string
  /** Active account allowed to exercise matching owner-selected ws:// authority. */
  authenticatedPubkey: string | null
  /** Optional live check for long-running background delivery. */
  isAuthenticatedPubkeyCurrent?: (pubkey: string) => boolean
  /** Exact target subset authorized by persisted `author_write` provenance. */
  ownerSelectedRelayUrls: string[]
  appRelayUrls: string[]
  personalRelayUrls: string[]
  independentRelayUrls: string[]
  relayTarget: RelayTarget | null
  accountNetworkLocalStateRepository?: Pick<
    AccountNetworkLocalStateRepository,
    "get"
  >
  ownerRelayListEvidenceRepository?: Pick<
    import("../runtime/owner-relay-list-evidence").OwnerRelayListEvidenceRepository,
    "get"
  >
}) => Promise<ProductDeletionPublisherResult>

export interface ProductDeletionDeliveryOptions {
  repository?: ProductDeletionOutboxRepository
  /** Active account, if any. This never changes the persisted job author. */
  authenticatedPubkey?: string | null
  /** Recheck long-running worker auth before each relay admission. */
  isAuthenticatedPubkeyCurrent?: (pubkey: string) => boolean
  accountNetworkLocalStateRepository?: Pick<
    AccountNetworkLocalStateRepository,
    "get"
  >
  ownerRelayListEvidenceRepository?: Pick<
    import("../runtime/owner-relay-list-evidence").OwnerRelayListEvidenceRepository,
    "get"
  >
  now?: () => number
  retryDelayMs?: number
  deliveryLeaseOwner?: string
  deliveryLeaseMs?: number
  /** Explicit user retry may recover a lease orphaned by a crashed tab. */
  forceDeliveryLeaseRecovery?: boolean
  /** Scheduled workers pace explicit relay rejections; user Retry ignores this. */
  respectRejectionBackoff?: boolean
  /** The same durable listing read used by explicit retries and workers. */
  getCompanionListingJob?: (
    jobId: string
  ) => Promise<ProductListingDeliveryJob | undefined>
}

function persistedTargetRelaySources(
  target: ProductDeletionRelayTarget | undefined,
  accountPubkey: string
): {
  ownerSelectedRelayUrls: string[]
  appRelayUrls: string[]
  personalRelayUrls: string[]
  independentRelayUrls: string[]
  relayTarget: RelayTarget | null
} {
  if (!target) {
    return {
      ownerSelectedRelayUrls: [],
      appRelayUrls: [],
      personalRelayUrls: [],
      independentRelayUrls: [],
      relayTarget: null,
    }
  }

  const relayUrl = target.relayUrl
  const authorWrite = target.roles.includes("author_write")
  // Persisted layer flags describe how this target was sourced when staged.
  // They cannot veto an independent App bucket or current signed owner grant
  // during retry; author_write only bounds which URL may be reconsidered.
  const appRelay = target.appRelay === true || target.roles.includes("conduit")
  const personalRelay = target.personalRelay === true
  const relayTarget =
    mergeRelayTargets(
      ...(target.appRelay === true || authorWrite
        ? [
            configuredRelayTargets(
              {
                kind: "app",
                operation: "write",
                bucket: "commerce_write",
              },
              [relayUrl]
            ),
            configuredRelayTargets(
              {
                kind: "app",
                operation: "write",
                bucket: "general_write",
              },
              [relayUrl]
            ),
          ]
        : []),
      ...(target.roles.includes("conduit")
        ? [
            configuredRelayTargets(
              {
                kind: "app",
                operation: "write",
                bucket: "general_write",
              },
              [relayUrl]
            ),
          ]
        : []),
      ...(authorWrite
        ? [
            relayTargetsFromUrls([relayUrl], {
              kind: "owner_nip65",
              operation: "write",
              ownerPubkey: accountPubkey,
              selection: "write",
            }),
          ]
        : []),
      ...(target.roles.includes("source")
        ? [
            relayTargetsFromUrls([relayUrl], {
              kind: "source_delivery",
              operation: "write",
            }),
          ]
        : [])
    )[0] ?? null

  return {
    ownerSelectedRelayUrls:
      personalRelay && target.roles.includes("author_write") ? [relayUrl] : [],
    appRelayUrls: appRelay ? [relayUrl] : [],
    personalRelayUrls: personalRelay ? [relayUrl] : [],
    independentRelayUrls: target.roles.includes("source") ? [relayUrl] : [],
    relayTarget,
  }
}

function addRelayRole(
  targets: Map<string, Set<ProductDeletionRelayRole>>,
  rawRelayUrl: string,
  role: ProductDeletionRelayRole
): void {
  const normalized = tryNormalizeRelayUrl(rawRelayUrl)
  if (!normalized.ok) return
  const relayUrl = normalized.url

  const roles = targets.get(relayUrl) ?? new Set<ProductDeletionRelayRole>()
  roles.add(role)
  targets.set(relayUrl, roles)
}

function normalizeConfiguredE2eLoopbackRelayUrl(
  rawRelayUrl: string
): string | null {
  const normalized = tryNormalizeRelayUrl(rawRelayUrl)
  if (!normalized.ok || !normalized.url.startsWith("ws://")) return null
  return normalized.url === getConfiguredIsolatedE2eRelayUrl()
    ? normalized.url
    : null
}

function isApprovedPersistedRelayTarget(
  target: ProductDeletionRelayTarget | undefined
): target is ProductDeletionRelayTarget {
  if (!target) return false
  const normalized = tryNormalizeRelayUrl(target.relayUrl)
  if (!normalized.ok) return false
  if (config.e2eRelayIsolationEnabled) {
    return !!normalizeConfiguredE2eLoopbackRelayUrl(normalized.url)
  }
  return (
    !!normalizePublicWebSocketUrl(normalized.url) ||
    !!normalizeConfiguredE2eLoopbackRelayUrl(normalized.url) ||
    target.roles.includes("author_write")
  )
}

/**
 * Build the exact, deterministic relay fanout plan recorded with a deletion.
 *
 * Author write targets are already approved by the authenticated planner, so
 * its explicit owner-selected `ws://` relays remain valid. Untrusted source hints
 * must be public WSS or match that plan. The canonical app relay target remains
 * mandatory and public-WSS-only except for the exact configured loopback relay
 * in explicit E2E isolation.
 */
function planProductDeletionRelays(
  input: ProductDeletionRelayPlanInput
): ProductDeletionRelayTarget[] {
  const appRelayUrls = new Set(
    [
      ...(input.currentAppRelayUrls ?? []),
      ...(config.e2eRelayIsolationEnabled
        ? []
        : input.currentWriteRelayUrls.filter((relayUrl) =>
            [...config.appWriteRelayUrls, ...config.commerceRelayUrls].includes(
              relayUrl
            )
          )),
    ].flatMap((relayUrl) => {
      const normalized = tryNormalizeRelayUrl(relayUrl)
      return normalized.ok ? [normalized.url] : []
    })
  )
  const personalRelayUrls = new Set(
    (input.currentPersonalRelayUrls ?? []).flatMap((relayUrl) => {
      const normalized = tryNormalizeRelayUrl(relayUrl)
      return normalized.ok ? [normalized.url] : []
    })
  )
  const isolatedRelayUrl = getConfiguredIsolatedE2eRelayUrl()
  if (config.e2eRelayIsolationEnabled) {
    if (!isolatedRelayUrl) {
      throw new Error(
        "E2E relay isolation requires one configured loopback relay"
      )
    }
    const canonicalRelayUrl = normalizeConfiguredE2eLoopbackRelayUrl(
      input.canonicalConduitRelayUrl
    )
    if (!canonicalRelayUrl) {
      throw new Error(
        "Canonical app relay must match the configured E2E loopback relay"
      )
    }

    const roles = new Set<ProductDeletionRelayRole>(["conduit"])
    if (
      input.currentWriteRelayUrls.some(
        (relayUrl) =>
          normalizeConfiguredE2eLoopbackRelayUrl(relayUrl) === isolatedRelayUrl
      )
    ) {
      roles.add("author_write")
    }
    if (
      input.sourceRelayUrls.some(
        (relayUrl) =>
          normalizeConfiguredE2eLoopbackRelayUrl(relayUrl) === isolatedRelayUrl
      )
    ) {
      roles.add("source")
    }

    return [
      {
        relayUrl: isolatedRelayUrl,
        roles: ROLE_ORDER.filter((role) => roles.has(role)),
        ...(appRelayUrls.has(isolatedRelayUrl) ? { appRelay: true } : {}),
        ...(personalRelayUrls.has(isolatedRelayUrl)
          ? { personalRelay: true }
          : {}),
      },
    ]
  }

  const canonicalRelayUrl =
    normalizePublicWebSocketUrl(input.canonicalConduitRelayUrl) ??
    normalizeConfiguredE2eLoopbackRelayUrl(input.canonicalConduitRelayUrl)
  if (!canonicalRelayUrl) {
    throw new Error(
      "Canonical app relay must use a public secure wss:// URL or the configured E2E loopback relay"
    )
  }

  const targets = new Map<string, Set<ProductDeletionRelayRole>>()
  for (const relayUrl of input.currentWriteRelayUrls) {
    addRelayRole(targets, relayUrl, "author_write")
  }
  const approvedSourceRelayUrls = normalizeUntrustedRelayHintsForContext({
    relayUrls: input.sourceRelayUrls,
    approvedRelayUrls: input.currentWriteRelayUrls,
    allowApprovedPrivate: true,
  })
  for (const relayUrl of approvedSourceRelayUrls) {
    addRelayRole(targets, relayUrl, "source")
  }
  addRelayRole(targets, canonicalRelayUrl, "conduit")

  return Array.from(targets.entries())
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([relayUrl, roles]) => ({
      relayUrl,
      roles: ROLE_ORDER.filter((role) => roles.has(role)),
      ...(appRelayUrls.has(relayUrl) ? { appRelay: true } : {}),
      ...(personalRelayUrls.has(relayUrl) ? { personalRelay: true } : {}),
    }))
}

async function assertSignedDeletionEvent(
  event: SignedPublicNostrEvent
): Promise<VerifiedNostrEvent> {
  const admission = await admitPublicEvent(event)
  const validated =
    admission.status === "verified"
      ? validateProductDeletionEvent(admission.event)
      : null
  if (!validated || validated.evidence.length === 0) {
    throw new Error(
      "Product deletion outbox requires a valid signed kind-5 event with a safe product target"
    )
  }
  return validated.signedEvent
}

function relayPlanMatches(
  left: readonly ProductDeletionRelayTarget[],
  right: readonly ProductDeletionRelayTarget[]
): boolean {
  return (
    JSON.stringify(cloneRelayPlan(left)) ===
    JSON.stringify(cloneRelayPlan(right))
  )
}

function normalizeCompanionListingJobId(
  raw: string | undefined
): string | undefined {
  if (raw === undefined) return undefined
  const normalized = raw.trim()
  if (!normalized.startsWith("product-listing:")) {
    throw new Error("Product deletion companion listing job id is invalid")
  }
  return normalized
}

function getRepository(
  options?: ProductDeletionDeliveryOptions
): ProductDeletionOutboxRepository {
  return options?.repository ?? dexieProductDeletionOutboxRepository
}

const defaultDeliveryLeaseOwner =
  globalThis.crypto?.randomUUID?.() ??
  `product-deletion-worker-${Date.now()}-${Math.random()}`

function getDeliveryLeaseOwner(
  options?: ProductDeletionDeliveryOptions
): string {
  return options?.deliveryLeaseOwner?.trim() || defaultDeliveryLeaseOwner
}

function getDeliveryLeaseMs(options?: ProductDeletionDeliveryOptions): number {
  const configured = options?.deliveryLeaseMs ?? DEFAULT_DELIVERY_LEASE_MS
  return Number.isFinite(configured) && configured > 0
    ? Math.floor(configured)
    : DEFAULT_DELIVERY_LEASE_MS
}

/**
 * Persist the exact signed event and relay plan before any delivery. Newly
 * created plans are immutable; retry may only remove a legacy target that no
 * longer satisfies the authenticated/public destination policy. Repeated
 * calls for the same event are idempotent only when the event and original
 * plan are byte-for-byte equivalent.
 */
export async function prepareProductDeletionDeliveryJob(
  input: PersistProductDeletionDeliveryInput,
  options: ProductDeletionDeliveryOptions = {}
): Promise<ProductDeletionDeliveryJob> {
  const signedEvent = await assertSignedDeletionEvent(input.signedEvent)
  const relayPlan = planProductDeletionRelays(input)
  const companionListingJobId = normalizeCompanionListingJobId(
    input.companionListingJobId
  )
  const createdAt = getNow(options)
  const job: ProductDeletionDeliveryJob = {
    id: signedEvent.id,
    signedEvent: cloneSignedEvent(signedEvent),
    relayPlan: cloneRelayPlan(relayPlan),
    relayDelivery: relayPlan.map(({ relayUrl }) => ({
      relayUrl,
      status: "pending",
      attemptCount: 0,
    })),
    state: "pending",
    deliveryAttemptCount: 0,
    retryCount: 0,
    ...(companionListingJobId ? { companionListingJobId } : {}),
    nextRetryAt: createdAt,
    createdAt,
    updatedAt: createdAt,
  }

  return cloneJob(job)
}

function sameProductDeletionImmutableIntent(
  existing: ProductDeletionDeliveryJob,
  prepared: ProductDeletionDeliveryJob
): boolean {
  return (
    sameSignedPublicEvent(existing.signedEvent, prepared.signedEvent) &&
    relayPlanMatches(existing.relayPlan, prepared.relayPlan) &&
    existing.companionListingJobId === prepared.companionListingJobId
  )
}

export async function persistProductDeletionDelivery(
  input: PersistProductDeletionDeliveryInput,
  options: ProductDeletionDeliveryOptions = {}
): Promise<ProductDeletionDeliveryJob> {
  const job = await prepareProductDeletionDeliveryJob(input, options)
  const repository = getRepository(options)
  let existing = await repository.get(job.id)
  if (!existing) {
    try {
      await repository.add(job)
      return cloneJob(job)
    } catch (error) {
      // Another route/tab may have won the same idempotent insert race.
      existing = await repository.get(job.id)
      if (!existing) throw error
    }
  }
  if (!sameProductDeletionImmutableIntent(existing, job)) {
    throw new Error(
      "A product deletion delivery job already exists with a different immutable plan"
    )
  }
  return cloneJob(existing)
}

/**
 * A replacement family may release its companion deletion only after one
 * relay acknowledged every exact, same-author signed listing in that family.
 * Reuse this proof before retrying a companion deletion's exact signed event.
 */
async function isDeliveredCompanionListingForDeletion(
  listing: ProductListingDeliveryJob | undefined,
  deletionJob: ProductDeletionDeliveryJob
): Promise<boolean> {
  listing = listing ? structuredClone(listing) : undefined
  deletionJob = structuredClone(deletionJob)
  if (
    !listing ||
    !deletionJob.companionListingJobId ||
    listing.id !== deletionJob.companionListingJobId ||
    listing.companionDeletionJobId !== deletionJob.id ||
    deletionJob.id !== deletionJob.signedEvent.id ||
    listing.merchantPubkey !== deletionJob.signedEvent.pubkey ||
    listing.readyForDelivery === false ||
    listing.state !== "delivered" ||
    listing.signedEvents.length === 0
  ) {
    return false
  }
  const deletionAdmission = await admitPublicEvent(deletionJob.signedEvent)
  if (
    deletionAdmission.status !== "verified" ||
    !validateProductDeletionEvent(deletionAdmission.event)?.evidence.length
  )
    return false

  const eventIds = new Set<string>()
  for (const event of listing.signedEvents) {
    if (
      event.kind !== EVENT_KINDS.PRODUCT ||
      event.pubkey !== listing.merchantPubkey ||
      eventIds.has(event.id)
    ) {
      return false
    }
    if ((await admitPublicEvent(event)).status !== "verified") return false
    eventIds.add(event.id)
  }
  return (
    listing.id === getProductListingDeliveryJobId(listing.signedEvents) &&
    hasCommonAcknowledgedRelay(listing)
  )
}

async function isCompanionListingReady(
  deletionJob: ProductDeletionDeliveryJob,
  options: ProductDeletionDeliveryOptions
): Promise<boolean> {
  const listing = await (options.getCompanionListingJob?.(
    deletionJob.companionListingJobId!
  ) ?? getCompanionProductListingOutboxRow(deletionJob))
  return isDeliveredCompanionListingForDeletion(listing, deletionJob)
}

function deriveDeliveryState(
  deliveries: readonly ProductDeletionRelayDelivery[],
  deliveryAttemptCount: number
): ProductDeletionDeliveryState {
  if (deliveries.every((delivery) => delivery.status === "acked")) {
    return "delivered"
  }
  return deliveryAttemptCount > 0 ? "partial" : "pending"
}

function validConsecutiveRejections(
  delivery: ProductDeletionRelayDelivery
): number {
  const count = delivery.consecutiveRejections
  return Number.isSafeInteger(count) && count !== undefined && count > 0
    ? count
    : 0
}

function rejectedTargetNextRetryAt(
  delivery: ProductDeletionRelayDelivery,
  retryDelayMs: number
): number {
  const rawAttemptAt = delivery.rejectedAt ?? delivery.lastAttemptAt
  const attemptAt =
    Number.isSafeInteger(rawAttemptAt) &&
    rawAttemptAt !== undefined &&
    rawAttemptAt >= 0
      ? rawAttemptAt
      : 0
  return (
    attemptAt +
    backoffRetryDelayMs(validConsecutiveRejections(delivery), retryDelayMs)
  )
}

function reconcileJob(
  job: ProductDeletionDeliveryJob,
  timestamp: number,
  retryDelayMs: number
): ProductDeletionDeliveryJob {
  const state = deriveDeliveryState(job.relayDelivery, job.deliveryAttemptCount)
  const outstanding = job.relayDelivery.filter(
    (delivery) => delivery.status !== "acked"
  )
  return {
    ...job,
    state,
    nextRetryAt:
      state === "delivered"
        ? undefined
        : Math.min(
            ...outstanding.map((delivery) =>
              delivery.status === "rejected"
                ? rejectedTargetNextRetryAt(delivery, retryDelayMs)
                : timestamp + retryDelayMs
            )
          ),
    updatedAt: timestamp,
  }
}

function hasOutstandingRelay(job: ProductDeletionDeliveryJob): boolean {
  return job.relayDelivery.some((delivery) => delivery.status !== "acked")
}

/**
 * The outstanding relays a run would publish to now: allowed for the job's
 * author and, for a scheduled run, past their rejection backoff. The run
 * rechecks each one after taking the lease.
 */
async function attemptableRelayUrls(
  job: ProductDeletionDeliveryJob,
  timestamp: number,
  respectRejectionBackoff: boolean,
  options: ProductDeletionDeliveryOptions
): Promise<string[]> {
  const retryDelayMs = getRetryDelayMs(options)
  const accountPubkey = job.signedEvent.pubkey
  const urls: string[] = []
  for (const delivery of job.relayDelivery) {
    if (delivery.status === "acked") continue
    if (
      respectRejectionBackoff &&
      delivery.status === "rejected" &&
      timestamp < rejectedTargetNextRetryAt(delivery, retryDelayMs)
    )
      continue
    const { relayTarget } = persistedTargetRelaySources(
      job.relayPlan.find((target) => target.relayUrl === delivery.relayUrl),
      accountPubkey
    )
    if (!relayTarget) continue
    const eligible = await filterEligibleAccountRelayTargets({
      accountPubkey,
      authenticatedPubkey: getCurrentAuthenticatedPubkey(options),
      targets: [relayTarget],
      operation: "write",
      repository: options.accountNetworkLocalStateRepository,
      ownerRelayListEvidenceRepository:
        options.ownerRelayListEvidenceRepository,
    })
    if (eligible.length > 0) urls.push(delivery.relayUrl)
  }
  return urls
}

async function retireUnapprovedPersistedRelayTargets(
  repository: ProductDeletionOutboxRepository,
  id: string,
  timestamp: number,
  retryDelayMs: number
): Promise<ProductDeletionDeliveryJob> {
  return await repository.update(id, (current) => {
    if (current.state === "superseded_unpublished") return current
    const relayPlan = current.relayPlan.filter((target) =>
      isApprovedPersistedRelayTarget(target)
    )
    if (relayPlan.length === current.relayPlan.length) return current
    if (relayPlan.length === 0) {
      throw new Error(
        "Product deletion delivery job has no approved relay targets"
      )
    }

    const approvedRelayUrls = new Set(
      relayPlan.map((target) => target.relayUrl)
    )
    return reconcileJob(
      {
        ...current,
        relayPlan: cloneRelayPlan(relayPlan),
        relayDelivery: current.relayDelivery.filter((delivery) =>
          approvedRelayUrls.has(delivery.relayUrl)
        ),
      },
      timestamp,
      retryDelayMs
    )
  })
}

async function markDeliveryRunStarted(
  repository: ProductDeletionOutboxRepository,
  id: string,
  leaseOwner: string,
  timestamp: number,
  retryDelayMs: number
): Promise<ProductDeletionDeliveryJob> {
  return repository.update(id, (current) => {
    if (current.state === "superseded_unpublished") return current
    if (current.deliveryLeaseOwner !== leaseOwner) return current
    return reconcileJob(
      {
        ...current,
        deliveryAttemptCount: current.deliveryAttemptCount + 1,
        retryCount: Math.max(0, current.deliveryAttemptCount),
        lastAttemptAt: timestamp,
      },
      timestamp,
      retryDelayMs
    )
  })
}

async function markRelayAttemptStarted(
  repository: ProductDeletionOutboxRepository,
  id: string,
  relayUrl: string,
  leaseOwner: string,
  timestamp: number,
  leaseMs: number
): Promise<ProductDeletionDeliveryJob> {
  return repository.update(id, (current) => {
    if (current.state === "superseded_unpublished") return current
    if (current.deliveryLeaseOwner !== leaseOwner) return current
    return {
      ...current,
      relayDelivery: current.relayDelivery.map((delivery) =>
        delivery.relayUrl === relayUrl && delivery.status !== "acked"
          ? {
              ...delivery,
              status: "pending",
              attemptCount: delivery.attemptCount + 1,
              lastAttemptAt: timestamp,
            }
          : delivery
      ),
      deliveryLeaseExpiresAt: timestamp + leaseMs,
      updatedAt: timestamp,
    }
  })
}

async function markRelayOutcome(
  repository: ProductDeletionOutboxRepository,
  id: string,
  relayUrl: string,
  leaseOwner: string,
  attempt: { attemptCount: number; lastAttemptAt: number },
  status: Exclude<ProductDeletionRelayDeliveryStatus, "pending">,
  timestamp: number,
  retryDelayMs: number
): Promise<ProductDeletionDeliveryJob> {
  return repository.update(id, (current) => {
    const currentDelivery = current.relayDelivery.find(
      (delivery) => delivery.relayUrl === relayUrl
    )
    // A run that lost its lease mid-publish still owns the outcome of the
    // attempt it counted, until another worker starts a newer attempt.
    const ownAttempt =
      current.state !== "superseded_unpublished" &&
      currentDelivery?.status === "pending" &&
      currentDelivery.attemptCount === attempt.attemptCount &&
      currentDelivery.lastAttemptAt === attempt.lastAttemptAt
    // ACK evidence is monotonic. A stale timeout/rejection from another tab
    // must never overwrite it. A late ACK may safely upgrade durable state.
    if (
      currentDelivery?.status === "acked" ||
      (current.deliveryLeaseOwner !== leaseOwner &&
        status !== "acked" &&
        !ownAttempt)
    ) {
      return current
    }
    const relayDelivery = current.relayDelivery.map((delivery) => {
      if (delivery.relayUrl !== relayUrl) return delivery

      return {
        ...delivery,
        status,
        ...(status === "rejected"
          ? {
              consecutiveRejections: Math.min(
                17,
                validConsecutiveRejections(delivery) + 1
              ),
            }
          : delivery.consecutiveRejections === undefined
            ? {}
            : { consecutiveRejections: 0 }),
        ...(status === "acked" ? { acknowledgedAt: timestamp } : {}),
        ...(status === "rejected" ? { rejectedAt: timestamp } : {}),
        ...(status === "timed_out" ? { timedOutAt: timestamp } : {}),
      }
    })
    return reconcileJob({ ...current, relayDelivery }, timestamp, retryDelayMs)
  })
}

async function claimDeliveryLease(
  repository: ProductDeletionOutboxRepository,
  id: string,
  leaseOwner: string,
  timestamp: number,
  leaseMs: number,
  forceRecovery: boolean
): Promise<ProductDeletionDeliveryJob> {
  return repository.update(id, (current) => {
    if (
      current.state === "delivered" ||
      current.state === "superseded_unpublished"
    )
      return current
    if (
      current.deliveryLeaseOwner &&
      current.deliveryLeaseOwner !== leaseOwner &&
      (current.deliveryLeaseExpiresAt ?? 0) > timestamp &&
      !forceRecovery
    ) {
      return current
    }
    return {
      ...current,
      deliveryLeaseOwner: leaseOwner,
      deliveryLeaseExpiresAt: timestamp + leaseMs,
      updatedAt: timestamp,
    }
  })
}

async function releaseDeliveryLease(
  repository: ProductDeletionOutboxRepository,
  id: string,
  leaseOwner: string
): Promise<ProductDeletionDeliveryJob> {
  return repository.update(id, (current) => {
    if (current.deliveryLeaseOwner !== leaseOwner) return current
    const released = { ...current }
    delete released.deliveryLeaseOwner
    delete released.deliveryLeaseExpiresAt
    return released
  })
}

const repositoryDeliveryLocks = new WeakMap<
  ProductDeletionOutboxRepository,
  Map<string, Promise<ProductDeletionDeliveryJob>>
>()

function getDeliveryLocks(
  repository: ProductDeletionOutboxRepository
): Map<string, Promise<ProductDeletionDeliveryJob>> {
  const existing = repositoryDeliveryLocks.get(repository)
  if (existing) return existing

  const created = new Map<string, Promise<ProductDeletionDeliveryJob>>()
  repositoryDeliveryLocks.set(repository, created)
  return created
}

async function deliverProductDeletionJobUnlocked(
  id: string,
  publisher: ProductDeletionRelayPublisher,
  options: ProductDeletionDeliveryOptions
): Promise<ProductDeletionDeliveryJob> {
  const repository = getRepository(options)
  const retryDelayMs = getRetryDelayMs(options)
  const leaseOwner = getDeliveryLeaseOwner(options)
  const leaseMs = getDeliveryLeaseMs(options)
  const stored = await repository.get(id)
  if (!stored) {
    throw new Error("Product deletion delivery job not found")
  }
  if (stored.state === "superseded_unpublished") return cloneJob(stored)
  if (
    stored.companionListingJobId &&
    !(await isCompanionListingReady(stored, options))
  ) {
    return cloneJob(stored)
  }
  await assertSignedDeletionEvent(stored.signedEvent)
  const retired = await retireUnapprovedPersistedRelayTargets(
    repository,
    id,
    getNow(options),
    retryDelayMs
  )
  // Nothing to publish now (every outstanding relay is no longer allowed or
  // waiting out its backoff): leave the job and its lease untouched.
  if (
    hasOutstandingRelay(retired) &&
    (
      await attemptableRelayUrls(
        retired,
        getNow(options),
        options.respectRejectionBackoff === true,
        options
      )
    ).length === 0
  ) {
    return cloneJob(retired)
  }

  const claimed = await claimDeliveryLease(
    repository,
    id,
    leaseOwner,
    getNow(options),
    leaseMs,
    options.forceDeliveryLeaseRecovery === true
  )
  if (claimed.state === "superseded_unpublished") return claimed
  if (claimed.deliveryLeaseOwner !== leaseOwner) return claimed
  // The exact signed event is the durable identity for this signer-free retry.
  // Revalidate it after the claim and use only its author as the policy account.
  // Active auth may admit that author's exact owner-selected ws:// subset, but
  // cannot replace the author or alter the immutable event and relay plan.
  await assertSignedDeletionEvent(claimed.signedEvent)
  const accountPubkey = claimed.signedEvent.pubkey

  const outstandingRelayUrls = claimed.relayDelivery
    .filter((delivery) => delivery.status !== "acked")
    .map((delivery) => delivery.relayUrl)

  if (outstandingRelayUrls.length === 0) {
    await repository.update(id, (current) =>
      reconcileJob(current, getNow(options), retryDelayMs)
    )
    return await releaseDeliveryLease(repository, id, leaseOwner)
  }

  try {
    let deliveryRunStarted = false

    for (const relayUrl of outstandingRelayUrls) {
      const claimedDelivery = claimed.relayDelivery.find(
        (delivery) => delivery.relayUrl === relayUrl
      )
      const retryAt = getNow(options)
      if (
        options.respectRejectionBackoff &&
        claimedDelivery?.status === "rejected" &&
        retryAt < rejectedTargetNextRetryAt(claimedDelivery, retryDelayMs)
      ) {
        continue
      }
      const authenticatedPubkey = getCurrentAuthenticatedPubkey(options)
      const claimedTarget = claimed.relayPlan.find(
        (target) => target.relayUrl === relayUrl
      )
      const claimedSources = persistedTargetRelaySources(
        claimedTarget,
        accountPubkey
      )
      const eligibleTargets = await filterEligibleAccountRelayTargets({
        accountPubkey,
        authenticatedPubkey,
        targets: claimedSources.relayTarget ? [claimedSources.relayTarget] : [],
        operation: "write",
        repository: options.accountNetworkLocalStateRepository,
        ownerRelayListEvidenceRepository:
          options.ownerRelayListEvidenceRepository,
      })
      if (eligibleTargets.length === 0) {
        // Whole-relay removal is an admission cutoff, not delivery evidence.
        // Keep the immutable target and its prior outcome/attempt count so an
        // authoritative later re-add can resume the exact staged event.
        continue
      }

      if (!deliveryRunStarted) {
        await markDeliveryRunStarted(
          repository,
          id,
          leaseOwner,
          getNow(options),
          retryDelayMs
        )
        deliveryRunStarted = true
      }

      const attemptAt = getNow(options)
      const current = await markRelayAttemptStarted(
        repository,
        id,
        relayUrl,
        leaseOwner,
        attemptAt,
        leaseMs
      )
      const currentDelivery = current.relayDelivery.find(
        (delivery) => delivery.relayUrl === relayUrl
      )
      if (
        current.deliveryLeaseOwner !== leaseOwner ||
        !currentDelivery ||
        currentDelivery.status === "acked"
      ) {
        continue
      }
      const exactSignedEvent = cloneSignedEvent(current.signedEvent)
      await assertSignedDeletionEvent(exactSignedEvent)
      if (!sameSignedPublicEvent(exactSignedEvent, claimed.signedEvent)) {
        throw new Error(
          "Product deletion delivery job signed event is immutable"
        )
      }
      const currentTarget = current.relayPlan.find(
        (target) => target.relayUrl === relayUrl
      )
      const currentSources = persistedTargetRelaySources(
        currentTarget,
        accountPubkey
      )

      let outcome: ProductDeletionPublisherResult
      if (!isApprovedPersistedRelayTarget(currentTarget)) {
        // Pre-hardening jobs may contain a private source-only target. It was
        // never approved as an authenticated author relay, so retire it
        // without handing it to any network adapter.
        outcome = { status: "rejected" }
      } else {
        try {
          outcome = await publisher({
            relayUrl,
            roles: [...currentTarget.roles],
            signedEvent: exactSignedEvent,
            accountPubkey,
            authenticatedPubkey,
            isAuthenticatedPubkeyCurrent: options.isAuthenticatedPubkeyCurrent,
            ...currentSources,
            accountNetworkLocalStateRepository:
              options.accountNetworkLocalStateRepository,
            ownerRelayListEvidenceRepository:
              options.ownerRelayListEvidenceRepository,
          })
        } catch {
          const stillEligible = await filterEligibleAccountRelayTargets({
            accountPubkey,
            authenticatedPubkey: getCurrentAuthenticatedPubkey(options),
            targets: currentSources.relayTarget
              ? [currentSources.relayTarget]
              : [],
            operation: "write",
            repository: options.accountNetworkLocalStateRepository,
            ownerRelayListEvidenceRepository:
              options.ownerRelayListEvidenceRepository,
          })
          if (stillEligible.length === 0) {
            // The target became ineligible after this run admitted it but
            // before the exact publisher could start. Do not convert a local
            // cutoff (or an unavailable policy read) into relay failure truth.
            continue
          }
          outcome = { status: "timed_out" }
        }
      }

      const status =
        outcome.status === "acked" ||
        outcome.status === "rejected" ||
        outcome.status === "timed_out" ||
        outcome.status === "cancelled" ||
        outcome.status === "auth_required" ||
        outcome.status === "error" ||
        outcome.status === "policy_blocked"
          ? outcome.status
          : "timed_out"

      await markRelayOutcome(
        repository,
        id,
        relayUrl,
        leaseOwner,
        {
          attemptCount: currentDelivery.attemptCount,
          lastAttemptAt: attemptAt,
        },
        status,
        getNow(options),
        retryDelayMs
      )
    }

    const completed = await repository.get(id)
    if (!completed) {
      throw new Error("Product deletion delivery job not found")
    }
    return await releaseDeliveryLease(repository, id, leaseOwner)
  } catch (error) {
    await releaseDeliveryLease(repository, id, leaseOwner).catch(() => {
      // An expired lease may already have been recovered by another worker.
    })
    throw error
  }
}

/**
 * Deliver or retry one durable job. Only relays without an ACK are retried, and
 * every attempt reuses the exact signed event loaded from the outbox.
 */
export async function deliverProductDeletionJob(
  id: string,
  publisher: ProductDeletionRelayPublisher,
  options: ProductDeletionDeliveryOptions = {}
): Promise<ProductDeletionDeliveryJob> {
  const repository = getRepository(options)
  const locks = getDeliveryLocks(repository)
  const active = locks.get(id)
  if (active) return active

  const delivery = deliverProductDeletionJobUnlocked(id, publisher, {
    ...options,
    repository,
  })
  locks.set(id, delivery)
  try {
    return await delivery
  } finally {
    if (locks.get(id) === delivery) locks.delete(id)
  }
}

/**
 * Load one durable job by id, including an already-delivered job.
 *
 * Explicit UI retries use this idempotent lookup because a background worker
 * can finish the job after the UI rendered but before the click is handled.
 */
export async function getProductDeletionDelivery(
  id: string,
  options: ProductDeletionDeliveryOptions = {}
): Promise<ProductDeletionDeliveryJob | undefined> {
  const job = await getRepository(options).get(id)
  return job ? cloneJob(job) : undefined
}

/**
 * Query durable pending/partial jobs after reload or browser startup.
 */
export async function getPendingProductDeletionDeliveries(
  options: ProductDeletionDeliveryOptions & { dueOnly?: boolean } = {}
): Promise<ProductDeletionDeliveryJob[]> {
  const timestamp = getNow(options)
  const jobs = await getRepository(options).listUndelivered()
  const timelyJobs = jobs.filter(
    (job) =>
      job.state !== "superseded_unpublished" &&
      (!options.dueOnly ||
        ((job.nextRetryAt === undefined || job.nextRetryAt <= timestamp) &&
          (job.deliveryLeaseExpiresAt === undefined ||
            job.deliveryLeaseExpiresAt <= timestamp)))
  )
  // A due job has a relay a scheduled run would publish to now; a job whose
  // relays are all no longer allowed waits until one is allowed again.
  const attemptable = options.dueOnly
    ? await Promise.all(
        timelyJobs.map(
          async (job) =>
            !hasOutstandingRelay(job) ||
            (await attemptableRelayUrls(job, timestamp, true, options)).length >
              0
        )
      )
    : null
  const dueJobs = timelyJobs.filter(
    (_, index) => !attemptable || attemptable[index]
  )
  const actionableJobs = await Promise.all(
    dueJobs.map(async (job) => {
      if (!job.companionListingJobId) return job
      let listing: ProductListingDeliveryJob | undefined
      try {
        listing = options.getCompanionListingJob
          ? await options.getCompanionListingJob(job.companionListingJobId)
          : await getCompanionProductListingOutboxRow(job)
      } catch {
        // A transient read must not starve unrelated jobs. The delivery gate
        // rechecks this companion and still refuses an unsafe tombstone.
        return job
      }
      // Keep the immutable tombstone for inspection, but a reciprocal
      // replacement rejected by every relay cannot unblock this retry.
      return listing?.companionDeletionJobId === job.id &&
        listing.state === "failed"
        ? null
        : job
    })
  )
  return actionableJobs
    .filter((job): job is ProductDeletionDeliveryJob => job !== null)
    .sort(
      (left, right) =>
        left.createdAt - right.createdAt || left.id.localeCompare(right.id)
    )
    .map(cloneJob)
}
