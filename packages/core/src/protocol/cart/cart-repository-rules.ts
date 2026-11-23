import { compareReplaceableEventFrontiers } from "../kernel/signed-event"
import { normalizePublicMediaUrl } from "../network/network-target-safety"
import { isFiatCurrencyCode } from "../pricing"
import { getCartCommerceFingerprint, type CartItem } from "./cart-model"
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
  allocations: Array<{
    lineId: string
    batches: CartQuantityBatch[]
  }>
}

export type CheckoutIntentInstallResult =
  | { status: "installed" | "unchanged"; purchaseId: string; revision: number }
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
