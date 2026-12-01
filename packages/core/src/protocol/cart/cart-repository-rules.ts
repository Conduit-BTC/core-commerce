import { compareReplaceableEventFrontiers } from "../kernel/signed-event"
import { normalizePublicMediaUrl } from "../network/network-target-safety"
import { isFiatCurrencyCode } from "../pricing"
import {
  getCartCommerceFingerprint,
  getCartItemKey,
  getCartLineFulfillmentId,
  type CartItem,
} from "./cart-model"
import type { StoredShoppingCart } from "./model"

export const LEGACY_CART_STORAGE_KEY = "conduit:cart"
export const CART_RECORD_ID = "market"
export const CART_RECORD_VERSION = 1
export const LEGACY_CART_CUTOVER_VERSION = 3

export type CartQuantityBatch = {
  id: string
  quantity: number
}

export type CartLine = {
  id: string
  item: CartItem
  batches: CartQuantityBatch[]
}

export type CanonicalCartRecord = Omit<StoredShoppingCart, "lines"> & {
  id: typeof CART_RECORD_ID
  version: typeof CART_RECORD_VERSION
  lines: CartLine[]
}

export type CartPersistenceMode = "persistent" | "memory"

export type CartRepositorySnapshot = {
  items: CartItem[]
  hydrated: boolean
  persistenceMode: CartPersistenceMode
  revision: number
  mutationSequence: number
}

export type CartPurchaseClaim = {
  purchaseId: string
  reviewFingerprint: string
  /**
   * The stored cart the batches were read from (its `migratedAt`): batch ids
   * are unique only within one stored cart. Absent for a purchase from this
   * tab's in-memory cart, whose ids another tab may store too.
   */
  cartMigratedAt?: number
  allocations: Array<{
    lineId: string
    batches: CartQuantityBatch[]
  }>
  /**
   * A purchase from this tab's in-memory cart: what it takes out of the
   * stored cart that cart was read from (none for batches added in memory).
   */
  storedRemoval?: CartStoredRemoval
}

/**
 * Quantities an order takes out of a stored cart, once: the cart records
 * `removalId` when it applies them, so the cleanup after the order and its
 * recovery in Orders, applying the same removal, never take them twice.
 */
export type CartStoredRemoval = {
  cartMigratedAt: number
  allocations: CartPurchaseClaim["allocations"]
  removalId: string
}

/**
 * What consuming a purchase removes: exactly these batches of that cart, or,
 * with a `removalId`, those quantities once.
 */
export type CartPurchaseBatches = Pick<
  CartPurchaseClaim,
  "cartMigratedAt" | "allocations" | "storedRemoval"
> & { removalId?: string }

/**
 * The batches an order keeps to consume later: a stored cart's, or the
 * stored removal of a purchase from an in-memory cart.
 */
export function getStoredPurchaseBatches(
  claim: CartPurchaseClaim
): CartPurchaseBatches | undefined {
  return claim.cartMigratedAt === undefined
    ? claim.storedRemoval
    : { cartMigratedAt: claim.cartMigratedAt, allocations: claim.allocations }
}

/** The removal a purchase takes out of a stored cart once, if it has one. */
export function getTrackedRemoval(
  purchase: CartPurchaseBatches
): CartStoredRemoval | undefined {
  const { cartMigratedAt, allocations, removalId } = purchase
  return (
    purchase.storedRemoval ??
    (cartMigratedAt === undefined || removalId === undefined
      ? undefined
      : { cartMigratedAt, allocations, removalId })
  )
}

export const cartBatchKey = (lineId: string, batchId: string) =>
  JSON.stringify([lineId, batchId])

/**
 * Bought quantities to take out of one stored cart (its `migratedAt`):
 * `quantities[i]` of `batches[i]` (a `cartBatchKey`), the whole batch in an
 * entry without them, as older builds wrote. The cart records `id` when it
 * applies one, so a replay subtracts nothing.
 */
export type CartRemoval = {
  migratedAt: number
  batches: string[]
  quantities?: number[]
  id?: string
}

export function toCartRemoval(removal: CartStoredRemoval): CartRemoval {
  const taken = removal.allocations.flatMap(({ lineId, batches }) =>
    batches.map((batch) => ({
      key: cartBatchKey(lineId, batch.id),
      quantity: batch.quantity,
    }))
  )
  return {
    migratedAt: removal.cartMigratedAt,
    batches: taken.map(({ key }) => key),
    quantities: taken.map(({ quantity }) => quantity),
    id: removal.removalId,
  }
}

/** Applied removal ids a stored cart keeps; far more than ever wait at once. */
const APPLIED_REMOVALS_KEPT = 32

/**
 * Take the removals for this cart out of it (a batch left empty goes), each
 * once: one whose id the cart recorded, or that came earlier in the list, is
 * skipped, and the ids applied are recorded. Whether anything was taken.
 */
export function applyCartRemovals(
  record: CanonicalCartRecord,
  waiting: readonly CartRemoval[]
): boolean {
  const applied = Array.isArray(record.appliedRemovals)
    ? record.appliedRemovals
    : []
  const seen = new Set(applied)
  const removals: CartRemoval[] = []
  for (const removal of waiting) {
    if (removal.migratedAt !== record.migratedAt) continue
    if (removal.id) {
      if (seen.has(removal.id)) continue
      seen.add(removal.id)
    }
    removals.push(removal)
  }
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
      const taken = bought.get(cartBatchKey(line.id, batch.id)) ?? 0
      if (taken <= 0) return [batch]
      changed = true
      return batch.quantity > taken
        ? [{ ...batch, quantity: batch.quantity - taken }]
        : []
    })
  }
  if (!changed) return false
  record.lines = record.lines.filter((line) => line.batches.length > 0)
  record.appliedRemovals = [
    ...applied,
    ...removals.flatMap((removal) => (removal.id ? [removal.id] : [])),
  ].slice(-APPLIED_REMOVALS_KEPT)
  return true
}

/**
 * `installed`: the link's purchase replaced or joined the cart; `refreshed`:
 * the cart already held it and its listing snapshots were updated; both raise
 * the revision. `unchanged`: nothing was written.
 */
export type CheckoutIntentInstallResult =
  | {
      status: "installed" | "refreshed" | "unchanged"
      purchaseId: string
      revision: number
    }
  | {
      status:
        | "cart_conflict"
        | "invalid_purchase"
        | "revision_conflict"
        | "storage_unavailable"
    }

export class CartChangedDuringCheckoutError extends Error {
  constructor() {
    super(
      "Your cart changed in another tab. Review this purchase again before ordering."
    )
    this.name = "CartChangedDuringCheckoutError"
  }
}

export type CartMutationResult = {
  before: CartItem[]
  after: CartItem[]
  changed: boolean
}

export type RecordMutation = (record: CanonicalCartRecord) => boolean

export function sanitizeCartItemImage(item: CartItem): CartItem {
  const image = normalizePublicMediaUrl(item.image)
  return { ...item, image: image ?? undefined }
}

export function hasStrictlyNewerProductRevision(
  current: Pick<CartItem, "productUpdatedAt" | "productEventId">,
  candidate: Pick<CartItem, "productUpdatedAt" | "productEventId">
): boolean {
  return (
    compareReplaceableEventFrontiers(
      {
        createdAt: candidate.productUpdatedAt,
        eventId: candidate.productEventId,
      },
      {
        createdAt: current.productUpdatedAt,
        eventId: current.productEventId,
      }
    ) > 0
  )
}

function hasStrictlyOlderProductRevision(
  current: Pick<CartItem, "productUpdatedAt" | "productEventId">,
  candidate: Pick<CartItem, "productUpdatedAt" | "productEventId">
): boolean {
  return (
    compareReplaceableEventFrontiers(
      {
        createdAt: candidate.productUpdatedAt,
        eventId: candidate.productEventId,
      },
      {
        createdAt: current.productUpdatedAt,
        eventId: current.productEventId,
      }
    ) < 0
  )
}

type SourceAmount = {
  amount: number
  currency: string
  normalizedCurrency: string
}

function hasSameQuoteDerivedSource(
  current: SourceAmount | undefined,
  candidate: SourceAmount | undefined
): boolean {
  return (
    current !== undefined &&
    candidate !== undefined &&
    current.amount > 0 &&
    isFiatCurrencyCode(current.normalizedCurrency) &&
    current.amount === candidate.amount &&
    current.currency === candidate.currency &&
    current.normalizedCurrency === candidate.normalizedCurrency
  )
}

function refreshQuoteDerivedFields(
  current: CartItem,
  candidate: CartItem
): CartItem {
  let next = current
  if (
    candidate.priceSats !== undefined &&
    hasSameQuoteDerivedSource(current.sourcePrice, candidate.sourcePrice)
  ) {
    next = { ...next, priceSats: candidate.priceSats }
  }
  if (
    candidate.shippingCostSats !== undefined &&
    hasSameQuoteDerivedSource(
      current.sourceShippingCost,
      candidate.sourceShippingCost
    )
  ) {
    next = { ...next, shippingCostSats: candidate.shippingCostSats }
  }
  return next
}

export function selectCartItemSnapshot(
  current: CartItem,
  candidate: CartItem
): CartItem {
  if (hasStrictlyNewerProductRevision(current, candidate)) {
    return {
      ...current,
      ...candidate,
      merchantAddedAt: current.merchantAddedAt,
    }
  }
  if (hasStrictlyOlderProductRevision(current, candidate)) return current
  return refreshQuoteDerivedFields(current, candidate)
}

/**
 * This tab's in-memory cart moved back into the stored cart once storage
 * works again, every line kept. `fork` holds the batches the memory cart was
 * read from, with their quantities then (less what purchases took out of
 * both since): such a batch keeps the stored cart's quantity, less what was
 * taken off it here; a batch added here is added to the stored line for the
 * same product, or as a new line. Without a fork of this stored cart (the
 * memory cart came from elsewhere), only lines the stored cart lacks are
 * added. Mutates `stored`; true when it changed.
 */
export function mergeMemoryCart(
  stored: CanonicalCartRecord,
  memory: CanonicalCartRecord,
  fork: { migratedAt: number; batches: ReadonlyMap<string, number> } | null
): boolean {
  const forked = fork?.migratedAt === stored.migratedAt ? fork.batches : null
  const lineKey = (item: CartItem) =>
    JSON.stringify([getCartItemKey(item), getCartLineFulfillmentId(item)])
  const kept = new Map<string, number>()
  let changed = false
  for (const line of memory.lines) {
    let target = stored.lines.find(
      (entry) => lineKey(entry.item) === lineKey(line.item)
    )
    if (target && !forked) continue
    for (const batch of line.batches) {
      const key = cartBatchKey(line.id, batch.id)
      if (forked?.has(key)) {
        kept.set(key, batch.quantity)
        continue
      }
      if (target) target.item = selectCartItemSnapshot(target.item, line.item)
      else {
        target = { id: takeId(stored, "line"), item: line.item, batches: [] }
        stored.lines.push(target)
      }
      target.batches.push({
        id: takeId(stored, "batch"),
        quantity: batch.quantity,
      })
      changed = true
    }
  }
  for (const [key, quantity] of forked ?? []) {
    let taken = quantity - (kept.get(key) ?? 0)
    for (const line of stored.lines)
      for (const batch of line.batches) {
        if (taken <= 0 || cartBatchKey(line.id, batch.id) !== key) continue
        const removed = Math.min(taken, batch.quantity)
        batch.quantity -= removed
        taken -= removed
        changed = true
      }
  }
  for (const line of stored.lines)
    line.batches = line.batches.filter((batch) => batch.quantity > 0)
  stored.lines = stored.lines.filter((line) => line.batches.length > 0)
  return changed
}

export function materializeLines(lines: readonly CartLine[]): CartItem[] {
  return lines.map((line) => ({
    ...line.item,
    cartLineId: line.id,
    quantity: line.batches.reduce((sum, batch) => sum + batch.quantity, 0),
  }))
}

export function takeId(
  record: CanonicalCartRecord,
  prefix: "line" | "batch"
): string {
  const id = `${prefix}:${record.nextSequence}`
  record.nextSequence += 1
  return id
}

/** Take the claimed quantity from each claimed batch; a line left empty goes. */
export function removeAllocatedBatches(
  record: CanonicalCartRecord,
  allocations: CartPurchaseClaim["allocations"]
): boolean {
  let changed = false
  for (const allocation of allocations) {
    const lineIndex = record.lines.findIndex(
      (line) => line.id === allocation.lineId
    )
    if (lineIndex < 0) continue
    const line = record.lines[lineIndex]!
    const quantityByBatch = new Map(
      allocation.batches.map((batch) => [batch.id, batch.quantity])
    )
    line.batches = line.batches.flatMap((batch) => {
      const consumed = quantityByBatch.get(batch.id) ?? 0
      if (consumed <= 0) return [batch]
      changed = true
      const remaining = batch.quantity - consumed
      return remaining > 0 ? [{ ...batch, quantity: remaining }] : []
    })
    if (line.batches.length === 0) record.lines.splice(lineIndex, 1)
  }
  return changed
}

export function getMerchantAddedAt(
  record: CanonicalCartRecord,
  merchantPubkey: string
): number | undefined {
  return record.lines.find(
    (line) => line.item.merchantPubkey === merchantPubkey
  )?.item.merchantAddedAt
}

export function getCartReviewFingerprint(items: readonly CartItem[]): string {
  return JSON.stringify([
    getCartCommerceFingerprint(items),
    items
      .map((item) => [item.cartLineId ?? null, item.quantity])
      .sort((left, right) => String(left[0]).localeCompare(String(right[0]))),
  ])
}
