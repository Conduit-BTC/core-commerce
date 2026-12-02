import { config } from "../../config"
import type {
  ProductListingDeliveryJob,
  ProductListingDeliveryState,
  ProductListingRelayDeliveryStatus,
  ProductListingRelayTarget,
} from "../../db"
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
import type { OwnerRelayListEvidenceRepository } from "../runtime/owner-relay-list-evidence"
import { getConfiguredIsolatedE2eRelayUrl } from "../runtime/relay-settings"
import { tryNormalizeRelayUrl } from "../../protocol/network"
import type { SignedPublicNostrEvent } from "../../protocol/kernel"
import { normalizeHexPubkey } from "../../protocol/kernel/pubkey"
import {
  cloneJob,
  cloneRelayTargets,
  isCurrentProductWriteRevision,
  isOpenRelayPair,
  isProductListingEventReplayEligible,
  isRetryableStatus,
  relayTargetsMatch,
  shippingPrerequisitesMatch,
  signedEventsMatch,
  startedDeliveryAttempt,
  type ProductWriteRevision,
} from "../../protocol/catalog/product-listing-delivery-job"
import { cloneSignedEvent } from "../../protocol/catalog/product-deletion-delivery-job"
import {
  assertSignedProductFamily,
  getProductListingDeliveryJobId,
  hasCommonAcknowledgedRelay,
  isTerminalRecoverableProductListingJob,
} from "../../protocol/catalog/product-listing-delivery-family"
import type { ProductListingOutboxRepository } from "../ports/product-listing-outbox-repository"
import {
  dexieProductListingOutboxRepository,
  readCurrentListingRevision,
} from "../../platform-web/storage-dexie/product-listing-outbox-repository"
import { getProductDeletionOutboxRow } from "../../platform-web/storage-dexie/product-deletion-outbox-repository"
import { loadLocalProductWriteIntentRowsByListingJob } from "../../platform-web/storage-dexie/local-product-write-intent-repository"
import { getLocalProductShippingOutboxRow } from "../../platform-web/storage-dexie/product-shipping-outbox-repository"
import type {
  PersistProductListingDeliveryInput,
  ProductListingPublisherResult,
} from "../../protocol/catalog/product-listing-delivery-plan"

/** `advanced.outbox.listings`, read when a retry is scheduled. */
const listingRetryTiming = () => config.advanced.outbox.listings
const MAX_PAIR_DELIVERY_CONCURRENCY = 6

/**
 * Run every item, at most `limit` at a time. A failing item does not stop the
 * others; the first failure is thrown only once every item has settled, so no
 * pair is still publishing or writing its outcome after the caller has the
 * result and the delivery lock is released.
 */
async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  operation: (item: T, index: number) => Promise<void>
): Promise<void> {
  let nextIndex = 0
  const failures: unknown[] = []
  const workerCount = Math.min(Math.max(1, limit), items.length)
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex
        nextIndex += 1
        try {
          await operation(items[index]!, index)
        } catch (error) {
          failures.push(error)
        }
      }
    })
  )
  if (failures.length > 0) throw failures[0]
}

/**
 * The edge adapter publishes one exact signed event to one persisted target.
 * It reports only structural outcomes so durable diagnostics remain
 * content-free.
 */
export type ProductListingRelayPublisher = (input: {
  relayUrl: string
  ownerSelected: boolean
  signedEvent: SignedPublicNostrEvent
  /** The revalidated author whose local whole-relay cutoff applies. */
  accountPubkey: string
  /** Active account allowed to exercise matching owner-selected ws:// authority. */
  authenticatedPubkey: string | null
  isAuthenticatedPubkeyCurrent?: (pubkey: string) => boolean
  ownerSelectedRelayUrls: string[]
  appRelayUrls: string[]
  personalRelayUrls: string[]
  independentRelayUrls: string[]
  relayTarget: RelayTarget
  accountNetworkLocalStateRepository?: Pick<
    AccountNetworkLocalStateRepository,
    "get"
  >
  ownerRelayListEvidenceRepository?: Pick<
    OwnerRelayListEvidenceRepository,
    "get"
  >
}) => Promise<ProductListingPublisherResult>

export interface ProductListingDeliveryOptions {
  repository?: ProductListingOutboxRepository
  authenticatedPubkey?: string | null
  isAuthenticatedPubkeyCurrent?: (pubkey: string) => boolean
  accountNetworkLocalStateRepository?: Pick<
    AccountNetworkLocalStateRepository,
    "get"
  >
  ownerRelayListEvidenceRepository?: Pick<
    OwnerRelayListEvidenceRepository,
    "get"
  >
  now?: () => number
  retryDelayMs?: number
  /** The device's current revision of a listing's coordinate; local storage by default. */
  readCurrentListingRevision?: (
    event: SignedPublicNostrEvent
  ) => Promise<ProductWriteRevision>
  isCompanionDeletionDurable?: (
    eventId: string,
    listingJobId: string
  ) => Promise<boolean>
  isShippingPrerequisiteAcknowledged?: (
    eventId: string,
    listingJobId: string,
    relayUrl: string
  ) => Promise<boolean>
}

/**
 * A saved author-write target bounds the exact URL, not its current authority.
 * Historical layer flags remain provenance; the final gate proves surviving
 * configured App buckets or this author's current signed NIP-65 write choice.
 */
export function getProductListingDeliveryRelayTarget(
  target: ProductListingRelayTarget,
  accountPubkey: string
): RelayTarget {
  return mergeRelayTargets(
    configuredRelayTargets(
      {
        kind: "app",
        operation: "write",
        bucket: "commerce_write",
      },
      [target.relayUrl]
    ),
    configuredRelayTargets(
      {
        kind: "app",
        operation: "write",
        bucket: "general_write",
      },
      [target.relayUrl]
    ),
    relayTargetsFromUrls([target.relayUrl], {
      kind: "owner_nip65",
      operation: "write",
      ownerPubkey: accountPubkey,
      selection: "write",
    })
  )[0]!
}

function normalizedCompanionDeletionJobId(
  raw: string | undefined
): string | undefined {
  if (raw === undefined) return undefined
  const normalized = raw.trim().toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(normalized)) {
    throw new Error("Product listing companion deletion id is invalid")
  }
  return normalized
}

function normalizeShippingPrerequisiteIds(
  raw: readonly string[] | undefined
): string[] {
  const ids = [...(raw ?? [])]
  if (
    new Set(ids).size !== ids.length ||
    ids.some((id) => !/^[0-9a-f]{64}$/.test(id))
  ) {
    throw new Error("Product listing shipping prerequisite ids are invalid")
  }
  return ids
}

function requireMerchantPubkey(raw: string): string {
  const normalized = normalizeHexPubkey(raw)
  if (!normalized) {
    throw new Error("Product listing delivery requires a valid merchant pubkey")
  }
  return normalized
}

function normalizeRelayTargets(
  targets: readonly ProductListingRelayTarget[]
): ProductListingRelayTarget[] {
  if (targets.length === 0) {
    throw new Error(
      "Product listing delivery requires at least one relay target"
    )
  }

  const isolatedRelayUrl = getConfiguredIsolatedE2eRelayUrl()
  const normalizedTargets = new Map<string, ProductListingRelayTarget>()

  for (const target of targets) {
    const normalized = tryNormalizeRelayUrl(target.relayUrl)
    if (!normalized.ok) {
      throw new Error("Product listing delivery relay target is invalid")
    }
    const isIsolatedE2eRelay = normalized.url === isolatedRelayUrl
    const isSecureRelay = normalized.url.startsWith("wss://")
    if (config.e2eRelayIsolationEnabled && !isIsolatedE2eRelay) {
      throw new Error(
        "Product listing delivery target must match the configured E2E relay"
      )
    }
    if (!isSecureRelay && !isIsolatedE2eRelay && !target.ownerSelected) {
      throw new Error(
        "Unencrypted product listing delivery targets must be owner selected"
      )
    }
    if (
      target.appRelay !== true &&
      target.personalRelay !== true &&
      target.independentRelay !== true
    ) {
      throw new Error("Product listing delivery target lacks source provenance")
    }

    const existing = normalizedTargets.get(normalized.url)
    normalizedTargets.set(normalized.url, {
      relayUrl: normalized.url,
      ownerSelected: target.ownerSelected || existing?.ownerSelected === true,
      ...(target.appRelay === true || existing?.appRelay === true
        ? { appRelay: true }
        : {}),
      ...(target.personalRelay === true || existing?.personalRelay === true
        ? { personalRelay: true }
        : {}),
      ...(target.independentRelay === true ||
      existing?.independentRelay === true
        ? { independentRelay: true }
        : {}),
    })
  }

  return Array.from(normalizedTargets.entries())
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([, target]) => target)
}

function isApprovedPersistedRelayTarget(
  target: ProductListingRelayTarget | undefined
): target is ProductListingRelayTarget {
  if (!target) return false
  // Pre-provenance jobs cannot infer whether a relay came from a currently
  // disabled layer. Keep their signed bytes local instead of guessing.
  if (
    target.appRelay !== true &&
    target.personalRelay !== true &&
    target.independentRelay !== true
  ) {
    return false
  }
  const normalized = tryNormalizeRelayUrl(target.relayUrl)
  if (!normalized.ok || normalized.url !== target.relayUrl) return false
  const isolatedRelayUrl = getConfiguredIsolatedE2eRelayUrl()
  if (config.e2eRelayIsolationEnabled) {
    return !!isolatedRelayUrl && normalized.url === isolatedRelayUrl
  }
  return (
    normalized.url.startsWith("wss://") ||
    normalized.url === isolatedRelayUrl ||
    target.ownerSelected
  )
}

function getRepository(
  options?: ProductListingDeliveryOptions
): ProductListingOutboxRepository {
  return options?.repository ?? dexieProductListingOutboxRepository
}

export function getNow(options?: { now?: () => number }): number {
  return options?.now?.() ?? Date.now()
}

export function getRetryDelayMs(options?: { retryDelayMs?: number }): number {
  const configured = options?.retryDelayMs ?? listingRetryTiming().retryDelayMs
  return Number.isFinite(configured) && configured >= 0
    ? Math.floor(configured)
    : listingRetryTiming().retryDelayMs
}

/** The retry delay after `failures` misses in a row: doubling, at most `advanced.outbox.listings.maxRetryDelayMs` (30 minutes). */
export function backoffRetryDelayMs(
  failures: number,
  retryDelayMs: number
): number {
  const exponent = Math.min(Math.max(1, failures) - 1, 16)
  return Math.max(
    retryDelayMs,
    Math.min(listingRetryTiming().maxRetryDelayMs, retryDelayMs * 2 ** exponent)
  )
}

/** When a missed relay pair of a live listing is next due: backoff from its last miss. */
function relayPairRetryAt(
  pair: ProductListingDeliveryJob["relayDelivery"][number],
  retryDelayMs: number
): number {
  const lastMissAt = Math.max(pair.lastAttemptAt ?? 0, pair.timedOutAt ?? 0)
  return lastMissAt + backoffRetryDelayMs(pair.attemptCount, retryDelayMs)
}

export function getCurrentAuthenticatedPubkey(
  options: Pick<
    ProductListingDeliveryOptions,
    "authenticatedPubkey" | "isAuthenticatedPubkeyCurrent"
  >
): string | null {
  const authenticatedPubkey = options.authenticatedPubkey ?? null
  if (!authenticatedPubkey) return null
  try {
    return options.isAuthenticatedPubkeyCurrent?.(authenticatedPubkey) === false
      ? null
      : authenticatedPubkey
  } catch {
    return null
  }
}

function hasReplayEligibleEvent(job: ProductListingDeliveryJob): boolean {
  return job.signedEvents.some((event) =>
    isProductListingEventReplayEligible(job, event.id)
  )
}

/** Replay pairs still to deliver; a live listing's settled pairs are left out. */
function openReplayPairs(
  job: ProductListingDeliveryJob,
  state: ProductListingDeliveryState = job.state
): ProductListingDeliveryJob["relayDelivery"] {
  return job.relayDelivery.filter(
    (delivery) =>
      isProductListingEventReplayEligible(job, delivery.eventId) &&
      isOpenRelayPair({ state }, delivery)
  )
}

/**
 * A listing is live ("delivered") once one relay has the whole family; its
 * other relay pairs keep being retried, with a growing delay per pair, until
 * each settles. Until then (pending, partial) every pair retries each 30 s.
 */
function isDeliveringState(state: ProductListingDeliveryState): boolean {
  return state === "pending" || state === "partial" || state === "delivered"
}

function deriveDeliveryState(
  job: ProductListingDeliveryJob
): ProductListingDeliveryState {
  if (hasCommonAcknowledgedRelay(job)) return "delivered"
  const hasRetryableDelivery = job.relayDelivery.some((delivery) =>
    isRetryableStatus(delivery.status)
  )
  if (!hasRetryableDelivery) return "failed"
  return job.deliveryAttemptCount > 0 ? "partial" : "pending"
}

function reconcileJob(
  job: ProductListingDeliveryJob,
  timestamp: number,
  retryDelayMs: number
): ProductListingDeliveryJob {
  const state = deriveDeliveryState(job)
  const openPairs = isDeliveringState(state) ? openReplayPairs(job, state) : []
  return {
    ...job,
    state,
    nextRetryAt:
      openPairs.length === 0
        ? undefined
        : state === "delivered"
          ? Math.min(
              ...openPairs.map((pair) => relayPairRetryAt(pair, retryDelayMs))
            )
          : timestamp + retryDelayMs,
    updatedAt: timestamp,
  }
}

/** Prepare immutable, exact signed bytes without touching IndexedDB or relays. */
export function prepareProductListingDeliveryJob(
  input: PersistProductListingDeliveryInput,
  options: ProductListingDeliveryOptions = {}
): ProductListingDeliveryJob {
  const merchantPubkey = requireMerchantPubkey(input.merchantPubkey)
  assertSignedProductFamily({
    merchantPubkey,
    signedEvents: input.signedEvents,
  })
  const signedEvents = input.signedEvents.map(cloneSignedEvent)
  const relayTargets = normalizeRelayTargets(input.relayTargets)
  const companionDeletionJobId = normalizedCompanionDeletionJobId(
    input.companionDeletionJobId
  )
  const prerequisiteShippingEventIds = normalizeShippingPrerequisiteIds(
    input.prerequisiteShippingEventIds
  )
  const id = getProductListingDeliveryJobId(signedEvents)
  const replacesRejectedListingJobId = input.replacesRejectedListingJobId
  if (
    replacesRejectedListingJobId !== undefined &&
    (!replacesRejectedListingJobId.startsWith("product-listing:") ||
      replacesRejectedListingJobId === id ||
      input.readyForDelivery !== false ||
      companionDeletionJobId !== undefined ||
      prerequisiteShippingEventIds.length > 0)
  ) {
    throw new Error(
      "Rejected listing recovery must stage an unarmed exact successor"
    )
  }
  const createdAt = getNow(options)
  const job: ProductListingDeliveryJob = {
    id,
    merchantPubkey,
    signedEvents,
    relayTargets,
    relayDelivery: signedEvents.flatMap((event) =>
      relayTargets.map(({ relayUrl }) => ({
        eventId: event.id,
        relayUrl,
        status: "pending" as const,
        attemptCount: 0,
      }))
    ),
    ...(companionDeletionJobId ? { companionDeletionJobId } : {}),
    ...(replacesRejectedListingJobId ? { replacesRejectedListingJobId } : {}),
    ...(prerequisiteShippingEventIds.length > 0
      ? { prerequisiteShippingEventIds }
      : {}),
    readyForDelivery:
      prerequisiteShippingEventIds.length > 0
        ? false
        : (input.readyForDelivery ?? companionDeletionJobId === undefined),
    state: "pending",
    deliveryAttemptCount: 0,
    nextRetryAt: createdAt,
    createdAt,
    updatedAt: createdAt,
  }

  return cloneJob(job)
}

function sameProductListingImmutableIntent(
  existing: ProductListingDeliveryJob,
  prepared: ProductListingDeliveryJob
): boolean {
  return (
    existing.merchantPubkey === prepared.merchantPubkey &&
    signedEventsMatch(existing.signedEvents, prepared.signedEvents) &&
    relayTargetsMatch(existing.relayTargets, prepared.relayTargets) &&
    existing.companionDeletionJobId === prepared.companionDeletionJobId &&
    existing.replacesRejectedListingJobId ===
      prepared.replacesRejectedListingJobId &&
    shippingPrerequisitesMatch(
      existing.prerequisiteShippingEventIds,
      prepared.prerequisiteShippingEventIds
    )
  )
}

/** Persist the exact signed family and immutable relay plan before delivery. */
export async function persistProductListingDelivery(
  input: PersistProductListingDeliveryInput,
  options: ProductListingDeliveryOptions = {}
): Promise<ProductListingDeliveryJob> {
  const job = prepareProductListingDeliveryJob(input, options)
  const repository = getRepository(options)
  let existing = await repository.get(job.id)
  if (!existing) {
    try {
      await repository.add(job)
      return cloneJob(job)
    } catch (error) {
      // Another route/tab may have won the same insert race.
      existing = await repository.get(job.id)
      if (!existing) throw error
    }
  }
  if (!sameProductListingImmutableIntent(existing, job)) {
    throw new Error(
      "A product listing delivery job already exists with a different immutable intent"
    )
  }
  return cloneJob(existing)
}

async function isCompanionDeletionDurable(
  eventId: string,
  listingJobId: string,
  options: ProductListingDeliveryOptions
): Promise<boolean> {
  if (options.isCompanionDeletionDurable) {
    return await options.isCompanionDeletionDurable(eventId, listingJobId)
  }
  const deletion = await getProductDeletionOutboxRow(eventId)
  return deletion?.companionListingJobId === listingJobId
}

async function shippingPrerequisiteEligibleRelays(
  job: ProductListingDeliveryJob,
  options: ProductListingDeliveryOptions
): Promise<Set<string>> {
  const eligible = new Set(job.relayTargets.map((target) => target.relayUrl))
  if ((job.prerequisiteShippingEventIds ?? []).length === 0) return eligible
  const intents = options.isShippingPrerequisiteAcknowledged
    ? []
    : await loadLocalProductWriteIntentRowsByListingJob(job)
  for (const eventId of job.prerequisiteShippingEventIds ?? []) {
    if (options.isShippingPrerequisiteAcknowledged) {
      for (const relayUrl of [...eligible]) {
        if (
          !(await options.isShippingPrerequisiteAcknowledged(
            eventId,
            job.id,
            relayUrl
          ))
        ) {
          eligible.delete(relayUrl)
        }
      }
      continue
    }
    const shipping = await getLocalProductShippingOutboxRow(eventId)
    if (
      !shipping ||
      shipping.signedEvent.id !== eventId ||
      shipping.merchantPubkey !== job.merchantPubkey ||
      !shippingPrerequisitesMatch(
        [...shipping.relayUrls].sort(),
        job.relayTargets.map((target) => target.relayUrl).sort()
      ) ||
      !intents.some(
        (intent) =>
          intent.merchantPubkey === job.merchantPubkey &&
          intent.shippingEventIds.includes(eventId)
      )
    ) {
      return new Set()
    }
    for (const relayUrl of [...eligible]) {
      if (!shipping.acknowledgedRelayUrls.includes(relayUrl)) {
        eligible.delete(relayUrl)
      }
    }
  }
  return eligible
}

/**
 * Make both halves of a mixed product mutation runnable only after the exact
 * companion deletion is durable and both local evidence writes have finished.
 */
export async function markProductListingDeliveryReady(
  id: string,
  options: ProductListingDeliveryOptions = {}
): Promise<ProductListingDeliveryJob> {
  const repository = getRepository(options)
  const stored = await repository.get(id)
  if (!stored) throw new Error("Product listing delivery job not found")
  if (!hasReplayEligibleEvent(stored)) {
    throw new Error("Superseded product delivery cannot be armed")
  }
  if (stored.replacesRejectedListingJobId) {
    throw new Error("Rejected listing recovery needs atomic lineage readiness")
  }
  if (stored.readyForDelivery !== false) return cloneJob(stored)
  if ((await shippingPrerequisiteEligibleRelays(stored, options)).size === 0) {
    throw new Error("Signed shipping prerequisite is not acknowledged")
  }
  const companionDeletionJobId = stored.companionDeletionJobId
  if (
    companionDeletionJobId &&
    !(await isCompanionDeletionDurable(companionDeletionJobId, id, options))
  ) {
    throw new Error("Companion product deletion is not durable")
  }
  return await repository.update(id, (current) => {
    if (
      current.companionDeletionJobId !== companionDeletionJobId ||
      !shippingPrerequisitesMatch(
        current.prerequisiteShippingEventIds,
        stored.prerequisiteShippingEventIds
      )
    ) {
      throw new Error("Product listing delivery intent is immutable")
    }
    if (!hasReplayEligibleEvent(current)) {
      throw new Error("Superseded product delivery cannot be armed")
    }
    if (current.readyForDelivery !== false) return current
    return { ...current, readyForDelivery: true, updatedAt: getNow(options) }
  })
}

async function markDeliveryRunStarted(
  repository: ProductListingOutboxRepository,
  id: string,
  timestamp: number,
  retryDelayMs: number
): Promise<ProductListingDeliveryJob> {
  return repository.update(id, (current) => {
    if (!hasReplayEligibleEvent(current)) return current
    return reconcileJob(
      {
        ...current,
        deliveryAttemptCount: current.deliveryAttemptCount + 1,
        lastAttemptAt: timestamp,
      },
      timestamp,
      retryDelayMs
    )
  })
}

async function markDeliveryAttemptStarted(
  repository: ProductListingOutboxRepository,
  id: string,
  event: SignedPublicNostrEvent,
  relayUrl: string,
  timestamp: number,
  options: ProductListingDeliveryOptions
): Promise<ProductListingDeliveryJob | null> {
  // Every repository goes through this check. Dexie's claim repeats it in
  // the same transaction as the claim.
  const readRevision =
    options.readCurrentListingRevision ?? readCurrentListingRevision
  if (!isCurrentProductWriteRevision(await readRevision(event), event))
    return null
  const eventId = event.id
  if (repository.claimReplayAttempt)
    return repository.claimReplayAttempt(id, eventId, relayUrl, timestamp)
  return repository.update(id, (current) => {
    if (!isProductListingEventReplayEligible(current, eventId)) return current
    return startedDeliveryAttempt(current, eventId, relayUrl, timestamp)
  })
}

async function markDeliveryOutcome(
  repository: ProductListingOutboxRepository,
  id: string,
  eventId: string,
  relayUrl: string,
  status: Exclude<ProductListingRelayDeliveryStatus, "pending">,
  timestamp: number,
  retryDelayMs: number
): Promise<ProductListingDeliveryJob> {
  return repository.update(id, (current) => {
    const relayDelivery = current.relayDelivery.map((delivery) => {
      if (delivery.eventId !== eventId || delivery.relayUrl !== relayUrl) {
        return delivery
      }
      // A durable ACK is the strongest outcome and must survive every stale
      // result. A later ACK may upgrade an earlier concurrent rejection, but
      // no timeout or rejection may erase an ACK.
      if (delivery.status === "acked") {
        return delivery
      }
      if (delivery.status === "rejected" && status !== "acked") {
        return delivery
      }
      return {
        ...delivery,
        status,
        ...(status === "acked" ? { acknowledgedAt: timestamp } : {}),
        ...(status === "rejected" ? { rejectedAt: timestamp } : {}),
        ...(status === "timed_out" ? { timedOutAt: timestamp } : {}),
      }
    })
    return reconcileJob({ ...current, relayDelivery }, timestamp, retryDelayMs)
  })
}

const repositoryDeliveryLocks = new WeakMap<
  ProductListingOutboxRepository,
  Map<string, Promise<ProductListingDeliveryJob>>
>()

function getDeliveryLocks(
  repository: ProductListingOutboxRepository
): Map<string, Promise<ProductListingDeliveryJob>> {
  const existing = repositoryDeliveryLocks.get(repository)
  if (existing) return existing

  const created = new Map<string, Promise<ProductListingDeliveryJob>>()
  repositoryDeliveryLocks.set(repository, created)
  return created
}

async function deliverProductListingJobUnlocked(
  id: string,
  publisher: ProductListingRelayPublisher,
  options: ProductListingDeliveryOptions
): Promise<ProductListingDeliveryJob> {
  const repository = getRepository(options)
  const retryDelayMs = getRetryDelayMs(options)
  const stored = await repository.get(id)
  if (!stored) throw new Error("Product listing delivery job not found")
  if (stored.state === "superseded_unpublished") return cloneJob(stored)
  if (stored.readyForDelivery === false) return cloneJob(stored)
  const shippingEligibleRelays = await shippingPrerequisiteEligibleRelays(
    stored,
    options
  )
  if (shippingEligibleRelays.size === 0) {
    throw new Error("Signed shipping prerequisite is not acknowledged")
  }
  assertSignedProductFamily(stored)

  const immutableSignedEvents = stored.signedEvents.map(cloneSignedEvent)
  const immutableRelayTargets = cloneRelayTargets(stored.relayTargets)
  // A live listing's missed pairs each wait out their own backoff.
  const runAt = getNow(options)
  const retryablePairs = openReplayPairs(stored).filter(
    (delivery) =>
      shippingEligibleRelays.has(delivery.relayUrl) &&
      (stored.state !== "delivered" ||
        relayPairRetryAt(delivery, retryDelayMs) <= runAt)
  )
  if (retryablePairs.length === 0) {
    return await repository.update(id, (current) =>
      reconcileJob(current, getNow(options), retryDelayMs)
    )
  }
  let deliveryRunStart: Promise<ProductListingDeliveryJob> | null = null
  const ensureDeliveryRunStarted = async () => {
    deliveryRunStart ??= markDeliveryRunStarted(
      repository,
      id,
      getNow(options),
      retryDelayMs
    )
    return await deliveryRunStart
  }
  await runWithConcurrency(
    retryablePairs,
    MAX_PAIR_DELIVERY_CONCURRENCY,
    async (pair) => {
      const event = immutableSignedEvents.find(
        (candidate) => candidate.id === pair.eventId
      )
      const target = immutableRelayTargets.find(
        (candidate) => candidate.relayUrl === pair.relayUrl
      )
      if (!event || !target) {
        throw new Error("Product listing delivery matrix is inconsistent")
      }
      if (
        !(await shippingPrerequisiteEligibleRelays(stored, options)).has(
          target.relayUrl
        )
      ) {
        return
      }

      const authenticatedPubkey = getCurrentAuthenticatedPubkey(options)
      const ownerSelectedRelayUrls = target.ownerSelected
        ? [target.relayUrl]
        : []
      const appRelayUrls = target.appRelay === true ? [target.relayUrl] : []
      const personalRelayUrls =
        target.personalRelay === true ? [target.relayUrl] : []
      const independentRelayUrls =
        target.independentRelay === true ? [target.relayUrl] : []
      const relayTarget = getProductListingDeliveryRelayTarget(
        target,
        stored.merchantPubkey
      )
      const eligibleTargets = await filterEligibleAccountRelayTargets({
        accountPubkey: stored.merchantPubkey,
        authenticatedPubkey,
        targets: [relayTarget],
        operation: "write",
        repository: options.accountNetworkLocalStateRepository,
        ownerRelayListEvidenceRepository:
          options.ownerRelayListEvidenceRepository,
      })
      const admittedTarget = eligibleTargets[0]
      if (!admittedTarget) return

      const current = await markDeliveryAttemptStarted(
        repository,
        id,
        event,
        target.relayUrl,
        getNow(options),
        options
      )
      if (!current) return
      if (
        !signedEventsMatch(current.signedEvents, immutableSignedEvents) ||
        !relayTargetsMatch(current.relayTargets, immutableRelayTargets) ||
        current.companionDeletionJobId !== stored.companionDeletionJobId ||
        !shippingPrerequisitesMatch(
          current.prerequisiteShippingEventIds,
          stored.prerequisiteShippingEventIds
        )
      ) {
        throw new Error("Product listing delivery intent is immutable")
      }
      const currentDelivery = current.relayDelivery.find(
        (delivery) =>
          delivery.eventId === event.id && delivery.relayUrl === target.relayUrl
      )
      if (
        !isProductListingEventReplayEligible(current, event.id) ||
        !currentDelivery ||
        !isRetryableStatus(currentDelivery.status)
      ) {
        return
      }
      const started = await ensureDeliveryRunStarted()
      if (!isProductListingEventReplayEligible(started, event.id)) return

      let outcome: ProductListingPublisherResult
      if (!isApprovedPersistedRelayTarget(target)) {
        outcome = { status: "rejected" }
      } else {
        try {
          outcome = await publisher({
            relayUrl: target.relayUrl,
            ownerSelected: target.ownerSelected,
            signedEvent: cloneSignedEvent(event),
            accountPubkey: stored.merchantPubkey,
            authenticatedPubkey,
            isAuthenticatedPubkeyCurrent: options.isAuthenticatedPubkeyCurrent,
            ownerSelectedRelayUrls,
            appRelayUrls,
            personalRelayUrls,
            independentRelayUrls,
            relayTarget: admittedTarget,
            accountNetworkLocalStateRepository:
              options.accountNetworkLocalStateRepository,
            ownerRelayListEvidenceRepository:
              options.ownerRelayListEvidenceRepository,
          })
        } catch {
          const stillEligible = await filterEligibleAccountRelayTargets({
            accountPubkey: stored.merchantPubkey,
            authenticatedPubkey: getCurrentAuthenticatedPubkey(options),
            targets: [relayTarget],
            operation: "write",
            repository: options.accountNetworkLocalStateRepository,
            ownerRelayListEvidenceRepository:
              options.ownerRelayListEvidenceRepository,
          })
          if (stillEligible.length === 0) return
          outcome = { status: "timed_out" }
        }
      }

      const status =
        outcome.status === "acked" ||
        outcome.status === "rejected" ||
        outcome.status === "timed_out"
          ? outcome.status
          : "timed_out"
      await markDeliveryOutcome(
        repository,
        id,
        event.id,
        target.relayUrl,
        status,
        getNow(options),
        retryDelayMs
      )
    }
  )

  const completed = await repository.get(id)
  if (!completed) throw new Error("Product listing delivery job not found")
  return cloneJob(completed)
}

/**
 * Deliver or retry one durable family. Only pending/time-out pairs are retried,
 * and every attempt reuses the exact signed bytes loaded from the outbox.
 */
export async function deliverProductListingJob(
  id: string,
  publisher: ProductListingRelayPublisher,
  options: ProductListingDeliveryOptions = {}
): Promise<ProductListingDeliveryJob> {
  const repository = getRepository(options)
  const locks = getDeliveryLocks(repository)
  const active = locks.get(id)
  if (active) return active

  const delivery = deliverProductListingJobUnlocked(id, publisher, {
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

export async function getProductListingDelivery(
  id: string,
  options: ProductListingDeliveryOptions = {}
): Promise<ProductListingDeliveryJob | undefined> {
  const job = await getRepository(options).get(id)
  return job ? cloneJob(job) : undefined
}

/**
 * Inspect terminal, no-common-ACK listing families after restart. These jobs
 * cannot be retried with their old relay plan; any recovery must explicitly
 * sign and stage a fresh job after the merchant repairs their current plan.
 * This is raw outbox history: callers must compare the signed family against
 * current local product evidence before offering recovery for an older job.
 */
export async function getRejectedProductListingDeliveries(
  merchantPubkey: string,
  options: ProductListingDeliveryOptions = {}
): Promise<ProductListingDeliveryJob[]> {
  const normalizedPubkey = requireMerchantPubkey(merchantPubkey)
  const repository = getRepository(options)
  if (!repository.listFailed) {
    throw new Error("Product listing outbox cannot inspect failed jobs")
  }
  const jobs = await repository.listFailed(normalizedPubkey)
  return jobs
    .filter(
      (job) =>
        job.merchantPubkey === normalizedPubkey &&
        hasReplayEligibleEvent(job) &&
        isTerminalRecoverableProductListingJob(job)
    )
    .sort(
      (left, right) =>
        left.createdAt - right.createdAt || left.id.localeCompare(right.id)
    )
    .map(cloneJob)
}

/**
 * A pending or partial job is due at its retry time. A live listing is due
 * only when a missed pair is past its backoff and its relay is still allowed:
 * a relay the account no longer writes to never makes the job due.
 */
async function isDueProductListingDelivery(
  job: ProductListingDeliveryJob,
  timestamp: number,
  options: ProductListingDeliveryOptions
): Promise<boolean> {
  if (job.state !== "delivered")
    return job.nextRetryAt === undefined || job.nextRetryAt <= timestamp
  const retryDelayMs = getRetryDelayMs(options)
  const dueRelayUrls = new Set(
    openReplayPairs(job)
      .filter((pair) => relayPairRetryAt(pair, retryDelayMs) <= timestamp)
      .map((pair) => pair.relayUrl)
  )
  if (dueRelayUrls.size === 0) return false
  const allowed = await filterEligibleAccountRelayTargets({
    accountPubkey: job.merchantPubkey,
    authenticatedPubkey: getCurrentAuthenticatedPubkey(options),
    targets: job.relayTargets
      .filter((target) => dueRelayUrls.has(target.relayUrl))
      .map((target) =>
        getProductListingDeliveryRelayTarget(target, job.merchantPubkey)
      ),
    operation: "write",
    repository: options.accountNetworkLocalStateRepository,
    ownerRelayListEvidenceRepository: options.ownerRelayListEvidenceRepository,
  })
  return allowed.length > 0
}

export async function getPendingProductListingDeliveries(
  options: ProductListingDeliveryOptions & { dueOnly?: boolean } = {}
): Promise<ProductListingDeliveryJob[]> {
  const timestamp = getNow(options)
  const jobs = (await getRepository(options).listUndelivered()).filter(
    (job) =>
      openReplayPairs(job).length > 0 &&
      isDeliveringState(job.state) &&
      job.readyForDelivery !== false
  )
  const due = options.dueOnly
    ? await Promise.all(
        jobs.map((job) => isDueProductListingDelivery(job, timestamp, options))
      )
    : null
  return jobs
    .filter((_, index) => !due || due[index])
    .sort(
      (left, right) =>
        left.createdAt - right.createdAt || left.id.localeCompare(right.id)
    )
    .map(cloneJob)
}

/** Load exact signed listing families staged locally but not yet armed for relay delivery. */
export async function getStagedProductListingDeliveries(
  options: ProductListingDeliveryOptions = {}
): Promise<ProductListingDeliveryJob[]> {
  const jobs = await getRepository(options).listUndelivered()
  return jobs
    .filter(
      (job) => job.readyForDelivery === false && hasReplayEligibleEvent(job)
    )
    .sort(
      (left, right) =>
        left.createdAt - right.createdAt || left.id.localeCompare(right.id)
    )
    .map(cloneJob)
}
