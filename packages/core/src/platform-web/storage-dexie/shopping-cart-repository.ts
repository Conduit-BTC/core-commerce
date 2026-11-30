import {
  getCartItemKey,
  getCartLineFulfillmentId,
  groupCartPurchases,
  parsePersistedCart,
  type CartItem,
} from "../../protocol/cart/cart-model"
import {
  CART_RECORD_ID,
  CART_RECORD_VERSION,
  CartChangedDuringCheckoutError,
  LEGACY_CART_CUTOVER_VERSION,
  LEGACY_CART_STORAGE_KEY,
  getCartReviewFingerprint,
  getMerchantAddedAt,
  materializeLines,
  removeAllocatedBatches,
  sanitizeCartItemImage,
  selectCartItemSnapshot,
  takeId,
  type CanonicalCartRecord,
  type CartLine,
  type CartMutationResult,
  type CartPersistenceMode,
  type CartPurchaseBatches,
  type CartPurchaseClaim,
  type CartQuantityBatch,
  type CartRepositorySnapshot,
  type CheckoutIntentInstallResult,
  type RecordMutation,
} from "../../protocol/cart/cart-repository-rules"
import type { StoredShoppingCart } from "../../protocol/cart/model"
import { isRecord } from "../../protocol/kernel/replaceable-safety"
import { admitPublicEvent } from "../relay/public-event-verification"
import { getLocalStorage } from "../storage/browser-storage"
import { markLegacyCutover } from "../storage/cart-store"
import { db, subscribeToShoppingCartChanges } from "./database"

type LegacyCartRead =
  | { status: "readable"; items: CartItem[] }
  | { status: "cutover"; items: [] }
  | { status: "unsupported"; items: [] }

const listeners = new Set<() => void>()
let snapshot: CartRepositorySnapshot = {
  items: [],
  hydrated: false,
  persistenceMode: "persistent",
  revision: 0,
  mutationSequence: 0,
}
let initialization: Promise<void> | null = null
let unsubscribeFromCanonical: (() => void) | null = null
let resumeListenersInstalled = false
let memoryRecord: CanonicalCartRecord | null = null
let publishedRecord: CanonicalCartRecord | null = null
let operationQueue: Promise<void> = Promise.resolve()
/** The stored cart this tab's in-memory cart was taken from, and its batches. */
let memoryFork: { migratedAt: number; batches: Set<string> } | null = null

/**
 * Batches bought from the in-memory cart that are still in the stored cart,
 * kept in localStorage until a write takes them out, so a reload does not
 * bring them back. Batch ids are never reused within one stored cart (its
 * `migratedAt`), so these name exactly what was bought: `quantities[i]` of
 * `batches[i]` (the whole batch in an entry without them, as older builds
 * wrote). The stored cart records `id` when it applies one, so a replay
 * (another tab, or a reload before the entry was cleared) subtracts nothing.
 */
type WaitingRemoval = {
  migratedAt: number
  batches: string[]
  quantities?: number[]
  id?: string
}
const WAITING_REMOVALS_KEY = "conduit:cart-bought-batches:v1"
/** Applied removal ids a stored cart keeps; far more than ever wait at once. */
const APPLIED_REMOVALS_KEPT = 32
const batchKey = (lineId: string, batchId: string) =>
  JSON.stringify([lineId, batchId])

function createEmptyRecord(migratedAt = Date.now()): CanonicalCartRecord {
  return {
    id: CART_RECORD_ID,
    version: CART_RECORD_VERSION,
    revision: 0,
    nextSequence: 1,
    lines: [],
    migratedAt,
    updatedAt: migratedAt,
  }
}

function createRecordFromLegacy(items: CartItem[]): CanonicalCartRecord {
  const record = createEmptyRecord()
  for (const legacyItem of items) {
    const quantity = Math.max(1, Math.floor(legacyItem.quantity))
    const lineId = takeId(record, "line")
    const batchId = takeId(record, "batch")
    const item = { ...sanitizeCartItemImage(legacyItem) }
    delete item.cartLineId
    record.lines.push({
      id: lineId,
      item: { ...item, quantity },
      batches: [{ id: batchId, quantity }],
    })
  }
  return record
}

function createMemoryRecordFromSnapshot(
  items: CartItem[]
): CanonicalCartRecord {
  const record = createEmptyRecord()
  record.revision = snapshot.revision
  record.nextSequence = Math.max(1, Date.now())
  for (const current of items) {
    const quantity = Math.max(1, Math.floor(current.quantity))
    const { cartLineId, ...item } = current
    const lineId = cartLineId ?? takeId(record, "line")
    record.lines.push({
      id: lineId,
      item: { ...item, quantity },
      batches: [{ id: `memory:${takeId(record, "batch")}`, quantity }],
    })
  }
  return record
}

class CartVerificationUnavailableError extends Error {
  constructor() {
    super(
      "Cart product verification is unavailable. Retry before checking out."
    )
    this.name = "CartVerificationUnavailableError"
  }
}

/** Re-establish process-local proof before a persisted display row is parsed. */
async function restoreCartItemEvidence(value: unknown): Promise<unknown> {
  if (!isRecord(value) || value.signedProductEvent === undefined) return value
  const result = await admitPublicEvent(value.signedProductEvent)
  if (result.status === "unavailable" || result.status === "cancelled") {
    throw new CartVerificationUnavailableError()
  }
  return {
    ...value,
    signedProductEvent: result.status === "verified" ? result.event : undefined,
  }
}

async function restoreStoredRecord(
  value: StoredShoppingCart
): Promise<CanonicalCartRecord> {
  if (!Array.isArray(value.lines)) return parseStoredRecord(value)
  const lines: unknown[] = []
  // Bound concurrent admission independently of the size of a legacy cart.
  for (let offset = 0; offset < value.lines.length; offset += 16) {
    lines.push(
      ...(await Promise.all(
        value.lines
          .slice(offset, offset + 16)
          .map(async (line) =>
            isRecord(line)
              ? { ...line, item: await restoreCartItemEvidence(line.item) }
              : line
          )
      ))
    )
  }
  return parseStoredRecord({ ...value, lines })
}

/** Prepare outside IDB, then commit only against the exact row we inspected. */
async function withCanonicalRecord<T>(
  operation: (
    record: CanonicalCartRecord,
    stored: StoredShoppingCart
  ) => Promise<T>,
  requireProductEvidence = true
): Promise<T> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const stored = await db.shoppingCarts.get(CART_RECORD_ID)
    if (!stored) throw new Error("Canonical cart record is missing")
    const bytes = JSON.stringify(stored)
    const record = requireProductEvidence
      ? await restoreStoredRecord(stored)
      : parseStoredRecord(stored)
    const outcome = await db.transaction("rw", db.shoppingCarts, async () => {
      const current = await db.shoppingCarts.get(CART_RECORD_ID)
      if (JSON.stringify(current) !== bytes) return { retry: true } as const
      return { retry: false, value: await operation(record, stored) } as const
    })
    if (!outcome.retry) return outcome.value
  }
  throw new Error("Cart changed repeatedly during product verification")
}

/**
 * Safe quantity/removal edits carry opaque signed bytes without trusting them:
 * each line's own stored row's, never a set-aside row's sharing its id.
 */
function preserveStoredProductEvidence(
  record: CanonicalCartRecord,
  stored: StoredShoppingCart
): StoredShoppingCart {
  const { lines, rows } = splitStoredLines(stored.lines)
  const evidence = new Map(
    lines.map((line, index) => {
      const row = rows[index]
      return [
        line.id,
        isRecord(row) && isRecord(row.item)
          ? row.item.signedProductEvent
          : undefined,
      ] as const
    })
  )
  return {
    ...record,
    lines: record.lines.map((line) => ({
      ...line,
      item: { ...line.item, signedProductEvent: evidence.get(line.id) },
    })),
  }
}

function parseStoredLine(value: unknown): CartLine | null {
  if (!isRecord(value) || typeof value.id !== "string") return null
  if (!Array.isArray(value.batches) || value.batches.length === 0) return null

  const batchIds = new Set<string>()
  const batches: CartQuantityBatch[] = []
  for (const candidate of value.batches) {
    if (
      !isRecord(candidate) ||
      typeof candidate.id !== "string" ||
      !candidate.id ||
      typeof candidate.quantity !== "number" ||
      !Number.isSafeInteger(candidate.quantity) ||
      candidate.quantity <= 0 ||
      batchIds.has(candidate.id)
    ) {
      return null
    }
    batchIds.add(candidate.id)
    batches.push({ id: candidate.id, quantity: candidate.quantity })
  }

  const quantity = batches.reduce((sum, batch) => sum + batch.quantity, 0)
  const parsed = parsePersistedCart({
    version: 2,
    items: [{ ...(isRecord(value.item) ? value.item : {}), quantity }],
  }).state.items
  if (parsed.length !== 1) return null

  return {
    id: value.id,
    item: sanitizeCartItemImage(parsed[0]!),
    batches,
  }
}

function parseStoredRecord(value: StoredShoppingCart): CanonicalCartRecord {
  if (
    value.id !== CART_RECORD_ID ||
    value.version !== CART_RECORD_VERSION ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 0 ||
    !Number.isSafeInteger(value.nextSequence) ||
    value.nextSequence < 1 ||
    !Array.isArray(value.lines)
  ) {
    throw new Error("Unsupported or malformed canonical cart record")
  }

  const { lines } = splitStoredLines(value.lines)
  return { ...value, id: CART_RECORD_ID, version: CART_RECORD_VERSION, lines }
}

/**
 * The stored lines this tab can read (with the row each came from), and the
 * rest: a malformed line, or one repeating an earlier line's id or product,
 * is left out of the cart and of checkout instead of hiding every other line.
 */
function splitStoredLines(values: readonly unknown[]): {
  lines: CartLine[]
  rows: unknown[]
  unreadable: unknown[]
  duplicates: unknown[]
} {
  const lineIds = new Set<string>()
  const lineKeys = new Set<string>()
  const lines: CartLine[] = []
  const rows: unknown[] = []
  const unreadable: unknown[] = []
  const duplicates: unknown[] = []
  for (const candidate of values) {
    const line = parseStoredLine(candidate)
    const lineKey =
      line &&
      JSON.stringify([
        getCartItemKey(line.item),
        getCartLineFulfillmentId(line.item),
      ])
    if (!line || !lineKey) {
      unreadable.push(candidate)
      continue
    }
    if (lineIds.has(line.id) || lineKeys.has(lineKey)) {
      duplicates.push(candidate)
      continue
    }
    lineIds.add(line.id)
    lineKeys.add(lineKey)
    lines.push(line)
    rows.push(candidate)
  }
  return { lines, rows, unreadable, duplicates }
}

/**
 * Every write keeps the stored lines this tab cannot read, byte for byte. A
 * readable line repeating an earlier one is set aside instead: left among the
 * lines, it would be read as a cart line once the earlier one is removed or
 * bought.
 */
function keepUnreadableLines(
  record: CanonicalCartRecord | StoredShoppingCart,
  stored: StoredShoppingCart
): StoredShoppingCart {
  const { unreadable, duplicates } = splitStoredLines(stored.lines)
  const setAside = [
    ...(Array.isArray(stored.setAside) ? stored.setAside : []),
    ...duplicates,
  ]
  return {
    ...record,
    lines: [...record.lines, ...unreadable],
    ...(setAside.length > 0 ? { setAside } : {}),
  }
}

function cloneRecord(record: CanonicalCartRecord): CanonicalCartRecord {
  const clone = structuredClone(record)
  // The frozen proof is safe to share; cloning it would erase admission.
  for (let index = 0; index < record.lines.length; index += 1) {
    clone.lines[index]!.item.signedProductEvent =
      record.lines[index]!.item.signedProductEvent
  }
  return clone
}

function notify(): void {
  for (const listener of listeners) listener()
}

function publishRecord(
  record: CanonicalCartRecord,
  persistenceMode: CartPersistenceMode
): void {
  const items = materializeLines(record.lines)
  const mutationSequence =
    snapshot.hydrated &&
    (snapshot.revision !== record.revision ||
      getCartReviewFingerprint(snapshot.items) !==
        getCartReviewFingerprint(items))
      ? snapshot.mutationSequence + 1
      : snapshot.mutationSequence
  publishedRecord = cloneRecord(record)
  const next: CartRepositorySnapshot = {
    items,
    hydrated: true,
    persistenceMode,
    revision: record.revision,
    mutationSequence,
  }
  const changed =
    !snapshot.hydrated ||
    snapshot.persistenceMode !== next.persistenceMode ||
    snapshot.revision !== next.revision ||
    getCartReviewFingerprint(snapshot.items) !==
      getCartReviewFingerprint(next.items)
  snapshot = next
  if (changed) notify()
}

function isLegacyCutoverMarker(value: unknown): boolean {
  if (!isRecord(value)) return false
  const keys = Object.keys(value)
  return (
    keys.length === 3 &&
    keys.every((key) =>
      ["version", "migratedTo", "migratedAt"].includes(key)
    ) &&
    value.version === LEGACY_CART_CUTOVER_VERSION &&
    value.migratedTo === "indexeddb" &&
    typeof value.migratedAt === "number" &&
    Number.isSafeInteger(value.migratedAt) &&
    value.migratedAt >= 0
  )
}

async function readLegacyCart(): Promise<LegacyCartRead> {
  if (typeof window === "undefined") return { status: "readable", items: [] }
  try {
    const raw = window.localStorage.getItem(LEGACY_CART_STORAGE_KEY)
    if (!raw) return { status: "readable", items: [] }
    const value: unknown = JSON.parse(raw)
    if (isLegacyCutoverMarker(value)) return { status: "cutover", items: [] }
    let restored = value
    if (isRecord(value) && Array.isArray(value.items)) {
      const items: unknown[] = []
      try {
        for (let offset = 0; offset < value.items.length; offset += 16) {
          items.push(
            ...(await Promise.all(
              value.items
                .slice(offset, offset + 16)
                .map(restoreCartItemEvidence)
            ))
          )
        }
      } catch {
        // Keep the legacy bytes for a later retry instead of migrating an empty cart.
        return { status: "unsupported", items: [] }
      }
      restored = { ...value, items }
    }
    const parsed = parsePersistedCart(restored)
    if (!parsed.writable) return { status: "unsupported", items: [] }
    return {
      status: "readable",
      items: parsed.state.items.map(sanitizeCartItemImage),
    }
  } catch {
    return { status: "readable", items: [] }
  }
}

async function loadCanonicalRecord(): Promise<CanonicalCartRecord> {
  const stored = await db.shoppingCarts.get(CART_RECORD_ID)
  if (!stored) throw new Error("Canonical cart record is missing")
  return restoreStoredRecord(stored)
}

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const run = operationQueue.then(operation, operation)
  operationQueue = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

async function refreshCanonical(): Promise<void> {
  if (!snapshot.hydrated) return
  await removeWaitingFromStoredCart()
  if (snapshot.persistenceMode !== "persistent") return
  try {
    publishRecord(await loadCanonicalRecord(), "persistent")
  } catch {
    // A transient read failure must not replace a usable last snapshot.
  }
}

function installResumeListeners(): void {
  if (resumeListenersInstalled || typeof window === "undefined") return
  resumeListenersInstalled = true
  const resume = () => void enqueue(refreshCanonical)
  const resumeVisible = () => {
    if (document.visibilityState === "visible") resume()
  }
  window.addEventListener("focus", resume)
  window.addEventListener("pageshow", resume)
  document.addEventListener("visibilitychange", resumeVisible)
}

async function initialize(): Promise<void> {
  const legacy = await readLegacyCart()
  if (typeof window === "undefined") {
    memoryRecord = createRecordFromLegacy(legacy.items)
    publishRecord(memoryRecord, "memory")
    return
  }

  try {
    const record = await db.transaction(
      "rw",
      db.shoppingCarts,
      async (): Promise<StoredShoppingCart | null> => {
        const stored = await db.shoppingCarts.get(CART_RECORD_ID)
        if (stored) return stored
        if (legacy.status === "unsupported") return null
        const migrated = createRecordFromLegacy(legacy.items)
        await db.shoppingCarts.put(migrated)
        return migrated
      }
    )
    if (!record) {
      memoryRecord = createRecordFromLegacy([])
      publishRecord(memoryRecord, "memory")
      installResumeListeners()
      return
    }
    const current = (await removeWaitingFromStoredCart()) ?? record
    let restored: CanonicalCartRecord
    try {
      restored = await restoreStoredRecord(current)
    } catch (error) {
      if (!(error instanceof CartVerificationUnavailableError)) throw error
      // Keep the cart visible, with no action proof. Resume refresh can retry.
      restored = parseStoredRecord(current)
    }
    publishRecord(restored, "persistent")
    if (legacy.status !== "unsupported") {
      markLegacyCutover(record.migratedAt)
    }
    unsubscribeFromCanonical ??= subscribeToShoppingCartChanges({
      onChange: () => void enqueue(refreshCanonical),
      onError: () => {
        // Focus/pageshow reconciliation remains available after observer error.
      },
    })
    installResumeListeners()
  } catch {
    memoryRecord = createRecordFromLegacy(legacy.items)
    publishRecord(memoryRecord, "memory")
    // A bought-batch removal waiting from an earlier load is retried on resume.
    installResumeListeners()
  }
}

function initializeCartRepository(): Promise<void> {
  initialization ??= initialize()
  return initialization
}

export function getCartRepositorySnapshot(): CartRepositorySnapshot {
  void initializeCartRepository()
  return snapshot
}

export function subscribeToCartRepository(listener: () => void): () => void {
  listeners.add(listener)
  void initializeCartRepository()
  return () => listeners.delete(listener)
}

export async function mutateCartWithFactory(
  createMutation: () => RecordMutation,
  requireProductEvidence = true,
  purchase?: CartPurchaseBatches
): Promise<CartMutationResult> {
  await initializeCartRepository()
  return enqueue(async () => {
    const mutation = createMutation()
    const inMemory = (record: CanonicalCartRecord) =>
      purchase ? removeFromMemory(record, purchase) : mutation(record)
    if (snapshot.persistenceMode === "memory") {
      const record = cloneRecord(memoryRecord ?? createEmptyRecord())
      const before = materializeLines(record.lines)
      const changed = inMemory(record)
      if (changed) {
        record.revision += 1
        record.updatedAt = Date.now()
        memoryRecord = record
        publishRecord(record, "memory")
      }
      if (purchase) keepPurchaseRemoved(purchase)
      return { before, after: materializeLines(record.lines), changed }
    }

    let before: CartItem[] = []
    let after: CartItem[] = []
    let changed = false
    try {
      const committed = await withCanonicalRecord(
        async (record, stored): Promise<CanonicalCartRecord> => {
          before = materializeLines(record.lines)
          changed = mutation(record)
          if (changed) {
            record.revision += 1
            record.updatedAt = Date.now()
            await db.shoppingCarts.put(
              keepUnreadableLines(
                requireProductEvidence
                  ? record
                  : preserveStoredProductEvidence(record, stored),
                stored
              )
            )
          }
          after = materializeLines(record.lines)
          return record
        },
        requireProductEvidence
      )
      publishRecord(committed, "persistent")
      return { before, after, changed }
    } catch (error) {
      if (error instanceof CartVerificationUnavailableError) throw error
      const record = fallBackToMemory()
      before = materializeLines(record.lines)
      changed = inMemory(record)
      if (changed) {
        record.revision += 1
        record.updatedAt = Date.now()
      }
      memoryRecord = record
      after = materializeLines(record.lines)
      publishRecord(record, "memory")
      if (purchase) keepPurchaseRemoved(purchase)
      return { before, after, changed }
    }
  })
}

/**
 * Storage failed: keep the cart usable in this tab, from the stored cart it
 * showed last, without representing the fallback as durable or cross-tab
 * safe. Which batches came from there is kept for purchases from it.
 */
function fallBackToMemory(): CanonicalCartRecord {
  unsubscribeFromCanonical?.()
  unsubscribeFromCanonical = null
  if (publishedRecord && snapshot.persistenceMode === "persistent") {
    memoryFork = {
      migratedAt: publishedRecord.migratedAt,
      batches: new Set(
        publishedRecord.lines.flatMap((line) =>
          line.batches.map((batch) => batchKey(line.id, batch.id))
        )
      ),
    }
  }
  return cloneRecord(
    publishedRecord ??
      memoryRecord ??
      createMemoryRecordFromSnapshot(snapshot.items)
  )
}

function readWaitingRemovals(): WaitingRemoval[] {
  try {
    const raw = getLocalStorage()?.getItem(WAITING_REMOVALS_KEY)
    const value: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(value)
      ? value.filter(
          (entry): entry is WaitingRemoval =>
            isRecord(entry) &&
            Number.isSafeInteger(entry.migratedAt) &&
            Array.isArray(entry.batches) &&
            entry.batches.every((key) => typeof key === "string") &&
            (entry.quantities === undefined ||
              (Array.isArray(entry.quantities) &&
                entry.quantities.length === entry.batches.length &&
                entry.quantities.every(
                  (quantity) => Number.isSafeInteger(quantity) && quantity > 0
                ))) &&
            (entry.id === undefined || typeof entry.id === "string")
        )
      : []
  } catch {
    return []
  }
}

function writeWaitingRemovals(entries: WaitingRemoval[]): void {
  try {
    const storage = getLocalStorage()
    if (entries.length === 0) storage?.removeItem(WAITING_REMOVALS_KEY)
    else storage?.setItem(WAITING_REMOVALS_KEY, JSON.stringify(entries))
  } catch {
    // The queued write still tries a new entry once; later retries are lost.
  }
}

/**
 * A purchase consumed while this tab's cart is in memory. A claim captured
 * from a stored cart removes here only the batches this tab read from that
 * stored cart: batches added here since may carry the same ids as the ones
 * bought.
 */
function removeFromMemory(
  record: CanonicalCartRecord,
  purchase: CartPurchaseBatches
): boolean {
  if (!isFromCart(purchase, record.migratedAt)) return false
  const fork = memoryFork
  const allocations =
    purchase.cartMigratedAt === undefined
      ? purchase.allocations
      : purchase.allocations.map(({ lineId, batches }) => ({
          lineId,
          batches: batches.filter(
            (batch) =>
              fork !== null &&
              fork.migratedAt === purchase.cartMigratedAt &&
              fork.batches.has(batchKey(lineId, batch.id))
          ),
        }))
  return removeAllocatedBatches(record, allocations)
}

/**
 * A purchase while this tab's cart is in memory: the bought quantities are
 * taken out of the stored cart too, next in the queue if storage works
 * again, else on a later resume or load. A claim captured from a stored cart
 * names that cart's batches, all of them; one captured from this tab's
 * in-memory cart names it only for the batches the tab read from its stored
 * cart (batches added in memory were never stored). The order flow does not
 * wait on the write.
 */
function keepPurchaseRemoved(purchase: CartPurchaseBatches): void {
  const fork = memoryFork
  const migratedAt = purchase.cartMigratedAt ?? fork?.migratedAt
  if (migratedAt === undefined) return
  const taken = purchase.allocations.flatMap(({ lineId, batches }) =>
    batches.flatMap((batch) => {
      const key = batchKey(lineId, batch.id)
      return purchase.cartMigratedAt !== undefined || fork?.batches.has(key)
        ? [{ key, quantity: batch.quantity }]
        : []
    })
  )
  if (taken.length === 0) return
  const entry: WaitingRemoval = {
    migratedAt,
    batches: taken.map(({ key }) => key),
    quantities: taken.map(({ quantity }) => quantity),
    id: crypto.randomUUID(),
  }
  writeWaitingRemovals([...readWaitingRemovals(), entry])
  void enqueue(() => removeWaitingFromStoredCart(entry))
}

/**
 * Take the waiting bought quantities out of the stored cart (a batch left
 * empty goes), each removal once: its id is recorded in the same write.
 * Returns the stored value written, or null when nothing was written.
 */
async function removeWaitingFromStoredCart(
  entry?: WaitingRemoval
): Promise<StoredShoppingCart | null> {
  const waiting = readWaitingRemovals()
  const same = (other: WaitingRemoval) =>
    JSON.stringify(other) === JSON.stringify(entry)
  // localStorage may have refused the new entry; it is still tried once.
  if (entry && !waiting.some(same)) waiting.push(entry)
  if (waiting.length === 0) return null
  let written: StoredShoppingCart | null
  try {
    written = await withCanonicalRecord(async (record, stored) => {
      const applied = Array.isArray(record.appliedRemovals)
        ? record.appliedRemovals
        : []
      const removals = waiting.filter(
        (removal) =>
          removal.migratedAt === record.migratedAt &&
          !(removal.id && applied.includes(removal.id))
      )
      const bought = new Map<string, number>()
      for (const removal of removals)
        removal.batches.forEach((key, index) =>
          bought.set(
            key,
            (bought.get(key) ?? 0) +
              (removal.quantities?.[index] ?? Number.MAX_SAFE_INTEGER)
          )
        )
      let changed = false
      for (const line of record.lines) {
        line.batches = line.batches.flatMap((batch) => {
          const taken = bought.get(batchKey(line.id, batch.id)) ?? 0
          if (taken <= 0) return [batch]
          changed = true
          return batch.quantity > taken
            ? [{ ...batch, quantity: batch.quantity - taken }]
            : []
        })
      }
      if (!changed) return null
      record.lines = record.lines.filter((line) => line.batches.length > 0)
      record.appliedRemovals = [
        ...applied,
        ...removals.flatMap((removal) => (removal.id ? [removal.id] : [])),
      ].slice(-APPLIED_REMOVALS_KEPT)
      record.revision += 1
      record.updatedAt = Date.now()
      const next = keepUnreadableLines(
        preserveStoredProductEvidence(record, stored),
        stored
      )
      await db.shoppingCarts.put(next)
      return next
    }, false)
  } catch {
    return null
  }
  // Done, or for a stored cart that has since been replaced.
  const done = new Set(waiting.map((removal) => JSON.stringify(removal)))
  writeWaitingRemovals(
    readWaitingRemovals().filter(
      (removal) => !done.has(JSON.stringify(removal))
    )
  )
  return written
}

export function mutateObservedCart(
  createMutation: (observed: CanonicalCartRecord) => RecordMutation
): Promise<CartMutationResult> {
  const observed = cloneRecord(
    publishedRecord ??
      memoryRecord ??
      createMemoryRecordFromSnapshot(snapshot.items)
  )
  return mutateCartWithFactory(() => createMutation(observed), false)
}

/** Install one resolved delivery purchase under the same revision-checked IDB transaction. */
export async function installCheckoutIntentPurchase(
  proposed: readonly CartItem[],
  expectedRevision: number,
  replaceExisting: boolean
): Promise<CheckoutIntentInstallResult> {
  await initializeCartRepository()
  return enqueue(async () => {
    if (snapshot.persistenceMode !== "persistent")
      return { status: "storage_unavailable" }
    const incoming = groupCartPurchases([...proposed])
    if (
      incoming.length !== 1 ||
      proposed.length === 0 ||
      proposed.length > 20 ||
      !Number.isSafeInteger(expectedRevision) ||
      expectedRevision < 0 ||
      new Set(proposed.map((item) => item.productId)).size !==
        proposed.length ||
      proposed.some(
        (item) =>
          !Number.isSafeInteger(item.quantity) ||
          item.quantity < 1 ||
          item.quantity > 99 ||
          item.merchantPubkey !== incoming[0]?.merchantPubkey ||
          (item.stock !== undefined && item.quantity > item.stock)
      ) ||
      proposed.reduce((sum, item) => sum + item.quantity, 0) > 100
    ) {
      return { status: "invalid_purchase" }
    }
    try {
      const outcome = await withCanonicalRecord(async (record, stored) => {
        if (record.revision !== expectedRevision)
          return { status: "revision_conflict" } as const
        const merchant = incoming[0]!.merchantPubkey
        const existing = groupCartPurchases(
          materializeLines(record.lines)
        ).find((group) => group.merchantPubkey === merchant)
        const same =
          existing?.items.length === proposed.length &&
          proposed.every((item) =>
            existing.items.some(
              (current) =>
                current.productId === item.productId &&
                current.quantity === item.quantity
            )
          )
        if (existing && !same && !replaceExisting)
          return { status: "cart_conflict" } as const

        if (same && existing) {
          const byProduct = new Map(
            proposed.map((item) => [item.productId, item])
          )
          let refreshed = false
          for (const line of record.lines) {
            if (
              line.item.merchantPubkey !== merchant ||
              !byProduct.has(line.item.productId)
            )
              continue
            const next = selectCartItemSnapshot(
              line.item,
              sanitizeCartItemImage(byProduct.get(line.item.productId)!)
            )
            refreshed ||= JSON.stringify(next) !== JSON.stringify(line.item)
            line.item = next
          }
          if (!refreshed)
            return {
              status: "unchanged",
              purchaseId: existing.id,
              revision: record.revision,
              record,
            } as const
        } else {
          const removed = new Set(
            (existing?.items ?? []).flatMap((item) =>
              item.cartLineId ? [item.cartLineId] : []
            )
          )
          const merchantAddedAt =
            existing?.merchantAddedAt ??
            getMerchantAddedAt(record, merchant) ??
            Date.now()
          record.lines = record.lines.filter((line) => !removed.has(line.id))
          for (const item of proposed) {
            const id = takeId(record, "line")
            record.lines.push({
              id,
              item: sanitizeCartItemImage({
                ...item,
                cartLineId: id,
                merchantAddedAt,
              }),
              batches: [
                { id: takeId(record, "batch"), quantity: item.quantity },
              ],
            })
          }
        }
        record.revision += 1
        record.updatedAt = Date.now()
        await db.shoppingCarts.put(keepUnreadableLines(record, stored))
        const purchase = groupCartPurchases(
          materializeLines(record.lines)
        ).find((group) => group.merchantPubkey === merchant)
        return {
          status: same ? "refreshed" : "installed",
          purchaseId: purchase!.id,
          revision: record.revision,
          record,
        } as const
      })
      if (
        outcome.status === "installed" ||
        outcome.status === "refreshed" ||
        outcome.status === "unchanged"
      ) {
        publishRecord(outcome.record, "persistent")
        return {
          status: outcome.status,
          purchaseId: outcome.purchaseId,
          revision: outcome.revision,
        }
      }
      return outcome
    } catch {
      return { status: "storage_unavailable" }
    }
  })
}

async function readCurrentRecord(): Promise<CanonicalCartRecord> {
  await initializeCartRepository()
  if (snapshot.persistenceMode === "memory") {
    return cloneRecord(memoryRecord ?? createEmptyRecord())
  }
  try {
    return await loadCanonicalRecord()
  } catch (error) {
    if (error instanceof CartVerificationUnavailableError) throw error
    memoryRecord = fallBackToMemory()
    publishRecord(memoryRecord, "memory")
    return cloneRecord(memoryRecord)
  }
}

export async function captureCartPurchase(
  purchaseId: string,
  reviewedItems: readonly CartItem[]
): Promise<CartPurchaseClaim> {
  return enqueue(async () => {
    const record = await readCurrentRecord()
    const stored = snapshot.persistenceMode === "persistent"
    if (stored) {
      // Capture may observe a newer commit before this tab's live-query
      // notification arrives. Retain that exact batch identity so a later
      // persistence failure can consume the reviewed purchase in memory.
      publishRecord(record, "persistent")
    }
    const purchase = groupCartPurchases(materializeLines(record.lines)).find(
      (group) => group.id === purchaseId
    )
    const reviewFingerprint = getCartReviewFingerprint(reviewedItems)
    if (
      !purchase ||
      getCartReviewFingerprint(purchase.items) !== reviewFingerprint
    ) {
      throw new CartChangedDuringCheckoutError()
    }
    const lineIds = new Set(
      purchase.items.flatMap((item) =>
        item.cartLineId ? [item.cartLineId] : []
      )
    )
    return {
      purchaseId,
      reviewFingerprint,
      ...(stored ? { cartMigratedAt: record.migratedAt } : {}),
      allocations: record.lines
        .filter((line) => lineIds.has(line.id))
        .map((line) => ({
          lineId: line.id,
          batches: line.batches.map((batch) => ({ ...batch })),
        })),
    }
  })
}

/** The batches were taken from this cart, or from no stored cart in particular. */
function isFromCart(purchase: CartPurchaseBatches, migratedAt: number) {
  return (purchase.cartMigratedAt ?? migratedAt) === migratedAt
}

/**
 * Remove a placed order's purchase: exactly the batches captured for it, and
 * only from the cart they were captured from. Batches already gone are a
 * no-op, so consuming the same purchase again removes nothing.
 */
export function consumeCartPurchase(
  claim: CartPurchaseBatches
): Promise<CartMutationResult> {
  return mutateCartWithFactory(
    () => (record) =>
      isFromCart(claim, record.migratedAt) &&
      removeAllocatedBatches(record, claim.allocations),
    false,
    claim
  )
}
