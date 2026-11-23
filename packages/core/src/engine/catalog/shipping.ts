import type { ShippingOptionEventDraft } from "../../protocol/shipping/model"
import type { Filter } from "nostr-tools"
/**
 * Kind-30406 shipping option protocol helpers.
 *
 * Open Markets working specification: https://github.com/OpenMarketsFoundation/specification
 *
 * The canonical fixed-shipping writer publishes one complete, product-scoped
 * Gamma kind-30406 before its referencing kind-30402.
 */
import type { CachedProductTombstone } from "../../protocol/catalog"
import type { CachedShippingOptionFrontier } from "../../protocol/shipping"
import {
  selectShippingTombstoneUpdates,
  uniqueStrings,
} from "../../protocol/shipping/cached-shipping-tombstone"
import {
  bulkGetProductTombstoneRows,
  storeCachedShippingTombstonesTransaction,
} from "../../platform-web/storage-dexie/product-tombstone-repository"
import {
  bulkGetShippingOptionFrontierRows,
  mergeObservedShippingOptionFrontiersTransaction,
} from "../../platform-web/storage-dexie/shipping-option-frontier-repository"
import { isSupportedCommercePriceCurrency } from "../../protocol/pricing"
import { EVENT_KINDS } from "../../protocol/kernel"
import {
  fetchPublicEvents,
  fetchSignedEventsFanoutDetailed,
  getEventSourceRelayUrls,
  verifySignedEventBatches,
  mergeEventSourceRelayUrls,
  type PublicRelayReadOptions,
  type PublicRelayReadResult,
} from "../../platform-web/relay/relay-reader"
import { filterEligibleAccountRelayTargets } from "../../legacy/account-network-local-state"
import type { RelayTarget } from "../../protocol/network/relay-authority"
import { readDurableAccountRelaySettingsPlanningSnapshot } from "../account/network-preferences"
import { getRelayLists } from "../../legacy/relay-list"
import { planRelayReads } from "../../legacy/relay-planner"
import { normalizeOwnerSelectedRelayUrls } from "../../legacy/relay-settings"
import type { ConduitAppId } from "../../protocol/kernel"
import { appendConduitClientTag } from "../runtime/nip89-app-identity"
import type { SignedPublicNostrEvent } from "../../protocol/kernel"
import { admitPublicEvent } from "../../platform-web/relay/public-event-verification"
import {
  isVerifiedNostrEvent,
  sameSignedPublicEvent,
  type VerifiedNostrEvent,
} from "../../protocol/kernel"

import { MERCHANT_SHIPPING_POLICY_D_TAG } from "../../protocol/shipping/shipping-policy-model"
import {
  buildShippingOptionReadBatches,
  getProductShippingOptionDTag,
  getShippingOptionAddress,
  parseShippingOptionAddress,
  selectLatestShippingOptions,
  type ParsedShippingOption,
  type ProductFulfillmentIntent,
  type ShippingDeletionFallbackStorage,
  type ShippingOptionDeletionEventDraft,
  type ShippingOptionsDetailedResult,
} from "../../protocol/shipping/shipping-option"

const SHIPPING_OPTION_READ_LIMIT = 100
const SHIPPING_DELETION_READ_LIMIT = 300
const SHIPPING_OPTION_READ_CONCURRENCY = 3
const SHIPPING_OPTION_FRONTIER_CONFLICT_LIMIT = 2
const SHIPPING_TOMBSTONE_PREFIX = "shipping:"
const SHIPPING_TOMBSTONE_FALLBACK_BASE =
  "conduit:shipping-tombstone-fallback:v1:"
const SHIPPING_TOMBSTONE_FALLBACK_EVENT_PREFIX = `${SHIPPING_TOMBSTONE_FALLBACK_BASE}event:`
const SHIPPING_TOMBSTONE_FALLBACK_PENDING_PREFIX = `${SHIPPING_TOMBSTONE_FALLBACK_BASE}pending:`
const HEX_64 = /^[0-9a-f]{64}$/i
let shippingFallbackBatchSequence = 0

export interface ShippingTestOverrides {
  fetchPublicEvents?: typeof fetchPublicEvents
  fetchSignedEventsFanoutDetailed?: typeof fetchSignedEventsFanoutDetailed
  getRelayLists?: typeof getRelayLists
  readAccountRelaySettingsPlanningSnapshot?: typeof readDurableAccountRelaySettingsPlanningSnapshot
  getCachedDeletionTombstones?: (
    targetIds: readonly string[]
  ) => Promise<CachedProductTombstone[]>
  putCachedDeletionTombstones?: (
    rows: CachedProductTombstone[]
  ) => Promise<void>
  getCachedOptionFrontiers?: (
    coordinates: readonly string[]
  ) => Promise<CachedShippingOptionFrontier[]>
  putCachedOptionFrontiers?: (
    rows: CachedShippingOptionFrontier[]
  ) => Promise<void>
  deletionFallbackStorage?: ShippingDeletionFallbackStorage | null
  now?: () => number
}

let shippingTestOverrides: ShippingTestOverrides = {}
const volatileShippingDeletionTombstones = new Map<
  string,
  CachedProductTombstone
>()
const volatileShippingOptionFrontiers = new Map<
  string,
  CachedShippingOptionFrontier
>()

export function __setShippingTestOverrides(
  overrides: Partial<ShippingTestOverrides>
): void {
  shippingTestOverrides = { ...shippingTestOverrides, ...overrides }
}

export function __resetShippingTestOverrides(): void {
  shippingTestOverrides = {}
  volatileShippingDeletionTombstones.clear()
  volatileShippingOptionFrontiers.clear()
}

function serializePlainDecimalAmount(amount: number): string {
  const value = String(amount)
  if (!/[eE]/.test(value)) return value

  const [coefficient, exponentText] = value.toLowerCase().split("e")
  const exponent = Number(exponentText)
  if (!coefficient || !Number.isInteger(exponent)) return value

  const negative = coefficient.startsWith("-")
  const unsignedCoefficient = negative ? coefficient.slice(1) : coefficient
  const decimalIndex = unsignedCoefficient.indexOf(".")
  const digits = unsignedCoefficient.replace(".", "")
  const integerDigits = decimalIndex === -1 ? digits.length : decimalIndex
  const expandedDecimalIndex = integerDigits + exponent
  const expanded =
    expandedDecimalIndex <= 0
      ? `0.${"0".repeat(-expandedDecimalIndex)}${digits}`
      : expandedDecimalIndex >= digits.length
        ? `${digits}${"0".repeat(expandedDecimalIndex - digits.length)}`
        : `${digits.slice(0, expandedDecimalIndex)}.${digits.slice(expandedDecimalIndex)}`

  return negative ? `-${expanded}` : expanded
}

export function buildFixedShippingOptionEventDraft(input: {
  productDTag: string
  intent: Extract<ProductFulfillmentIntent, { kind: "fixed_standard" }>
  clientAppId?: ConduitAppId
}): ShippingOptionEventDraft {
  if (!isSupportedCommercePriceCurrency(input.intent.currency)) {
    throw new Error("Fixed shipping currency is not supported for new commerce")
  }
  let tags: string[][] = [
    ["d", getProductShippingOptionDTag(input.productDTag)],
    ["title", "Standard Shipping"],
    [
      "price",
      serializePlainDecimalAmount(input.intent.amount),
      input.intent.currency,
    ],
    ["country", ...input.intent.countries],
    ["service", "standard"],
  ]
  if (input.clientAppId) {
    tags = appendConduitClientTag(tags, input.clientAppId)
  }
  return {
    kind: EVENT_KINDS.SHIPPING_OPTION,
    content: "",
    tags,
  }
}

/**
 * Build a canonical NIP-09 withdrawal for one shipping-option coordinate.
 *
 * The address tag is mandatory even when the exact event id is known. Relays
 * may suppress an exact-id-deleted replaceable event, so bounded readers cannot
 * otherwise map that unseen event id back to its kind-30406 coordinate.
 */
export function buildShippingOptionDeletionEventDraft(input: {
  merchantPubkey: string
  coordinate: string
  eventId?: string | null
  clientAppId?: ConduitAppId
}): ShippingOptionDeletionEventDraft {
  const merchantPubkey = input.merchantPubkey.trim().toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(merchantPubkey)) {
    throw new Error("Shipping deletion merchant pubkey is invalid")
  }

  const address = parseShippingOptionAddress(input.coordinate)
  if (!address || address.pubkey.toLowerCase() !== merchantPubkey) {
    throw new Error(
      "Shipping deletion requires a same-author kind-30406 coordinate"
    )
  }

  const eventId = input.eventId?.trim().toLowerCase()
  if (input.eventId != null && !/^[0-9a-f]{64}$/.test(eventId ?? "")) {
    throw new Error("Shipping deletion event id is invalid")
  }

  let tags: string[][] = [
    ...(eventId ? [["e", eventId]] : []),
    ["a", getShippingOptionAddress(merchantPubkey, address.dTag)],
    ["k", String(EVENT_KINDS.SHIPPING_OPTION)],
  ]
  if (input.clientAppId) {
    tags = appendConduitClientTag(tags, input.clientAppId)
  }

  return {
    kind: EVENT_KINDS.DELETION,
    content: "",
    tags,
  }
}

// ---------------------------------------------------------------------------
// Durable deletion evidence
// ---------------------------------------------------------------------------

function shippingNow(): number {
  return shippingTestOverrides.now?.() ?? Date.now()
}

function shippingTombstoneIdForAddress(addressId: string): string {
  return `${SHIPPING_TOMBSTONE_PREFIX}a:${addressId}`
}

function shippingTombstoneIdForEvent(pubkey: string, eventId: string): string {
  return `${SHIPPING_TOMBSTONE_PREFIX}e:${pubkey}:${eventId}`
}

function cloneSignedEvent(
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

function getShippingEventCoordinate(
  event: Pick<SignedPublicNostrEvent, "pubkey" | "tags">
): { coordinate: string; pubkey: string; dTag: string } | null {
  const pubkey = event.pubkey.toLowerCase()
  const dTag = event.tags.find((tag) => tag[0] === "d")?.[1]?.trim()
  if (!dTag) return null
  return {
    coordinate: getShippingOptionAddress(pubkey, dTag),
    pubkey,
    dTag,
  }
}

async function admitShippingFrontierRows(
  rows: readonly CachedShippingOptionFrontier[]
): Promise<CachedShippingOptionFrontier[]> {
  const allEvents = rows.flatMap((row) => row.signedEvents)
  const admitted = await admitShippingEvents(allEvents)
  if (admitted.length !== allEvents.length)
    throw new Error("Invalid cached fixed shipping option frontier")
  let offset = 0
  return rows.map((row) => ({
    ...row,
    signedEvents: admitted.slice(offset, (offset += row.signedEvents.length)),
  }))
}

async function admitShippingEvents(
  events: readonly SignedPublicNostrEvent[],
  signal?: AbortSignal
): Promise<VerifiedNostrEvent[]> {
  return verifySignedEventBatches(events, { signal })
}

function validateCachedShippingOptionFrontier(
  row: CachedShippingOptionFrontier
): SignedPublicNostrEvent[] {
  const address = parseShippingOptionAddress(row.coordinate)
  if (
    !address ||
    row.pubkey !== address.pubkey ||
    row.dTag !== address.dTag ||
    !Number.isSafeInteger(row.strongestCreatedAt) ||
    row.strongestCreatedAt < 0 ||
    row.signedEvents.length === 0
  ) {
    throw new Error("Invalid cached fixed shipping option frontier")
  }

  const validated = new Map<string, SignedPublicNostrEvent>()
  for (const event of row.signedEvents) {
    const eventAddress = getShippingEventCoordinate(event)
    if (
      event.kind !== EVENT_KINDS.SHIPPING_OPTION ||
      !isVerifiedNostrEvent(event) ||
      eventAddress?.coordinate !== row.coordinate ||
      event.created_at !== row.strongestCreatedAt
    ) {
      throw new Error("Invalid cached fixed shipping option frontier")
    }
    validated.set(event.id, event)
  }

  return Array.from(validated.values()).sort((a, b) => a.id.localeCompare(b.id))
}

function observedShippingOptionEvents(
  events: readonly SignedPublicNostrEvent[],
  coordinates: ReadonlySet<string>
): SignedPublicNostrEvent[] {
  const observed = new Map<string, SignedPublicNostrEvent>()
  for (const event of events) {
    const rawEvent = event
    const address = getShippingEventCoordinate(rawEvent)
    if (
      rawEvent.kind !== EVENT_KINDS.SHIPPING_OPTION ||
      !isVerifiedNostrEvent(rawEvent) ||
      !address ||
      !coordinates.has(address.coordinate)
    ) {
      continue
    }
    observed.set(rawEvent.id, rawEvent)
  }
  return Array.from(observed.values())
}

function selectShippingOptionFrontierUpdates(
  coordinates: readonly string[],
  observedEvents: readonly SignedPublicNostrEvent[],
  existingRows: readonly CachedShippingOptionFrontier[]
): {
  selectedRows: CachedShippingOptionFrontier[]
  updatedRows: CachedShippingOptionFrontier[]
} {
  const existingByCoordinate = new Map(
    existingRows.map((row) => [row.coordinate, row] as const)
  )
  const observedByCoordinate = new Map<string, SignedPublicNostrEvent[]>()
  for (const event of observedEvents) {
    const address = getShippingEventCoordinate(event)
    if (!address) continue
    const current = observedByCoordinate.get(address.coordinate) ?? []
    current.push(event)
    observedByCoordinate.set(address.coordinate, current)
  }

  const selectedRows: CachedShippingOptionFrontier[] = []
  const updatedRows: CachedShippingOptionFrontier[] = []
  for (const coordinate of uniqueStrings(coordinates)) {
    const existing = existingByCoordinate.get(coordinate)
    const existingEvents = existing
      ? validateCachedShippingOptionFrontier(existing)
      : []
    const candidates = [
      ...existingEvents,
      ...(observedByCoordinate.get(coordinate) ?? []),
    ]
    if (candidates.length === 0) continue

    const strongestCreatedAt = Math.max(
      ...candidates.map((event) => event.created_at)
    )
    const strongestEvents = Array.from(
      new Map(
        candidates
          .filter((event) => event.created_at === strongestCreatedAt)
          .map((event) => [event.id, event] as const)
      ).values()
    )
      .sort((a, b) => a.id.localeCompare(b.id))
      // One signed event proves the revision; two prove ambiguity. Retaining
      // more equal-timestamp conflicts cannot make payment safer and would
      // let rotating relay subsets grow one IndexedDB row without bound.
      .slice(0, SHIPPING_OPTION_FRONTIER_CONFLICT_LIMIT)
    const address = getShippingEventCoordinate(strongestEvents[0]!)!
    const existingIds = existingEvents.map((event) => event.id).sort()
    const strongestIds = strongestEvents.map((event) => event.id)
    const changed =
      !existing ||
      existing.strongestCreatedAt !== strongestCreatedAt ||
      existingIds.length !== strongestIds.length ||
      existingIds.some((id, index) => id !== strongestIds[index])
    const selected = changed
      ? {
          coordinate,
          pubkey: address.pubkey,
          dTag: address.dTag,
          strongestCreatedAt,
          signedEvents: strongestEvents,
          cachedAt: shippingNow(),
        }
      : existing
    selectedRows.push(selected)
    if (changed) updatedRows.push(selected)
  }

  return { selectedRows, updatedRows }
}

function signedEventsFromShippingOptionFrontiers(
  rows: readonly CachedShippingOptionFrontier[]
): SignedPublicNostrEvent[] {
  return rows.flatMap(validateCachedShippingOptionFrontier)
}

function getVolatileShippingOptionFrontiers(
  coordinates: readonly string[]
): CachedShippingOptionFrontier[] {
  return uniqueStrings(coordinates).flatMap((coordinate) => {
    const row = volatileShippingOptionFrontiers.get(coordinate)
    return row ? [row] : []
  })
}

function rememberVolatileShippingOptionFrontiers(
  coordinates: readonly string[],
  observedEvents: readonly SignedPublicNostrEvent[]
): CachedShippingOptionFrontier[] {
  const existing = getVolatileShippingOptionFrontiers(coordinates)
  const selected = selectShippingOptionFrontierUpdates(
    coordinates,
    observedEvents,
    existing
  )
  for (const row of selected.updatedRows) {
    volatileShippingOptionFrontiers.set(row.coordinate, row)
  }
  return selected.selectedRows
}

async function mergeObservedShippingOptionFrontiers(
  coordinates: readonly string[],
  observedEvents: readonly SignedPublicNostrEvent[],
  retainPositiveEvidence = false
): Promise<{
  shippingEvents: SignedPublicNostrEvent[]
  retainedEventIds: string[]
}> {
  const requested = new Set(coordinates)
  const observed = observedShippingOptionEvents(observedEvents, requested)
  let selectedRows: CachedShippingOptionFrontier[]

  try {
    // Record signed positive evidence before touching durable storage. A
    // transient write failure must not let a later relay omission roll the
    // same runtime back to an older replaceable event.
    const volatileRows = rememberVolatileShippingOptionFrontiers(
      coordinates,
      observed
    )
    const volatileEvents = signedEventsFromShippingOptionFrontiers(volatileRows)
    const usesOverrides =
      shippingTestOverrides.getCachedOptionFrontiers !== undefined ||
      shippingTestOverrides.putCachedOptionFrontiers !== undefined
    if (usesOverrides) {
      if (
        !shippingTestOverrides.getCachedOptionFrontiers ||
        !shippingTestOverrides.putCachedOptionFrontiers
      ) {
        throw new Error("Incomplete fixed shipping option cache override")
      }
      const existing = await admitShippingFrontierRows(
        await shippingTestOverrides.getCachedOptionFrontiers(coordinates)
      )
      const selected = selectShippingOptionFrontierUpdates(
        coordinates,
        volatileEvents,
        existing
      )
      if (selected.updatedRows.length > 0) {
        await shippingTestOverrides.putCachedOptionFrontiers(
          selected.updatedRows
        )
      }
      selectedRows = selected.selectedRows
    } else {
      const priorRows = (
        await bulkGetShippingOptionFrontierRows(coordinates)
      ).filter((row): row is CachedShippingOptionFrontier => row !== undefined)
      const admittedPrior = await admitShippingFrontierRows(priorRows)
      const priorByCoordinate = new Map(
        admittedPrior.map((row) => [row.coordinate, row] as const)
      )
      selectedRows = await mergeObservedShippingOptionFrontiersTransaction(
        { selectShippingOptionFrontierUpdates },
        coordinates,
        priorRows,
        priorByCoordinate,
        volatileEvents,
        admittedPrior
      )
    }
  } catch {
    throw new Error("Fixed shipping option evidence could not be verified")
  }

  // Keep the monotonic runtime frontier for the page lifetime. Another
  // overlapping call can observe a stronger event while this call awaits
  // IndexedDB; merge that current authority synchronously before gating so
  // this call cannot return the older event.
  selectedRows = selectShippingOptionFrontierUpdates(
    coordinates,
    signedEventsFromShippingOptionFrontiers(
      getVolatileShippingOptionFrontiers(coordinates)
    ),
    selectedRows
  ).selectedRows

  const liveRows = selectShippingOptionFrontierUpdates(
    coordinates,
    observed,
    []
  ).selectedRows
  const liveByCoordinate = new Map(
    liveRows.map((row) => [row.coordinate, row] as const)
  )
  const retainedEventIds = uniqueStrings(
    signedEventsFromShippingOptionFrontiers(selectedRows).map(
      (event) => event.id
    )
  )

  const shippingEvents = selectedRows.flatMap((row) => {
    if (retainPositiveEvidence) return validateCachedShippingOptionFrontier(row)
    const live = liveByCoordinate.get(row.coordinate)
    if (!live || live.strongestCreatedAt !== row.strongestCreatedAt) return []
    const retainedEvents = validateCachedShippingOptionFrontier(row)
    const retainedIds = retainedEvents.map((event) => event.id).sort()
    const liveEvents = validateCachedShippingOptionFrontier(live)
    const liveIds = liveEvents.map((event) => event.id).sort()
    if (
      retainedIds.length !== liveIds.length ||
      retainedIds.some((id, index) => id !== liveIds[index])
    ) {
      return []
    }
    // The retained frontier is only an authority gate. Pricing always comes
    // from the complete, currently verified relay observation.
    return liveEvents.map((event) => event)
  })

  return { shippingEvents, retainedEventIds }
}

function shippingTombstonesFromDeletionEvent(
  event: SignedPublicNostrEvent
): CachedProductTombstone[] {
  const rawEvent = event
  if (event.kind !== EVENT_KINDS.DELETION || !isVerifiedNostrEvent(rawEvent)) {
    throw new Error("Expected a valid signed shipping deletion event")
  }

  const signedEvent = rawEvent
  const pubkey = signedEvent.pubkey.toLowerCase()
  const deletionEventId = signedEvent.id.toLowerCase()
  const sourceRelayUrls = getEventSourceRelayUrls(event)
  const cachedAt = shippingNow()
  const rows = new Map<string, CachedProductTombstone>()

  for (const [tagName, tagValue] of signedEvent.tags) {
    if (tagName === "e" && tagValue && HEX_64.test(tagValue)) {
      const eventId = tagValue.toLowerCase()
      const id = shippingTombstoneIdForEvent(pubkey, eventId)
      rows.set(id, {
        id,
        pubkey,
        eventId,
        deletedAt: signedEvent.created_at,
        deletionEventId,
        signedEvent,
        sourceRelayUrls,
        observedLocally: false,
        cachedAt,
      })
      continue
    }

    if (tagName === "a") {
      const address = parseShippingOptionAddress(tagValue)
      if (!address || address.pubkey !== pubkey) continue
      const id = shippingTombstoneIdForAddress(address.coordinate)
      rows.set(id, {
        id,
        pubkey,
        addressId: address.coordinate,
        deletedAt: signedEvent.created_at,
        deletionEventId,
        signedEvent,
        sourceRelayUrls,
        observedLocally: false,
        cachedAt,
      })
    }
  }

  return Array.from(rows.values())
}

function getShippingDeletionFallbackStorage(): ShippingDeletionFallbackStorage | null {
  if (shippingTestOverrides.deletionFallbackStorage !== undefined) {
    return shippingTestOverrides.deletionFallbackStorage
  }
  if (typeof window === "undefined") return null
  return window.localStorage
}

async function parseShippingDeletionFallbackEvent(
  value: unknown,
  expectedEventId?: string
): Promise<SignedPublicNostrEvent> {
  const admission = await admitPublicEvent(value)
  const event = admission.status === "verified" ? admission.event : null
  if (
    !event ||
    event.kind !== EVENT_KINDS.DELETION ||
    (expectedEventId !== undefined && event.id !== expectedEventId)
  ) {
    throw new Error("Invalid fixed shipping deletion fallback")
  }
  if (shippingTombstonesFromDeletionEvent(event).length === 0) {
    throw new Error("Invalid fixed shipping deletion fallback")
  }
  return event
}

function parseShippingDeletionFallbackJson(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error("Invalid fixed shipping deletion fallback")
  }
}

function snapshotShippingDeletionFallbackKeys(
  storage: ShippingDeletionFallbackStorage
): string[] {
  const expectedLength = storage.length
  const keys: string[] = []
  for (let index = 0; index < expectedLength; index += 1) {
    const key = storage.key(index)
    if (key === null) {
      throw new Error("Fixed shipping deletion fallback changed during read")
    }
    keys.push(key)
  }
  if (storage.length !== expectedLength) {
    throw new Error("Fixed shipping deletion fallback changed during read")
  }
  return keys.sort()
}

async function loadShippingDeletionFallback(): Promise<{
  events: SignedPublicNostrEvent[]
  pendingKeys: string[]
}> {
  const storage = getShippingDeletionFallbackStorage()
  if (!storage) return { events: [], pendingKeys: [] }

  const firstKeySnapshot = snapshotShippingDeletionFallbackKeys(storage)
  const secondKeySnapshot = snapshotShippingDeletionFallbackKeys(storage)
  if (
    firstKeySnapshot.length !== secondKeySnapshot.length ||
    firstKeySnapshot.some((key, index) => key !== secondKeySnapshot[index])
  ) {
    throw new Error("Fixed shipping deletion fallback changed during read")
  }

  const eventKeys: string[] = []
  const pendingKeys: string[] = []
  for (const key of secondKeySnapshot) {
    if (key.startsWith(SHIPPING_TOMBSTONE_FALLBACK_EVENT_PREFIX)) {
      eventKeys.push(key)
    } else if (key.startsWith(SHIPPING_TOMBSTONE_FALLBACK_PENDING_PREFIX)) {
      pendingKeys.push(key)
    }
  }

  const events = new Map<string, SignedPublicNostrEvent>()
  for (const key of uniqueStrings(eventKeys)) {
    const raw = storage.getItem(key)
    // A concurrent writer may replace a pending snapshot with per-event keys,
    // or a migrator may remove a covered key. Never authorize from a torn
    // enumeration; a later read can retry against the stable journal/DB state.
    if (raw === null) {
      throw new Error("Fixed shipping deletion fallback changed during read")
    }
    const eventId = key.slice(SHIPPING_TOMBSTONE_FALLBACK_EVENT_PREFIX.length)
    if (!HEX_64.test(eventId)) {
      throw new Error("Invalid fixed shipping deletion fallback")
    }
    const event = await parseShippingDeletionFallbackEvent(
      parseShippingDeletionFallbackJson(raw),
      eventId
    )
    events.set(event.id, event)
  }

  for (const key of uniqueStrings(pendingKeys)) {
    const raw = storage.getItem(key)
    if (raw === null) {
      throw new Error("Fixed shipping deletion fallback changed during read")
    }
    const parsed = parseShippingDeletionFallbackJson(raw) as {
      version?: unknown
      events?: unknown
    }
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      parsed.version !== 1 ||
      !Array.isArray(parsed.events) ||
      parsed.events.length === 0
    ) {
      throw new Error("Invalid fixed shipping deletion fallback")
    }
    for (const candidate of parsed.events) {
      const event = await parseShippingDeletionFallbackEvent(candidate)
      events.set(event.id, event)
    }
  }

  return {
    events: Array.from(events.values()).sort((a, b) =>
      a.id.localeCompare(b.id)
    ),
    pendingKeys: uniqueStrings(pendingKeys),
  }
}

function createShippingDeletionFallbackPendingKey(): string {
  shippingFallbackBatchSequence += 1
  const random =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${shippingNow()}-${shippingFallbackBatchSequence}-${Math.random().toString(36).slice(2)}`
  return `${SHIPPING_TOMBSTONE_FALLBACK_PENDING_PREFIX}${random}`
}

function storeShippingDeletionFallback(
  rows: readonly CachedProductTombstone[]
): void {
  const storage = getShippingDeletionFallbackStorage()
  if (!storage) {
    throw new Error("Fixed shipping deletion fallback is unavailable")
  }

  const events = signedDeletionEventsFromShippingTombstones(rows)
  const expectedEventIds = uniqueStrings(rows.map((row) => row.deletionEventId))
  if (
    events.length !== expectedEventIds.length ||
    events.some((event) => !expectedEventIds.includes(event.id))
  ) {
    throw new Error("Invalid fixed shipping deletion fallback")
  }

  // The snapshot is one atomic localStorage write containing the complete
  // batch. If any later per-event write fails, a fresh runtime can still
  // recover every signed withdrawal instead of seeing a partial journal.
  const pendingKey = createShippingDeletionFallbackPendingKey()
  storage.setItem(
    pendingKey,
    JSON.stringify({
      version: 1,
      events: events.map(cloneSignedEvent),
    })
  )
  for (const event of events) {
    storage.setItem(
      `${SHIPPING_TOMBSTONE_FALLBACK_EVENT_PREFIX}${event.id}`,
      JSON.stringify(cloneSignedEvent(event))
    )
  }
  storage.removeItem(pendingKey)
}

function removeShippingDeletionFallback(
  eventIds: readonly string[],
  pendingKeys: readonly string[] = []
): void {
  const storage = getShippingDeletionFallbackStorage()
  if (!storage) return
  for (const eventId of uniqueStrings(eventIds)) {
    storage.removeItem(`${SHIPPING_TOMBSTONE_FALLBACK_EVENT_PREFIX}${eventId}`)
  }
  for (const key of uniqueStrings(pendingKeys)) {
    if (!key.startsWith(SHIPPING_TOMBSTONE_FALLBACK_PENDING_PREFIX)) {
      throw new Error("Invalid fixed shipping deletion fallback key")
    }
    storage.removeItem(key)
  }
}

async function loadCachedShippingTombstones(
  targetIds: readonly string[]
): Promise<CachedProductTombstone[]> {
  // Read and validate the independent journal before consulting IndexedDB. A
  // prior tab may have observed a withdrawal while the primary write path was
  // transiently unavailable.
  const fallback = await loadShippingDeletionFallback()
  const fallbackEvents = fallback.events
  const fallbackRows = fallbackEvents.flatMap((event) =>
    shippingTombstonesFromDeletionEvent(event)
  )
  if (fallbackRows.length > 0) {
    try {
      await persistPrimaryShippingTombstones(fallbackRows)
      removeShippingDeletionFallback(
        fallbackEvents.map((event) => event.id),
        fallback.pendingKeys
      )
    } catch {
      // The validated fallback remains restart-durable and participates in the
      // current authorization decision until the primary cache recovers.
    }
  }

  const persistedRows = await loadPrimaryShippingTombstones(targetIds)
  return selectShippingTombstoneUpdates(
    [
      ...persistedRows.filter(isValidCachedShippingTombstone),
      ...fallbackRows.filter((row) => targetIds.includes(row.id)),
    ],
    []
  )
}

async function loadPrimaryShippingTombstones(
  targetIds: readonly string[]
): Promise<CachedProductTombstone[]> {
  const rows = shippingTestOverrides.getCachedDeletionTombstones
    ? await shippingTestOverrides.getCachedDeletionTombstones(targetIds)
    : (await bulkGetProductTombstoneRows(targetIds)).filter(
        (row): row is CachedProductTombstone => row !== undefined
      )
  const admitted: CachedProductTombstone[] = []
  for (const row of rows) {
    if (!row.id.startsWith(SHIPPING_TOMBSTONE_PREFIX)) continue
    if (!row.signedEvent) {
      admitted.push(row)
      continue
    }
    const result = await admitPublicEvent(row.signedEvent)
    if (result.status === "unavailable" || result.status === "cancelled")
      throw new Error("Fixed shipping deletion verification is unavailable")
    admitted.push(
      result.status === "verified" ? { ...row, signedEvent: result.event } : row
    )
  }
  return admitted
}

function isValidCachedShippingTombstone(row: CachedProductTombstone): boolean {
  if (!row.signedEvent || !isVerifiedNostrEvent(row.signedEvent)) {
    return false
  }
  try {
    return shippingTombstonesFromDeletionEvent(row.signedEvent).some(
      (derived) =>
        derived.id === row.id &&
        derived.pubkey === row.pubkey &&
        derived.deletedAt === row.deletedAt &&
        derived.deletionEventId === row.deletionEventId
    )
  } catch {
    return false
  }
}

function primaryShippingTombstoneCovers(
  expected: CachedProductTombstone,
  persisted: CachedProductTombstone
): boolean {
  if (
    expected.id !== persisted.id ||
    expected.pubkey !== persisted.pubkey ||
    !isValidCachedShippingTombstone(persisted)
  ) {
    return false
  }
  return expected.addressId
    ? persisted.addressId === expected.addressId &&
        persisted.deletedAt >= expected.deletedAt
    : persisted.eventId === expected.eventId
}

async function persistPrimaryShippingTombstones(
  rows: CachedProductTombstone[]
): Promise<void> {
  const events = signedDeletionEventsFromShippingTombstones(rows)
  const expectedEventIds = uniqueStrings(rows.map((row) => row.deletionEventId))
  if (
    events.length !== expectedEventIds.length ||
    events.some((event) => !expectedEventIds.includes(event.id))
  ) {
    throw new Error("Invalid fixed shipping deletion evidence")
  }
  // A journal key owns the complete signed event, not only the target that
  // happened to be queried. Persist every valid shipping target before that
  // key can be removed so a multi-target withdrawal cannot be partially lost.
  const rowsToPersist = selectShippingTombstoneUpdates(
    [
      ...events.flatMap((event) => shippingTombstonesFromDeletionEvent(event)),
      ...rows,
    ],
    []
  )
  await storeCachedShippingTombstones(rowsToPersist)
  const persistedRows = await loadPrimaryShippingTombstones(
    uniqueStrings(rowsToPersist.map((row) => row.id))
  )
  if (
    rowsToPersist.some(
      (expected) =>
        !persistedRows.some((persisted) =>
          primaryShippingTombstoneCovers(expected, persisted)
        )
    )
  ) {
    throw new Error("Fixed shipping deletion evidence was not retained")
  }
}

async function storeCachedShippingTombstones(
  rows: CachedProductTombstone[]
): Promise<void> {
  if (rows.length === 0) return
  if (shippingTestOverrides.putCachedDeletionTombstones) {
    const ids = uniqueStrings(rows.map((row) => row.id))
    const existingRows = shippingTestOverrides.getCachedDeletionTombstones
      ? await loadPrimaryShippingTombstones(ids)
      : []
    const rowsToStore = selectShippingTombstoneUpdates(
      rows,
      existingRows.filter(isValidCachedShippingTombstone)
    )
    if (rowsToStore.length > 0) {
      await shippingTestOverrides.putCachedDeletionTombstones(rowsToStore)
    }
    return
  }

  const ids = uniqueStrings(rows.map((row) => row.id))
  const priorRows = await loadPrimaryShippingTombstones(ids)
  await storeCachedShippingTombstonesTransaction(
    { isValidCachedShippingTombstone },
    ids,
    priorRows,
    rows
  )
}

function rememberVolatileShippingTombstones(
  rows: readonly CachedProductTombstone[]
): void {
  const updates = selectShippingTombstoneUpdates(
    rows,
    Array.from(volatileShippingDeletionTombstones.values())
  )
  for (const row of updates) {
    volatileShippingDeletionTombstones.set(row.id, row)
  }
}

async function flushVolatileShippingTombstones(): Promise<boolean> {
  const pendingRows = Array.from(volatileShippingDeletionTombstones.values())
  if (pendingRows.length === 0) return true
  let fallbackStored = false
  try {
    // This must happen before the first async IndexedDB operation. A tab can
    // close or another tab can read while IndexedDB is stalled, so the exact
    // signed withdrawal needs an independent write-ahead record first.
    storeShippingDeletionFallback(pendingRows)
    fallbackStored = true
  } catch {
    // IndexedDB may still retain and verify the evidence below.
  }
  let primaryStored = false
  try {
    await persistPrimaryShippingTombstones(pendingRows)
    primaryStored = true
  } catch {
    // The write-ahead journal remains authoritative until primary storage
    // recovers. If neither store retained the evidence, fail closed below.
  }
  if (!fallbackStored && !primaryStored) return false
  if (primaryStored && fallbackStored) {
    try {
      removeShippingDeletionFallback(
        pendingRows.map((row) => row.deletionEventId)
      )
    } catch {
      // The primary cache already retained exact signed evidence. Cleanup
      // failure can only leave a safe duplicate.
    }
  }
  for (const row of pendingRows) {
    if (volatileShippingDeletionTombstones.get(row.id) === row) {
      volatileShippingDeletionTombstones.delete(row.id)
    }
  }
  return true
}

async function rememberObservedShippingDeletionEvidence(
  observedDeletionEvents: readonly SignedPublicNostrEvent[],
  targetIds: readonly string[]
): Promise<CachedProductTombstone[]> {
  const targetIdSet = new Set(targetIds)
  const observedRows: CachedProductTombstone[] = []
  for (const event of observedDeletionEvents) {
    try {
      observedRows.push(
        ...shippingTombstonesFromDeletionEvent(event).filter((row) =>
          targetIdSet.has(row.id)
        )
      )
    } catch {
      // Relay data is untrusted. Invalid signatures and malformed targets do
      // not become durable deletion evidence.
    }
  }
  rememberVolatileShippingTombstones(observedRows)
  if (!(await flushVolatileShippingTombstones())) {
    throw new Error("Fixed shipping deletion evidence could not be retained")
  }
  return observedRows
}

function signedDeletionEventsFromShippingTombstones(
  rows: readonly CachedProductTombstone[]
): SignedPublicNostrEvent[] {
  const events = new Map<string, SignedPublicNostrEvent>()
  for (const row of rows) {
    if (!row.id.startsWith(SHIPPING_TOMBSTONE_PREFIX) || !row.signedEvent) {
      continue
    }
    const signedEvent = row.signedEvent
    if (!isVerifiedNostrEvent(signedEvent)) continue
    const validatedRows = shippingTombstonesFromDeletionEvent(signedEvent)
    if (!validatedRows.some((validated) => validated.id === row.id)) continue
    events.set(signedEvent.id, signedEvent)
  }
  return Array.from(events.values())
}

async function getMergedShippingDeletionEvidence(
  targetIds: readonly string[]
): Promise<SignedPublicNostrEvent[]> {
  const targetIdSet = new Set(targetIds)
  const volatileRows = Array.from(
    volatileShippingDeletionTombstones.values()
  ).filter((row) => targetIdSet.has(row.id))
  let persistedRows: CachedProductTombstone[]
  try {
    persistedRows = await loadCachedShippingTombstones(targetIds)
  } catch {
    throw new Error("Fixed shipping deletion evidence could not be verified")
  }

  return signedDeletionEventsFromShippingTombstones([
    ...persistedRows,
    ...volatileRows,
  ])
}

async function runShippingFetchEventsFanoutDetailed(
  filter: Filter,
  options: Parameters<typeof fetchSignedEventsFanoutDetailed>[1]
): Promise<PublicRelayReadResult> {
  const impl =
    shippingTestOverrides.fetchSignedEventsFanoutDetailed ??
    fetchSignedEventsFanoutDetailed
  const result = await impl(filter, options)
  const admitted = await admitShippingEvents(result.events, options?.signal)
  for (const event of admitted) {
    for (const raw of result.events) {
      if (sameSignedPublicEvent(event, raw))
        mergeEventSourceRelayUrls(event, raw)
    }
  }
  return { ...result, events: admitted }
}

async function runShippingFetchEventsFanout(
  filter: Filter,
  options: Parameters<typeof fetchPublicEvents>[1]
): Promise<SignedPublicNostrEvent[]> {
  const impl = shippingTestOverrides.fetchPublicEvents ?? fetchPublicEvents
  const raw = await impl(filter, options)
  return await admitShippingEvents(raw, options?.signal)
}

export interface ShippingOptionReadOptions {
  /** Explicit account whose durable whole-relay exclusions govern final I/O. */
  accountPubkey?: string | null
  /** Active authenticated account; requested merchant authors grant no authority. */
  authenticatedPubkey?: string | null
  /** Injectable durable policy reader for deterministic boundary tests. */
  accountNetworkLocalStateRepository?: PublicRelayReadOptions["accountNetworkLocalStateRepository"]
  /** Live caller authority, rechecked immediately before final relay I/O. */
  shouldContinue?: PublicRelayReadOptions["shouldContinue"]
  /** Cancel obsolete account-scoped reads when their caller is replaced. */
  signal?: AbortSignal
}

type ShippingOwnerRelayAuthority = {
  authenticatedPubkey: string
  settings: Awaited<
    ReturnType<typeof readDurableAccountRelaySettingsPlanningSnapshot>
  >["settings"]
  signedRelayListAuthoritative: boolean
  readRelayUrls: string[]
  writeRelayUrls: string[]
}

async function readShippingOwnerRelayAuthority(
  options: ShippingOptionReadOptions
): Promise<ShippingOwnerRelayAuthority | null> {
  const accountPubkey =
    (options.accountPubkey ?? options.authenticatedPubkey)
      ?.trim()
      .toLowerCase() ?? ""
  const authenticatedPubkey =
    options.authenticatedPubkey?.trim().toLowerCase() ?? ""
  if (
    !HEX_64.test(accountPubkey) ||
    !HEX_64.test(authenticatedPubkey) ||
    accountPubkey !== authenticatedPubkey
  ) {
    return null
  }
  try {
    const snapshot = await (
      shippingTestOverrides.readAccountRelaySettingsPlanningSnapshot ??
      readDurableAccountRelaySettingsPlanningSnapshot
    )(authenticatedPubkey)
    return {
      authenticatedPubkey,
      settings: snapshot.settings,
      signedRelayListAuthoritative: snapshot.signedRelayListAuthoritative,
      readRelayUrls: normalizeOwnerSelectedRelayUrls(
        snapshot.settings.entries.flatMap((entry) =>
          entry.readEnabled ? [entry.url] : []
        )
      ),
      writeRelayUrls: normalizeOwnerSelectedRelayUrls(
        snapshot.settings.entries.flatMap((entry) =>
          entry.writeEnabled ? [entry.url] : []
        )
      ),
    }
  } catch {
    return null
  }
}

function shippingOwnerSelectedRelayUrls(
  authorPubkey: string,
  authority: ShippingOwnerRelayAuthority | null
): string[] {
  return normalizeOwnerSelectedRelayUrls([
    ...(authority?.readRelayUrls ?? []),
    ...(authorPubkey.trim().toLowerCase() === authority?.authenticatedPubkey
      ? (authority?.writeRelayUrls ?? [])
      : []),
  ])
}

async function getEligibleShippingReadRelayUrls(
  relayTargets: readonly RelayTarget[],
  options: ShippingOptionReadOptions
): Promise<string[]> {
  const accountPubkey = options.accountPubkey ?? options.authenticatedPubkey
  if (accountPubkey === undefined || accountPubkey === null) {
    return relayTargets.map((target) => target.url)
  }
  return (
    await filterEligibleAccountRelayTargets({
      accountPubkey,
      authenticatedPubkey: options.authenticatedPubkey,
      targets: relayTargets,
      operation: "read",
      repository: options.accountNetworkLocalStateRepository,
    })
  ).map((target) => target.url)
}

// ---------------------------------------------------------------------------
// Fetch
// ---------------------------------------------------------------------------

export async function getShippingOptions(
  merchantPubkey: string,
  options: ShippingOptionReadOptions = {}
): Promise<ParsedShippingOption[]> {
  const ownerRelayAuthority = await readShippingOwnerRelayAuthority(options)
  const ownerSelectedRelayUrls = shippingOwnerSelectedRelayUrls(
    merchantPubkey,
    ownerRelayAuthority
  )
  const relayListReadPlan = ownerRelayAuthority
    ? planRelayReads({
        intent: "relay_lists",
        authenticatedPubkey: ownerRelayAuthority.authenticatedPubkey,
        ownerSelectedRelayUrls: ownerRelayAuthority.readRelayUrls,
        maxRelays: 12,
        settings: ownerRelayAuthority.settings,
        signedRelayListAuthoritative:
          ownerRelayAuthority.signedRelayListAuthoritative,
      })
    : null
  const resolveRelayLists = shippingTestOverrides.getRelayLists ?? getRelayLists
  const relayLists = await resolveRelayLists([merchantPubkey], {
    cacheOnly: false,
    ...(relayListReadPlan
      ? {
          relayUrls: relayListReadPlan.candidateRelayUrls,
          relayTargets: relayListReadPlan.relayTargets,
          maxRelayAttempts: relayListReadPlan.maxRelayAttempts,
          appRelayUrls: relayListReadPlan.appRelayUrls,
          personalRelayUrls: relayListReadPlan.personalRelayUrls,
          independentRelayUrls: relayListReadPlan.independentRelayUrls,
        }
      : {}),
    accountPubkey: options.accountPubkey ?? options.authenticatedPubkey,
    authenticatedPubkey: ownerRelayAuthority?.authenticatedPubkey,
    ownerSelectedRelayUrls: ownerRelayAuthority?.readRelayUrls,
    accountNetworkLocalStateRepository:
      options.accountNetworkLocalStateRepository,
    shouldContinue: options.shouldContinue,
    signal: options.signal,
  })
  const readPlan = planRelayReads({
    intent: "author_products",
    authors: [merchantPubkey],
    relayLists,
    authenticatedPubkey: ownerRelayAuthority?.authenticatedPubkey,
    ownerSelectedRelayUrls,
    maxRelays: 12,
    settings: ownerRelayAuthority?.settings,
    signedRelayListAuthoritative:
      ownerRelayAuthority?.signedRelayListAuthoritative,
  })
  const relayUrls = await getEligibleShippingReadRelayUrls(
    readPlan.relayTargets,
    options
  )
  const executableRelayUrls = new Set(relayUrls)
  const executableRelayTargets = readPlan.relayTargets.filter((target) =>
    executableRelayUrls.has(target.url)
  )
  const filter: Filter = {
    kinds: [EVENT_KINDS.SHIPPING_OPTION as number],
    authors: [merchantPubkey],
  }

  const events = await runShippingFetchEventsFanout(filter, {
    relayUrls,
    maxRelayAttempts: readPlan.maxRelayAttempts,
    relayTargets: executableRelayTargets,
    accountPubkey: options.accountPubkey ?? options.authenticatedPubkey,
    authenticatedPubkey: ownerRelayAuthority?.authenticatedPubkey,
    accountNetworkLocalStateRepository:
      options.accountNetworkLocalStateRepository,
    shouldContinue: options.shouldContinue,
    signal: options.signal,
  })
  const coordinates = events.flatMap((event) => {
    const dTag = event.tags.find((tag) => tag[0] === "d")?.[1]?.trim()
    return event.pubkey && dTag
      ? [getShippingOptionAddress(event.pubkey, dTag)]
      : []
  })
  return await getShippingOptionsByCoordinates(coordinates, options)
}

function requireCompleteShippingRead(
  result: PublicRelayReadResult,
  relayUrls: readonly string[],
  queryLimit: number
): SignedPublicNostrEvent[] {
  const relayStatuses = new Map(
    result.relays.map((relay) => [relay.relayUrl, relay])
  )
  if (
    relayUrls.length === 0 ||
    relayStatuses.size !== relayUrls.length ||
    relayUrls.some(
      (relayUrl) => relayStatuses.get(relayUrl)?.status !== "success"
    ) ||
    result.relays.some(
      (relay) =>
        relay.eventCount + (relay.rejectedEventCount ?? 0) >= queryLimit
    )
  ) {
    throw new Error(
      "Fixed shipping could not be verified across the planned relays"
    )
  }
  return result.events
}

async function mapWithConcurrency<T, TResult>(
  values: readonly T[],
  concurrency: number,
  mapper: (value: T) => Promise<TResult>
): Promise<TResult[]> {
  const results = new Array<TResult>(values.length)
  let nextIndex = 0
  async function worker() {
    while (nextIndex < values.length) {
      const index = nextIndex++
      results[index] = await mapper(values[index]!)
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, values.length) }, async () =>
      worker()
    )
  )
  return results
}

/** Fixed-only reads retain their original complete-current-observation contract. */
export async function getShippingOptionsByCoordinates(
  coordinates: readonly string[],
  options: ShippingOptionReadOptions = {}
): Promise<ParsedShippingOption[]> {
  const policies = coordinates.filter((coordinate) =>
    coordinate.endsWith(`:${MERCHANT_SHIPPING_POLICY_D_TAG}`)
  )
  if (policies.length > 0) {
    const fixed = coordinates.filter(
      (coordinate) => !coordinate.endsWith(`:${MERCHANT_SHIPPING_POLICY_D_TAG}`)
    )
    const [policyRead, fixedRead] = await Promise.all([
      getShippingOptionsByCoordinatesDetailed(policies, options),
      fixed.length
        ? readShippingOptionsByCoordinates(fixed, options).catch(() => null)
        : null,
    ])
    if (options.shouldContinue?.() === false || options.signal?.aborted)
      throw new Error("Shipping read was cancelled.")
    return [...policyRead.options, ...(fixedRead?.options ?? [])]
  }
  return (await readShippingOptionsByCoordinates(coordinates, options)).options
}

/** Policy reads preserve signed positive evidence through partial relay reads. */
export async function getShippingOptionsByCoordinatesDetailed(
  coordinates: readonly string[],
  options: ShippingOptionReadOptions = {}
): Promise<ShippingOptionsDetailedResult> {
  try {
    return await readShippingOptionsByCoordinates(coordinates, options, true)
  } catch {
    if (options.shouldContinue?.() === false || options.signal?.aborted)
      throw new Error("Shipping read was cancelled.")
    try {
      const retained = await mergeObservedShippingOptionFrontiers(
        coordinates,
        [],
        true
      )
      const signedEvents = retained.shippingEvents
      const targetIds = uniqueStrings([
        ...coordinates.map(shippingTombstoneIdForAddress),
        ...signedEvents.map((event) =>
          shippingTombstoneIdForEvent(event.pubkey, event.id)
        ),
      ])
      const deletionEvents = await getMergedShippingDeletionEvidence(targetIds)
      if (options.shouldContinue?.() === false || options.signal?.aborted)
        throw new Error("Shipping read was cancelled.")
      return {
        options: selectLatestShippingOptions(
          retained.shippingEvents.filter(isVerifiedNostrEvent),
          deletionEvents.filter(isVerifiedNostrEvent)
        ).map((option) => ({
          ...option,
          readSource: "retained" as const,
          readCoverage: "unavailable" as const,
        })),
        coverage: "unavailable",
        signedEvents,
        deletionEvents,
      }
    } catch {
      if (options.shouldContinue?.() === false || options.signal?.aborted)
        throw new Error("Shipping read was cancelled.")
      return {
        options: [],
        coverage: "unavailable",
        signedEvents: [],
        deletionEvents: [],
      }
    }
  }
}

/** Preserve a acknowledged signed replacement or withdrawal before another read. */
export async function rememberPublishedShippingEvidence(
  event: SignedPublicNostrEvent
): Promise<void> {
  const admission = await admitPublicEvent(event)
  if (admission.status !== "verified")
    throw new Error("Invalid signed shipping evidence.")
  event = admission.event
  if (event.kind === EVENT_KINDS.SHIPPING_OPTION) {
    const address = getShippingEventCoordinate(event)
    if (!address) throw new Error("Invalid shipping coordinate.")
    await mergeObservedShippingOptionFrontiers(
      [address.coordinate],
      [event],
      true
    )
  } else if (event.kind === EVENT_KINDS.DELETION) {
    await rememberObservedShippingDeletionEvidence(
      [event],
      shippingTombstonesFromDeletionEvent(event).map((row) => row.id)
    )
  } else throw new Error("Unsupported shipping evidence kind.")
}

async function readShippingOptionsByCoordinates(
  coordinates: readonly string[],
  options: ShippingOptionReadOptions = {},
  allowPartial = false
): Promise<ShippingOptionsDetailedResult> {
  let coverage: ShippingOptionsDetailedResult["coverage"] = "complete"
  const observedIds = new Set<string>()
  const saturatedCoordinates = new Set<string>()
  const inspectRead = (
    result: PublicRelayReadResult,
    relayUrls: readonly string[],
    limit: number
  ): SignedPublicNostrEvent[] => {
    try {
      return requireCompleteShippingRead(result, relayUrls, limit)
    } catch (error) {
      if (!allowPartial) throw error
      if (result.relays.some((relay) => relay.status === "success"))
        coverage = "partial"
      else if (coverage === "complete") coverage = "unavailable"
      return result.events
    }
  }
  const batches = buildShippingOptionReadBatches(coordinates)
  if (batches.length === 0)
    return { options: [], coverage, signedEvents: [], deletionEvents: [] }

  const authors = Array.from(new Set(batches.map((batch) => batch.pubkey)))
  const ownerRelayAuthority = await readShippingOwnerRelayAuthority(options)
  const relayListReadPlan = ownerRelayAuthority
    ? planRelayReads({
        intent: "relay_lists",
        authenticatedPubkey: ownerRelayAuthority.authenticatedPubkey,
        ownerSelectedRelayUrls: ownerRelayAuthority.readRelayUrls,
        maxRelays: 12,
        settings: ownerRelayAuthority.settings,
        signedRelayListAuthoritative:
          ownerRelayAuthority.signedRelayListAuthoritative,
      })
    : null
  const resolveRelayLists = shippingTestOverrides.getRelayLists ?? getRelayLists
  const relayLists = await resolveRelayLists(authors, {
    cacheOnly: false,
    ...(relayListReadPlan
      ? {
          relayUrls: relayListReadPlan.candidateRelayUrls,
          relayTargets: relayListReadPlan.relayTargets,
          maxRelayAttempts: relayListReadPlan.maxRelayAttempts,
          appRelayUrls: relayListReadPlan.appRelayUrls,
          personalRelayUrls: relayListReadPlan.personalRelayUrls,
          independentRelayUrls: relayListReadPlan.independentRelayUrls,
        }
      : {}),
    accountPubkey: options.accountPubkey ?? options.authenticatedPubkey,
    authenticatedPubkey: ownerRelayAuthority?.authenticatedPubkey,
    ownerSelectedRelayUrls: ownerRelayAuthority?.readRelayUrls,
    accountNetworkLocalStateRepository:
      options.accountNetworkLocalStateRepository,
    shouldContinue: options.shouldContinue,
    signal: options.signal,
  })
  const requested = new Set(batches.flatMap((batch) => batch.coordinates))
  const batchResults = await mapWithConcurrency(
    batches,
    SHIPPING_OPTION_READ_CONCURRENCY,
    async (batch) => {
      const ownerSelectedRelayUrls = shippingOwnerSelectedRelayUrls(
        batch.pubkey,
        ownerRelayAuthority
      )
      const readPlan = planRelayReads({
        intent: "author_products",
        authors: [batch.pubkey],
        relayLists,
        authenticatedPubkey: ownerRelayAuthority?.authenticatedPubkey,
        ownerSelectedRelayUrls,
        maxRelays: 12,
        settings: ownerRelayAuthority?.settings,
        signedRelayListAuthoritative:
          ownerRelayAuthority?.signedRelayListAuthoritative,
      })
      const relayUrls = await getEligibleShippingReadRelayUrls(
        readPlan.relayTargets,
        options
      )
      const executableRelayUrls = new Set(relayUrls)
      const executableRelayTargets = readPlan.relayTargets.filter((target) =>
        executableRelayUrls.has(target.url)
      )
      const optionRead = await runShippingFetchEventsFanoutDetailed(
        {
          kinds: [EVENT_KINDS.SHIPPING_OPTION as number],
          authors: [batch.pubkey],
          "#d": batch.dTags,
          limit: SHIPPING_OPTION_READ_LIMIT,
        },
        {
          relayUrls,
          maxRelayAttempts: readPlan.maxRelayAttempts,
          relayTargets: executableRelayTargets,
          accountPubkey: options.accountPubkey ?? options.authenticatedPubkey,
          authenticatedPubkey: ownerRelayAuthority?.authenticatedPubkey,
          accountNetworkLocalStateRepository:
            options.accountNetworkLocalStateRepository,
          shouldContinue: options.shouldContinue,
          signal: options.signal,
        }
      )
      if (
        optionRead.relays.some(
          (relay) =>
            relay.eventCount + (relay.rejectedEventCount ?? 0) >=
            SHIPPING_OPTION_READ_LIMIT
        )
      ) {
        for (const coordinate of batch.coordinates)
          saturatedCoordinates.add(coordinate)
      }
      const observedShippingEvents = inspectRead(
        optionRead,
        relayUrls,
        SHIPPING_OPTION_READ_LIMIT
      )
      for (const event of observedShippingEvents) observedIds.add(event.id)
      const { shippingEvents, retainedEventIds } =
        await mergeObservedShippingOptionFrontiers(
          batch.coordinates,
          observedShippingEvents,
          allowPartial
        )
      const addressDeletionResult = await runShippingFetchEventsFanoutDetailed(
        {
          kinds: [EVENT_KINDS.DELETION as number],
          authors: [batch.pubkey],
          "#a": batch.coordinates,
          limit: SHIPPING_DELETION_READ_LIMIT,
        },
        {
          relayUrls,
          relayTargets: executableRelayTargets,
          accountPubkey: options.accountPubkey ?? options.authenticatedPubkey,
          authenticatedPubkey: ownerRelayAuthority?.authenticatedPubkey,
          accountNetworkLocalStateRepository:
            options.accountNetworkLocalStateRepository,
          shouldContinue: options.shouldContinue,
          signal: options.signal,
        }
      )
      await rememberObservedShippingDeletionEvidence(
        addressDeletionResult.events,
        batch.coordinates.map(shippingTombstoneIdForAddress)
      )
      inspectRead(
        addressDeletionResult,
        relayUrls,
        SHIPPING_DELETION_READ_LIMIT
      )
      const eventIds = uniqueStrings([
        ...retainedEventIds,
        ...observedShippingOptionEvents(
          observedShippingEvents,
          new Set(batch.coordinates)
        ).map((event) => event.id),
      ])
      if (eventIds.length > 0) {
        const eventDeletionResult = await runShippingFetchEventsFanoutDetailed(
          {
            kinds: [EVENT_KINDS.DELETION as number],
            authors: [batch.pubkey],
            "#e": eventIds,
            limit: SHIPPING_DELETION_READ_LIMIT,
          },
          {
            relayUrls,
            relayTargets: executableRelayTargets,
            accountPubkey: options.accountPubkey ?? options.authenticatedPubkey,
            authenticatedPubkey: ownerRelayAuthority?.authenticatedPubkey,
            accountNetworkLocalStateRepository:
              options.accountNetworkLocalStateRepository,
            shouldContinue: options.shouldContinue,
            signal: options.signal,
          }
        )
        await rememberObservedShippingDeletionEvidence(
          eventDeletionResult.events,
          eventIds.map((eventId) =>
            shippingTombstoneIdForEvent(batch.pubkey, eventId)
          )
        )
        inspectRead(
          eventDeletionResult,
          relayUrls,
          SHIPPING_DELETION_READ_LIMIT
        )
      }
      return {
        shippingEvents,
        deletionEventIds: eventIds,
        pubkey: batch.pubkey,
      }
    }
  )

  const shippingEvents = batchResults.flatMap((result) => result.shippingEvents)
  const deletionTargetIds = uniqueStrings([
    ...Array.from(requested, shippingTombstoneIdForAddress),
    ...batchResults.flatMap((result) =>
      result.deletionEventIds.map((eventId) =>
        shippingTombstoneIdForEvent(result.pubkey, eventId)
      )
    ),
  ])
  const deletionEvents =
    await getMergedShippingDeletionEvidence(deletionTargetIds)
  const sources = new Map(shippingEvents.map((event) => [event.id, event]))
  return {
    options: selectLatestShippingOptions(
      shippingEvents.filter(isVerifiedNostrEvent),
      deletionEvents.filter(isVerifiedNostrEvent)
    )
      .filter((option) => requested.has(option.id))
      .map((option) => {
        const event = sources.get(option.eventId)
        return {
          ...option,
          readSource: observedIds.has(option.eventId)
            ? ("relay" as const)
            : ("retained" as const),
          readCoverage: coverage,
          optionReadSaturated: saturatedCoordinates.has(option.id),
          ...(event && isVerifiedNostrEvent(event)
            ? { sourceEvent: cloneSignedEvent(event) }
            : {}),
        }
      }),
    coverage,
    signedEvents: shippingEvents,
    deletionEvents,
  }
}
