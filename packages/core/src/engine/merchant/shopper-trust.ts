import type { Filter } from "nostr-tools"
/**
 * Cache-first public evidence for the shopper on a selected incoming order.
 *
 * The module intentionally returns observations, never a score or verdict.
 * Relay results and cached projections are bounded evidence, not global truth.
 */

import type { CachedShopperTrustSnapshot } from "../../protocol/identity/model"
import type { ShopperTrustEvidenceCache } from "../ports/shopper-trust-evidence-cache"
import { dexieShopperTrustEvidenceCache as defaultCache } from "../../platform-web/storage-dexie/shopper-trust-snapshot-repository"
import { filterEligibleAccountRelayTargets } from "../account/account-network-local-state"
import {
  mergeRelayTargets,
  relayTargetsFromUrls,
  selectRelayTargets,
  type RelayTarget,
} from "../../protocol/network/relay-authority"
import { getFollowListPubkeySet } from "../../protocol/identity/follow-list"
import { EVENT_KINDS } from "../../protocol/kernel"
import {
  fetchSignedEventsFanoutDetailed,
  type PublicRelayReadOptions,
  type PublicRelayReadResult,
  verifySignedEvents,
} from "../../platform-web/relay/relay-reader"
import { readDurableAccountRelaySettingsPlanningSnapshot } from "../account/network-preferences"
import { getRelayLists } from "../runtime/relay-list"
import { planRelayReads } from "../runtime/relay-planner"
import {
  applyOwnerRelayTransportAuthority,
  getOwnerSelectedReadWriteRelayUrls,
} from "../runtime/relay-settings"
import type { SignedPublicNostrEvent } from "../../protocol/kernel"
import { normalizeHexPubkey } from "../../protocol/kernel/pubkey"
import {
  SHOPPER_TRUST_CACHE_FRESH_MS,
  SHOPPER_TRUST_DEGRADED_CACHE_RETRY_MS,
  type Nip56ReportType,
  type ShopperTrustCoverage,
  type ShopperTrustEvidence,
} from "../../protocol/identity/shopper-trust"
import {
  buildEvidence,
  cachedSnapshotNeedsShortRetry,
  coverageFromRead,
  emptyCoverage,
  evidenceToRow,
  mergeCoverage,
  networkSignal,
  preferBoundedCount,
  preferOldestEventTimestamp,
  rowToEvidence,
  snapshotId,
  unavailableSignal,
} from "../../protocol/identity/shopper-trust-evidence"
import {
  compareEventsNewestFirst,
  dedupeEventCandidates,
  eventTagsPubkey,
  isWithinFutureTolerance,
  latestEventsByAuthor,
  parseZapCandidate,
  reportType,
  reportWasDeleted,
  type ZapCandidate,
} from "../../protocol/identity/shopper-trust-events"
import { interleaveRelayGroups } from "../../protocol/identity/shopper-trust-relay-groups"

const CONTACT_LIST_LIMIT = 10
const FOLLOWER_CANDIDATE_LIMIT = 500
const FOLLOWER_CANDIDATE_CAP = 250
const ACCOUNT_ACTIVITY_LIMIT = 500
const ZAP_RECEIPT_LIMIT = 500
const REPORT_LIMIT = 500
const REPORTER_CAP = 250
const SHOPPER_TRUST_RELAY_CAP = 6
const AUTHOR_HINT_RELAY_CAP = 4
const AUTHOR_READ_RELAY_CAP = 8
const READ_TIMEOUT_MS = 5_000
const FALLBACK_EVENT_VERIFICATION_CAP = 512
const EMBEDDED_ZAP_REQUEST_VERIFICATION_CAP = 128
const ZAP_PARSE_YIELD_INTERVAL = 8

const ACCOUNT_ACTIVITY_KINDS = [
  EVENT_KINDS.PROFILE,
  1,
  EVENT_KINDS.CONTACT_LIST,
  6,
  7,
  EVENT_KINDS.ZAP_REQUEST,
  30_023,
] as const

type ShopperTrustFetchEvents = (
  filter: Filter,
  options?: PublicRelayReadOptions
) => Promise<PublicRelayReadResult>

type ShopperTrustResolveRelayLists = typeof getRelayLists

interface GetShopperTrustEvidenceOptions {
  cache?: ShopperTrustEvidenceCache | null
  fetchEvents?: ShopperTrustFetchEvents
  now?: () => number
  onProgress?: (snapshot: ShopperTrustEvidence) => void
  relayUrls?: string[]
  relayTargets?: readonly RelayTarget[]
  resolveRelayLists?: ShopperTrustResolveRelayLists
  /** Explicit signed-in account whose whole-relay exclusions gate final I/O. */
  authenticatedPubkey?: string | null
  accountNetworkLocalStateRepository?: PublicRelayReadOptions["accountNetworkLocalStateRepository"]
  ownerRelayListEvidenceRepository?: PublicRelayReadOptions["ownerRelayListEvidenceRepository"]
  /** Injectable durable owner-authority reader for deterministic tests. */
  readAccountRelaySettingsPlanningSnapshot?: typeof readDurableAccountRelaySettingsPlanningSnapshot
  /** Override the public fallback portion of the relay plan (test seam). */
  baseRelayUrls?: readonly string[]
  baseRelayTargets?: readonly RelayTarget[]
  /** Cancel obsolete reads when the selected order changes. */
  signal?: AbortSignal
  /** Live account authority, rechecked before final relay I/O and projection. */
  shouldContinue?: PublicRelayReadOptions["shouldContinue"]
  /** Bypass aggregate freshness for an explicit user or relay-scope refresh. */
  forceRefresh?: boolean
}

type ReadResult = {
  events: SignedPublicNostrEvent[]
  coverage: ShopperTrustCoverage
}

type ZapObservation = {
  count: number
  truncated: boolean
}

async function safeRead(
  fetchEvents: ShopperTrustFetchEvents,
  filter: Filter,
  relayUrls: string[],
  truncated = false,
  signal?: AbortSignal,
  shouldContinue?: () => boolean,
  relayTargets?: readonly RelayTarget[]
): Promise<ReadResult> {
  try {
    throwIfTrustAborted(signal, shouldContinue)
    const result = await fetchEvents(filter, {
      relayUrls,
      connectTimeoutMs: 2_000,
      fetchTimeoutMs: READ_TIMEOUT_MS,
      skipHealthFilter: true,
      signal,
      shouldContinue,
      relayTargets,
    })
    throwIfTrustAborted(signal, shouldContinue)
    const boundedResultEvents = result.events.slice(
      0,
      FALLBACK_EVENT_VERIFICATION_CAP
    )
    const verification = await verifySignedEvents(boundedResultEvents, {
      signal,
      maxEvents: FALLBACK_EVENT_VERIFICATION_CAP,
    })
    const verifiedEvents = dedupeEventCandidates(verification.events).sort(
      compareEventsNewestFirst
    )
    const limit =
      typeof filter.limit === "number" && filter.limit > 0 ? filter.limit : null
    const reachedLimit =
      limit !== null &&
      (verifiedEvents.length >= limit ||
        result.relays.some(({ eventCount }) => eventCount >= limit))

    return {
      events: limit === null ? verifiedEvents : verifiedEvents.slice(0, limit),
      coverage: coverageFromRead(
        result,
        relayUrls,
        truncated ||
          reachedLimit ||
          verification.truncated ||
          verification.events.length !== boundedResultEvents.length ||
          result.events.length > boundedResultEvents.length
      ),
    }
  } catch (error) {
    throwIfTrustAborted(signal, shouldContinue)
    if (signal?.aborted || isTrustAbortError(error)) throw error
    return {
      events: [],
      coverage: emptyCoverage(relayUrls.length),
    }
  }
}

function trustAbortError(): Error {
  const error = new Error("The operation was aborted.")
  error.name = "AbortError"
  return error
}

function throwIfTrustAborted(
  signal?: AbortSignal,
  shouldContinue?: () => boolean
): void {
  if (signal?.aborted || shouldContinue?.() === false) throw trustAbortError()
}

function isTrustAbortError(error: unknown): boolean {
  return (
    (error instanceof Error && error.name === "AbortError") ||
    (typeof DOMException !== "undefined" &&
      error instanceof DOMException &&
      error.name === "AbortError")
  )
}

async function countZaps(
  events: readonly SignedPublicNostrEvent[],
  expected: { direction: "sent" | "received"; shopperPubkey: string },
  nowSeconds: number,
  signal?: AbortSignal
): Promise<ZapObservation> {
  const boundedEvents = events.slice(0, EMBEDDED_ZAP_REQUEST_VERIFICATION_CAP)
  const candidates: ZapCandidate[] = []
  let parseTruncated = events.length > boundedEvents.length
  for (let index = 0; index < boundedEvents.length; index += 1) {
    throwIfTrustAborted(signal)
    const parsed = parseZapCandidate(boundedEvents[index], nowSeconds)
    if (parsed.candidate) candidates.push(parsed.candidate)
    if (parsed.truncated) parseTruncated = true
    if (
      index + 1 < boundedEvents.length &&
      (index + 1) % ZAP_PARSE_YIELD_INTERVAL === 0
    ) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
  }
  throwIfTrustAborted(signal)
  const uniqueRequests = [
    ...new Map(
      candidates.map((candidate) => [candidate.request.id, candidate.request])
    ).values(),
  ]
  const verification = await verifySignedEvents(uniqueRequests, {
    signal,
    maxEvents: EMBEDDED_ZAP_REQUEST_VERIFICATION_CAP,
  })
  const verifiedRequestIds = new Set(
    verification.events.map((event) => event.id)
  )
  const requestIds = new Set<string>()
  for (const parties of candidates) {
    if (!verifiedRequestIds.has(parties.requestId)) continue
    if (
      (expected.direction === "sent" &&
        parties.senderPubkey === expected.shopperPubkey) ||
      (expected.direction === "received" &&
        parties.recipientPubkey === expected.shopperPubkey)
    ) {
      requestIds.add(parties.requestId)
    }
  }
  return {
    count: requestIds.size,
    truncated: parseTruncated || verification.truncated,
  }
}

type ShopperTrustOwnerRelayAuthority = {
  settings: Awaited<
    ReturnType<typeof readDurableAccountRelaySettingsPlanningSnapshot>
  >["settings"]
  signedRelayListAuthoritative: boolean
  readRelayUrls: string[]
  writeRelayUrls: string[]
}

/** The signed-in account's relay settings; null on any failure, a signer change included. */
async function readShopperTrustOwnerRelayAuthority(
  accountPubkey: string | null,
  options: GetShopperTrustEvidenceOptions
): Promise<ShopperTrustOwnerRelayAuthority | null> {
  if (!accountPubkey) return null
  try {
    const snapshot = await (
      options.readAccountRelaySettingsPlanningSnapshot ??
      readDurableAccountRelaySettingsPlanningSnapshot
    )(accountPubkey)
    return {
      settings: snapshot.settings,
      signedRelayListAuthoritative: snapshot.signedRelayListAuthoritative,
      ...getOwnerSelectedReadWriteRelayUrls(snapshot.settings),
    }
  } catch {
    return null
  }
}

async function resolveRelayUrls(
  merchantPubkey: string,
  shopperPubkey: string,
  resolveRelayLists: ShopperTrustResolveRelayLists,
  baseRelayUrlsOverride?: readonly string[],
  baseRelayTargetsOverride?: readonly RelayTarget[],
  accountPubkey?: string | null,
  ownerRelayAuthority?: ShopperTrustOwnerRelayAuthority | null,
  accountNetworkLocalStateRepository?: PublicRelayReadOptions["accountNetworkLocalStateRepository"],
  ownerRelayListEvidenceRepository?: PublicRelayReadOptions["ownerRelayListEvidenceRepository"],
  signal?: AbortSignal,
  shouldContinue?: () => boolean
): Promise<{
  relayUrls: string[]
  relayTargets: RelayTarget[]
  appRelayUrls: string[]
  personalRelayUrls: string[]
  independentRelayUrls: string[]
  completeRelayHints: boolean
}> {
  let relayLists = new Map()
  let lookupFailed = false
  const relayListReadPlan = planRelayReads({
    intent: "relay_lists",
    authenticatedPubkey: accountPubkey,
    ownerSelectedRelayUrls: ownerRelayAuthority?.readRelayUrls,
    settings: ownerRelayAuthority?.settings,
    signedRelayListAuthoritative:
      ownerRelayAuthority?.signedRelayListAuthoritative,
  })
  try {
    relayLists = await resolveRelayLists([merchantPubkey, shopperPubkey], {
      relayUrls: relayListReadPlan.candidateRelayUrls,
      relayTargets: relayListReadPlan.relayTargets,
      maxRelayAttempts: relayListReadPlan.maxRelayAttempts,
      accountPubkey,
      authenticatedPubkey: accountPubkey,
      ownerSelectedRelayUrls: relayListReadPlan.ownerSelectedRelayUrls,
      appRelayUrls: relayListReadPlan.appRelayUrls,
      personalRelayUrls: relayListReadPlan.personalRelayUrls,
      independentRelayUrls: relayListReadPlan.independentRelayUrls,
      accountNetworkLocalStateRepository,
      signal,
      shouldContinue,
    })
  } catch (error) {
    throwIfTrustAborted(signal, shouldContinue)
    if (signal?.aborted || isTrustAbortError(error)) throw error
    lookupFailed = true
    // Cached NIP-65 hints improve coverage but are not required to plan.
  }

  const basePlan = baseRelayUrlsOverride
    ? null
    : planRelayReads({
        intent: "shopper_trust",
        authenticatedPubkey: accountPubkey,
        ownerSelectedRelayUrls: ownerRelayAuthority?.readRelayUrls,
        maxRelays: SHOPPER_TRUST_RELAY_CAP,
        settings: ownerRelayAuthority?.settings,
        signedRelayListAuthoritative:
          ownerRelayAuthority?.signedRelayListAuthoritative,
      })
  const baseRelayUrls =
    baseRelayUrlsOverride ?? basePlan?.candidateRelayUrls ?? []
  const merchantRelays = relayLists.get(merchantPubkey)
  const shopperRelays = relayLists.get(shopperPubkey)
  const shopperWriteRelayUrls = applyOwnerRelayTransportAuthority(
    shopperRelays?.writeRelayUrls ?? [],
    accountPubkey === shopperPubkey
      ? (ownerRelayAuthority?.writeRelayUrls ?? [])
      : []
  )
  const shopperReadRelayUrls = applyOwnerRelayTransportAuthority(
    shopperRelays?.readRelayUrls ?? [],
    accountPubkey === shopperPubkey
      ? (ownerRelayAuthority?.readRelayUrls ?? [])
      : []
  )
  const merchantWriteRelayUrls = applyOwnerRelayTransportAuthority(
    merchantRelays?.writeRelayUrls ?? [],
    accountPubkey === merchantPubkey
      ? (ownerRelayAuthority?.writeRelayUrls ?? [])
      : []
  )
  const requiredRelayHints = [merchantRelays, shopperRelays]
  const hasRequiredRelayHints =
    merchantWriteRelayUrls.length > 0 &&
    shopperWriteRelayUrls.length > 0 &&
    shopperReadRelayUrls.length > 0

  // Keep the cap fair across the shopper outbox/inbox, merchant outbox, and
  // public fallback. A long merchant relay list must not crowd every shopper
  // or public relay out of the plan.
  const ownerSelectedRelayUrls = [
    ...(ownerRelayAuthority?.readRelayUrls ?? []),
    ...(accountPubkey === merchantPubkey || accountPubkey === shopperPubkey
      ? (ownerRelayAuthority?.writeRelayUrls ?? [])
      : []),
  ]
  const candidateRelayUrls = applyOwnerRelayTransportAuthority(
    interleaveRelayGroups(
      [
        shopperWriteRelayUrls,
        shopperReadRelayUrls,
        merchantWriteRelayUrls,
        baseRelayUrls,
      ],
      Number.MAX_SAFE_INTEGER
    ),
    ownerSelectedRelayUrls
  )
  const remoteRelayHintUrls = new Set([
    ...(merchantPubkey === accountPubkey ? [] : merchantWriteRelayUrls),
    ...(shopperPubkey === accountPubkey
      ? []
      : [...shopperWriteRelayUrls, ...shopperReadRelayUrls]),
    ...(basePlan?.independentRelayUrls ?? []),
  ])
  const mergedCandidateTargets = mergeRelayTargets(
    basePlan?.relayTargets ?? [],
    baseRelayTargetsOverride ?? [],
    relayTargetsFromUrls(
      merchantPubkey === accountPubkey ? [] : merchantWriteRelayUrls,
      {
        kind: "remote_nip65",
        operation: "read",
        pubkey: merchantPubkey,
      }
    ),
    relayTargetsFromUrls(
      shopperPubkey === accountPubkey
        ? []
        : [...shopperWriteRelayUrls, ...shopperReadRelayUrls],
      {
        kind: "remote_nip65",
        operation: "read",
        pubkey: shopperPubkey,
      }
    ),
    relayTargetsFromUrls(ownerRelayAuthority?.readRelayUrls ?? [], {
      kind: "owner_nip65",
      operation: "read",
      ownerPubkey: accountPubkey ?? "",
      selection: "read",
    }),
    relayTargetsFromUrls(ownerRelayAuthority?.writeRelayUrls ?? [], {
      kind: "owner_nip65",
      operation: "read",
      ownerPubkey: accountPubkey ?? "",
      selection: "write",
    })
  )
  const candidateTargets = selectRelayTargets(
    mergedCandidateTargets,
    candidateRelayUrls
  )
  const admittedRelayUrls = accountPubkey
    ? (
        await filterEligibleAccountRelayTargets({
          accountPubkey,
          authenticatedPubkey: accountPubkey,
          targets: candidateTargets,
          operation: "read",
          repository: accountNetworkLocalStateRepository,
          ownerRelayListEvidenceRepository,
        })
      ).map((target) => target.url)
    : candidateRelayUrls
  const relayUrls = admittedRelayUrls.slice(0, SHOPPER_TRUST_RELAY_CAP)
  const relayUrlSet = new Set(relayUrls)
  return {
    relayUrls,
    relayTargets: candidateTargets.filter((target) =>
      relayUrlSet.has(target.url)
    ),
    appRelayUrls:
      basePlan?.appRelayUrls?.filter((relayUrl) => relayUrlSet.has(relayUrl)) ??
      [],
    personalRelayUrls:
      basePlan?.personalRelayUrls?.filter((relayUrl) =>
        relayUrlSet.has(relayUrl)
      ) ?? [],
    independentRelayUrls: relayUrls.filter((relayUrl) =>
      remoteRelayHintUrls.has(relayUrl)
    ),
    completeRelayHints:
      !lookupFailed &&
      hasRequiredRelayHints &&
      requiredRelayHints.every(
        (list) =>
          list?.lookupState === "network" || list?.lookupState === "fresh-cache"
      ),
  }
}

async function resolveAuthorReadRelayPlan(
  authors: readonly string[],
  fallbackRelayUrls: readonly string[],
  fallbackRelayTargets: readonly RelayTarget[],
  fallbackAppRelayUrls: readonly string[],
  fallbackPersonalRelayUrls: readonly string[],
  fallbackIndependentRelayUrls: readonly string[],
  resolveRelayLists: ShopperTrustResolveRelayLists,
  accountPubkey?: string | null,
  ownerRelayAuthority?: ShopperTrustOwnerRelayAuthority | null,
  accountNetworkLocalStateRepository?: PublicRelayReadOptions["accountNetworkLocalStateRepository"],
  signal?: AbortSignal,
  shouldContinue?: () => boolean
): Promise<{
  relayUrls: string[]
  relayTargets: RelayTarget[]
  independentRelayUrls: string[]
  completeAuthorHints: boolean
}> {
  if (authors.length === 0) {
    return {
      relayUrls: [...fallbackRelayUrls],
      relayTargets: mergeRelayTargets(fallbackRelayTargets),
      independentRelayUrls: [...fallbackIndependentRelayUrls],
      completeAuthorHints: true,
    }
  }

  let relayLists = new Map<
    string,
    { writeRelayUrls: string[]; lookupState?: string }
  >()
  let lookupFailed = false
  try {
    relayLists = await resolveRelayLists(authors, {
      relayUrls: fallbackRelayUrls,
      relayTargets: fallbackRelayTargets,
      accountPubkey,
      authenticatedPubkey: accountPubkey,
      ownerSelectedRelayUrls: ownerRelayAuthority?.readRelayUrls,
      appRelayUrls: fallbackAppRelayUrls,
      personalRelayUrls: fallbackPersonalRelayUrls,
      independentRelayUrls: fallbackIndependentRelayUrls,
      accountNetworkLocalStateRepository,
      signal,
      shouldContinue,
    })
  } catch (error) {
    throwIfTrustAborted(signal, shouldContinue)
    if (signal?.aborted || isTrustAbortError(error)) throw error
    lookupFailed = true
    // Missing NIP-65 data degrades the observation to the bounded fallback.
  }

  const ownerSelectedRelayUrls = [
    ...(ownerRelayAuthority?.readRelayUrls ?? []),
    ...(accountPubkey && authors.includes(accountPubkey)
      ? (ownerRelayAuthority?.writeRelayUrls ?? [])
      : []),
  ]
  const authorHintGroups = authors.map((author) =>
    applyOwnerRelayTransportAuthority(
      relayLists.get(author)?.writeRelayUrls ?? [],
      author === accountPubkey ? ownerSelectedRelayUrls : []
    )
  )
  const selectedHints = interleaveRelayGroups(
    authorHintGroups,
    AUTHOR_HINT_RELAY_CAP
  )
  const selectedHintSet = new Set(selectedHints)
  const completeAuthorHints =
    !lookupFailed &&
    authors.every((author, index) => {
      const list = relayLists.get(author)
      const relayUrls = authorHintGroups[index] ?? []
      return (
        list?.lookupState !== "stale-cache" &&
        relayUrls.length > 0 &&
        relayUrls.some((relayUrl) => selectedHintSet.has(relayUrl))
      )
    })

  const relayUrls = applyOwnerRelayTransportAuthority(
    interleaveRelayGroups(
      [selectedHints, fallbackRelayUrls],
      AUTHOR_READ_RELAY_CAP
    ),
    ownerSelectedRelayUrls
  )
  const independentRelaySet = new Set([
    ...fallbackIndependentRelayUrls,
    ...authors.flatMap((author, index) =>
      author === accountPubkey ? [] : (authorHintGroups[index] ?? [])
    ),
  ])
  return {
    relayUrls,
    relayTargets: mergeRelayTargets(
      fallbackRelayTargets,
      ...authors.map((author, index) =>
        relayTargetsFromUrls(
          authorHintGroups[index] ?? [],
          author === accountPubkey
            ? {
                kind: "owner_nip65",
                operation: "read",
                ownerPubkey: author,
                selection: "write",
              }
            : { kind: "remote_nip65", operation: "read", pubkey: author }
        )
      )
    ).filter((target) => relayUrls.includes(target.url)),
    independentRelayUrls: relayUrls.filter((relayUrl) =>
      independentRelaySet.has(relayUrl)
    ),
    completeAuthorHints,
  }
}

async function loadCached(
  cache: ShopperTrustEvidenceCache | null,
  id: string
): Promise<CachedShopperTrustSnapshot | undefined> {
  try {
    return await cache?.get(id)
  } catch {
    return undefined
  }
}

async function persistCached(
  cache: ShopperTrustEvidenceCache | null,
  row: CachedShopperTrustSnapshot
): Promise<void> {
  try {
    await cache?.put(row)
  } catch {
    // Public evidence cache is a performance hint, never a source of truth.
  }
}

export async function getShopperTrustEvidence(
  input: {
    merchantPubkey: string
    shopperPubkey: string
  },
  options: GetShopperTrustEvidenceOptions = {}
): Promise<ShopperTrustEvidence> {
  const signal = options.signal
  const shouldContinue = options.shouldContinue
  throwIfTrustAborted(signal, shouldContinue)
  const merchantPubkey = normalizeHexPubkey(input.merchantPubkey)
  const shopperPubkey = normalizeHexPubkey(input.shopperPubkey)
  if (!merchantPubkey || !shopperPubkey) {
    throw new Error("Shopper trust evidence requires valid public keys.")
  }
  const accountPubkey = options.authenticatedPubkey
    ? normalizeHexPubkey(options.authenticatedPubkey)
    : null
  const ownerRelayAuthority = await readShopperTrustOwnerRelayAuthority(
    accountPubkey,
    options
  )
  throwIfTrustAborted(signal, shouldContinue)
  const initialOwnerSelectedRelayUrls = [
    ...(ownerRelayAuthority?.readRelayUrls ?? []),
    ...(accountPubkey === merchantPubkey || accountPubkey === shopperPubkey
      ? (ownerRelayAuthority?.writeRelayUrls ?? [])
      : []),
  ]

  const now = options.now?.() ?? Date.now()
  const nowSeconds = Math.floor(now / 1_000)
  const id = snapshotId(merchantPubkey, shopperPubkey)
  const cache = options.cache === undefined ? defaultCache() : options.cache
  const cachedRow = await loadCached(cache, id)
  throwIfTrustAborted(signal, shouldContinue)
  const cacheTtl =
    cachedRow && cachedSnapshotNeedsShortRetry(cachedRow)
      ? SHOPPER_TRUST_DEGRADED_CACHE_RETRY_MS
      : SHOPPER_TRUST_CACHE_FRESH_MS
  const cacheIsFresh = !!cachedRow && now - cachedRow.cachedAt <= cacheTtl
  const cachedEvidence = cachedRow
    ? rowToEvidence(cachedRow, !cacheIsFresh)
    : undefined

  if (cachedEvidence) {
    throwIfTrustAborted(signal, shouldContinue)
    options.onProgress?.(cachedEvidence)
  }
  if (cacheIsFresh && cachedEvidence && !options.forceRefresh) {
    return cachedEvidence
  }

  const resolveRelayLists = options.resolveRelayLists ?? getRelayLists
  const initialRelayPlan = options.relayUrls
    ? {
        relayUrls: applyOwnerRelayTransportAuthority(
          options.relayUrls,
          initialOwnerSelectedRelayUrls
        ),
        relayTargets: mergeRelayTargets(options.relayTargets ?? []),
        appRelayUrls: [],
        personalRelayUrls: [],
        independentRelayUrls: [],
        completeRelayHints: true,
      }
    : await resolveRelayUrls(
        merchantPubkey,
        shopperPubkey,
        resolveRelayLists,
        options.baseRelayUrls,
        options.baseRelayTargets,
        accountPubkey,
        ownerRelayAuthority,
        options.accountNetworkLocalStateRepository,
        options.ownerRelayListEvidenceRepository,
        signal,
        shouldContinue
      )
  const { relayUrls } = initialRelayPlan
  throwIfTrustAborted(signal, shouldContinue)
  const baseFetchEvents = options.fetchEvents ?? fetchSignedEventsFanoutDetailed
  const fetchEvents: ShopperTrustFetchEvents = async (
    filter,
    readOptions = {}
  ) => {
    const filterAuthors = new Set(
      (filter.authors ?? []).map((pubkey) => pubkey.toLowerCase())
    )
    const ownerSelectedRelayUrls = [
      ...(ownerRelayAuthority?.readRelayUrls ?? []),
      ...(accountPubkey && filterAuthors.has(accountPubkey)
        ? (ownerRelayAuthority?.writeRelayUrls ?? [])
        : []),
    ]
    const relayUrls = applyOwnerRelayTransportAuthority(
      readOptions.relayUrls ?? [],
      ownerSelectedRelayUrls
    )
    const executableRelaySet = new Set(relayUrls)
    throwIfTrustAborted(readOptions.signal ?? signal, shouldContinue)
    return await baseFetchEvents(filter, {
      ...readOptions,
      relayUrls,
      relayTargets: mergeRelayTargets(
        initialRelayPlan.relayTargets,
        readOptions.relayTargets ?? []
      ).filter((target) => executableRelaySet.has(target.url)),
      accountPubkey,
      authenticatedPubkey: accountPubkey,
      accountNetworkLocalStateRepository:
        options.accountNetworkLocalStateRepository,
      ownerRelayListEvidenceRepository:
        options.ownerRelayListEvidenceRepository,
      shouldContinue: readOptions.shouldContinue ?? shouldContinue,
    })
  }

  if (relayUrls.length === 0) {
    if (cachedEvidence) return cachedEvidence
    const coverage = emptyCoverage()
    return buildEvidence({
      merchantPubkey,
      shopperPubkey,
      oldestEvent: unavailableSignal(coverage),
      followersObserved: unavailableSignal(coverage),
      followsInCommon: unavailableSignal(coverage),
      zapsSent: unavailableSignal(coverage),
      zapsReceived: unavailableSignal(coverage),
      reportsFromNetwork: unavailableSignal(coverage),
    })
  }

  const [
    contactsRead,
    activityRead,
    followerCandidatesRead,
    zapsReceivedRead,
    zapsSentRead,
  ] = await Promise.all([
    safeRead(
      fetchEvents,
      {
        kinds: [EVENT_KINDS.CONTACT_LIST],
        authors: [merchantPubkey, shopperPubkey],
        limit: CONTACT_LIST_LIMIT,
      },
      relayUrls,
      !initialRelayPlan.completeRelayHints,
      signal,
      shouldContinue
    ),
    safeRead(
      fetchEvents,
      {
        kinds: [...ACCOUNT_ACTIVITY_KINDS],
        authors: [shopperPubkey],
        limit: ACCOUNT_ACTIVITY_LIMIT,
      },
      relayUrls,
      !initialRelayPlan.completeRelayHints,
      signal,
      shouldContinue
    ),
    safeRead(
      fetchEvents,
      {
        kinds: [EVENT_KINDS.CONTACT_LIST],
        "#p": [shopperPubkey],
        limit: FOLLOWER_CANDIDATE_LIMIT,
      },
      relayUrls,
      !initialRelayPlan.completeRelayHints,
      signal,
      shouldContinue
    ),
    safeRead(
      fetchEvents,
      {
        kinds: [EVENT_KINDS.ZAP_RECEIPT],
        "#p": [shopperPubkey],
        limit: ZAP_RECEIPT_LIMIT,
      },
      relayUrls,
      !initialRelayPlan.completeRelayHints,
      signal,
      shouldContinue
    ),
    safeRead(
      fetchEvents,
      {
        kinds: [EVENT_KINDS.ZAP_RECEIPT],
        "#P": [shopperPubkey],
        limit: ZAP_RECEIPT_LIMIT,
      },
      relayUrls,
      !initialRelayPlan.completeRelayHints,
      signal,
      shouldContinue
    ),
  ])
  throwIfTrustAborted(signal, shouldContinue)

  const contactEvents = contactsRead.events.filter(
    (event) =>
      event.kind === EVENT_KINDS.CONTACT_LIST &&
      (event.pubkey === merchantPubkey || event.pubkey === shopperPubkey) &&
      isWithinFutureTolerance(event, nowSeconds)
  )
  const latestContacts = latestEventsByAuthor(contactEvents)
  const merchantContacts = latestContacts.get(merchantPubkey)
  const shopperContacts = latestContacts.get(shopperPubkey)
  const merchantFollows = getFollowListPubkeySet(merchantContacts)
  const shopperFollows = getFollowListPubkeySet(shopperContacts)
  let followsInCommonCount = 0
  for (const followedPubkey of merchantFollows) {
    if (shopperFollows.has(followedPubkey)) followsInCommonCount += 1
  }

  const candidatePubkeys = Array.from(
    new Set(
      followerCandidatesRead.events
        .filter(
          (event) =>
            event.kind === EVENT_KINDS.CONTACT_LIST &&
            event.pubkey !== shopperPubkey &&
            isWithinFutureTolerance(event, nowSeconds) &&
            eventTagsPubkey(event, shopperPubkey)
        )
        .map((event) => event.pubkey)
    )
  )
    .sort()
    .slice(0, FOLLOWER_CANDIDATE_CAP)
  const followerCandidatesTruncated =
    candidatePubkeys.length >= FOLLOWER_CANDIDATE_CAP ||
    followerCandidatesRead.events.length >= FOLLOWER_CANDIDATE_LIMIT
  const followerRelayPlan =
    candidatePubkeys.length === 0
      ? null
      : options.relayUrls
        ? {
            relayUrls,
            relayTargets: initialRelayPlan.relayTargets,
            independentRelayUrls: [],
            completeAuthorHints: false,
          }
        : await resolveAuthorReadRelayPlan(
            candidatePubkeys,
            relayUrls,
            initialRelayPlan.relayTargets,
            initialRelayPlan.appRelayUrls,
            initialRelayPlan.personalRelayUrls,
            initialRelayPlan.independentRelayUrls,
            resolveRelayLists,
            accountPubkey,
            ownerRelayAuthority,
            options.accountNetworkLocalStateRepository,
            signal,
            shouldContinue
          )
  throwIfTrustAborted(signal, shouldContinue)
  const confirmedFollowersRead = !followerRelayPlan
    ? null
    : await safeRead(
        fetchEvents,
        {
          kinds: [EVENT_KINDS.CONTACT_LIST],
          authors: candidatePubkeys,
          limit: Math.max(10, candidatePubkeys.length * 3),
        },
        followerRelayPlan.relayUrls,
        followerCandidatesTruncated || !followerRelayPlan.completeAuthorHints,
        signal,
        shouldContinue,
        followerRelayPlan.relayTargets
      )
  throwIfTrustAborted(signal, shouldContinue)
  const followerCoverage = confirmedFollowersRead
    ? mergeCoverage(
        [followerCandidatesRead.coverage, confirmedFollowersRead.coverage],
        followerCandidatesTruncated || !followerRelayPlan?.completeAuthorHints
      )
    : {
        ...followerCandidatesRead.coverage,
        truncated:
          followerCandidatesRead.coverage.truncated ||
          followerCandidatesTruncated,
      }
  const confirmedLatest = confirmedFollowersRead
    ? latestEventsByAuthor(
        confirmedFollowersRead.events.filter(
          (event) =>
            event.kind === EVENT_KINDS.CONTACT_LIST &&
            candidatePubkeys.includes(event.pubkey) &&
            isWithinFutureTolerance(event, nowSeconds)
        )
      )
    : new Map<string, SignedPublicNostrEvent>()
  const followerCount =
    candidatePubkeys.length === 0
      ? 0
      : candidatePubkeys.filter((pubkey) => {
          const latest = confirmedLatest.get(pubkey)
          return !!latest && eventTagsPubkey(latest, shopperPubkey)
        }).length

  const publicActivity = activityRead.events.filter(
    (event) =>
      event.pubkey === shopperPubkey &&
      isWithinFutureTolerance(event, nowSeconds)
  )
  const oldestEventTimestamp =
    publicActivity.length > 0
      ? Math.min(...publicActivity.map((event) => event.created_at))
      : null

  const fullReporterPubkeys = Array.from(
    new Set([merchantPubkey, ...merchantFollows])
  )
  const reporterPubkeys = fullReporterPubkeys
    .sort((left, right) => {
      if (left === merchantPubkey) return -1
      if (right === merchantPubkey) return 1
      return left.localeCompare(right)
    })
    .slice(0, REPORTER_CAP)
  const reportersTruncated = fullReporterPubkeys.length > REPORTER_CAP
  const reportRelayPlan =
    contactsRead.coverage.responsiveRelays === 0
      ? null
      : options.relayUrls
        ? {
            relayUrls,
            relayTargets: initialRelayPlan.relayTargets,
            independentRelayUrls: [],
            completeAuthorHints: false,
          }
        : await resolveAuthorReadRelayPlan(
            reporterPubkeys,
            relayUrls,
            initialRelayPlan.relayTargets,
            initialRelayPlan.appRelayUrls,
            initialRelayPlan.personalRelayUrls,
            initialRelayPlan.independentRelayUrls,
            resolveRelayLists,
            accountPubkey,
            ownerRelayAuthority,
            options.accountNetworkLocalStateRepository,
            signal,
            shouldContinue
          )
  throwIfTrustAborted(signal, shouldContinue)
  const reportsRead = !reportRelayPlan
    ? null
    : await safeRead(
        fetchEvents,
        {
          kinds: [EVENT_KINDS.REPORT],
          "#p": [shopperPubkey],
          limit: REPORT_LIMIT,
        },
        reportRelayPlan.relayUrls,
        reportersTruncated || !reportRelayPlan.completeAuthorHints,
        signal,
        shouldContinue,
        reportRelayPlan.relayTargets
      )
  throwIfTrustAborted(signal, shouldContinue)
  const eligibleReports = (reportsRead?.events ?? []).filter(
    (event) =>
      event.kind === EVENT_KINDS.REPORT &&
      reporterPubkeys.includes(event.pubkey) &&
      isWithinFutureTolerance(event, nowSeconds) &&
      event.tags.some(
        ([name, pubkey]) => name === "p" && pubkey === shopperPubkey
      )
  )
  const reportDeletionAuthors = Array.from(
    new Set(eligibleReports.map((event) => event.pubkey))
  )
  const reportDeletionRelayPlan =
    eligibleReports.length === 0
      ? null
      : options.relayUrls
        ? {
            relayUrls,
            relayTargets: initialRelayPlan.relayTargets,
            independentRelayUrls: [],
            completeAuthorHints: false,
          }
        : await resolveAuthorReadRelayPlan(
            reportDeletionAuthors,
            relayUrls,
            initialRelayPlan.relayTargets,
            initialRelayPlan.appRelayUrls,
            initialRelayPlan.personalRelayUrls,
            initialRelayPlan.independentRelayUrls,
            resolveRelayLists,
            accountPubkey,
            ownerRelayAuthority,
            options.accountNetworkLocalStateRepository,
            signal,
            shouldContinue
          )
  throwIfTrustAborted(signal, shouldContinue)
  const reportDeletionsRead = !reportDeletionRelayPlan
    ? null
    : await safeRead(
        fetchEvents,
        {
          kinds: [EVENT_KINDS.DELETION],
          "#e": eligibleReports.map((event) => event.id),
          limit: REPORT_LIMIT,
        },
        reportDeletionRelayPlan.relayUrls,
        !reportDeletionRelayPlan.completeAuthorHints,
        signal,
        shouldContinue,
        reportDeletionRelayPlan.relayTargets
      )
  throwIfTrustAborted(signal, shouldContinue)
  const visibleReports = eligibleReports.filter(
    (report) =>
      !reportWasDeleted(
        report,
        (reportDeletionsRead?.events ?? []).filter((event) =>
          isWithinFutureTolerance(event, nowSeconds)
        )
      )
  )
  const typedReports = visibleReports.flatMap((report) => {
    const type = reportType(report, shopperPubkey)
    return type ? [{ report, type }] : []
  })
  const reportCounts: Partial<Record<Nip56ReportType, number>> = {}
  for (const { type } of typedReports) {
    reportCounts[type] = (reportCounts[type] ?? 0) + 1
  }
  const reportCoverage = reportsRead
    ? mergeCoverage(
        [
          contactsRead.coverage,
          reportsRead.coverage,
          ...(reportDeletionsRead ? [reportDeletionsRead.coverage] : []),
        ],
        reportersTruncated || reportsRead.events.length >= REPORT_LIMIT
      )
    : contactsRead.coverage
  const [zapsSentObservation, zapsReceivedObservation] = await Promise.all([
    countZaps(
      zapsSentRead.events,
      { direction: "sent", shopperPubkey },
      nowSeconds,
      signal
    ),
    countZaps(
      zapsReceivedRead.events,
      { direction: "received", shopperPubkey },
      nowSeconds,
      signal
    ),
  ])
  throwIfTrustAborted(signal, shouldContinue)

  const networkOldestEvent = networkSignal(
    { timestamp: oldestEventTimestamp },
    activityRead.coverage,
    now
  )
  const networkFollowers = networkSignal(
    { count: followerCount },
    followerCoverage,
    now
  )
  const networkCommon = networkSignal(
    { count: followsInCommonCount },
    contactsRead.coverage,
    now
  )
  const networkZapsSent = networkSignal(
    { count: zapsSentObservation.count },
    {
      ...zapsSentRead.coverage,
      // NIP-57's P tag is optional, so sender discovery is inherently
      // incomplete even when every planned relay responds.
      completeForPlan: false,
      truncated:
        zapsSentRead.events.length >= ZAP_RECEIPT_LIMIT ||
        zapsSentObservation.truncated,
    },
    now
  )
  const networkZapsReceived = networkSignal(
    { count: zapsReceivedObservation.count },
    {
      ...zapsReceivedRead.coverage,
      // These counts intentionally stop short of historical LNURL-provider
      // authority claims. They represent signed request observations embedded
      // in invoice-bound events, not verified payments.
      completeForPlan: false,
      truncated:
        zapsReceivedRead.events.length >= ZAP_RECEIPT_LIMIT ||
        zapsReceivedObservation.truncated,
    },
    now
  )
  const networkReports = reportsRead
    ? networkSignal(
        {
          count: typedReports.length,
          reporterCount: new Set(
            typedReports.map(({ report }) => report.pubkey)
          ).size,
          byType: reportCounts,
        },
        reportCoverage,
        now
      )
    : unavailableSignal<{
        count: number
        reporterCount: number
        byType: Partial<Record<Nip56ReportType, number>>
      }>(reportCoverage)

  const evidence = buildEvidence({
    merchantPubkey,
    shopperPubkey,
    oldestEvent: preferOldestEventTimestamp(
      networkOldestEvent,
      cachedEvidence?.oldestEvent
    ),
    followersObserved: preferBoundedCount(
      networkFollowers,
      cachedEvidence?.followersObserved,
      ({ count }) => count
    ),
    followsInCommon: preferBoundedCount(
      networkCommon,
      cachedEvidence?.followsInCommon,
      ({ count }) => count
    ),
    zapsSent: preferBoundedCount(
      networkZapsSent,
      cachedEvidence?.zapsSent,
      ({ count }) => count
    ),
    zapsReceived: preferBoundedCount(
      networkZapsReceived,
      cachedEvidence?.zapsReceived,
      ({ count }) => count
    ),
    reportsFromNetwork: preferBoundedCount(
      networkReports,
      cachedEvidence?.reportsFromNetwork,
      ({ count }) => count
    ),
    refreshedAt: now,
  })

  const hasNetworkObservation = [
    networkOldestEvent,
    networkFollowers,
    networkCommon,
    networkZapsSent,
    networkZapsReceived,
    networkReports,
  ].some(({ source }) => source === "network")
  if (hasNetworkObservation) {
    throwIfTrustAborted(signal, shouldContinue)
    await persistCached(cache, evidenceToRow(evidence, now))
    throwIfTrustAborted(signal, shouldContinue)
  }

  throwIfTrustAborted(signal, shouldContinue)
  return evidence
}
