import type { CommerceProductRecord } from "./product-selection"
import type { SignedPublicNostrEvent } from "../kernel/signed-event"

export const MAX_STORED_STOCK_DECISIONS = 500

/** The largest stock count a listing or the seller's inventory holds (a ceiling in ../limits). */
export { MAX_STOCK } from "../limits"

export type ProductStockDecisionKind = "applied" | "declined" | "unpublished"

export interface ProductStockDecision {
  kind: ProductStockDecisionKind
  decidedAt: number
  /** Latest unresolved order-relative state, preserved across listing refetches. */
  adjustment?: OrderStockAdjustment
  /** Exact locally applied revision that received no relay ACK. */
  localEventId?: string
}

export interface PendingProductStockDelivery {
  orderId: string
  adjustment: OrderStockAdjustment
  signedEvent: SignedPublicNostrEvent
  savedAt: number
}

/** Whether the saved decision already settled this pending stock delivery. */
export function isPendingStockDeliverySettled(
  pending: Pick<PendingProductStockDelivery, "signedEvent">,
  decision: ProductStockDecision | null | undefined
): boolean {
  return (
    decision?.kind === "applied" ||
    (decision?.kind === "unpublished" &&
      decision.localEventId === pending.signedEvent.id)
  )
}

interface OrderStockItem {
  productId: string
  quantity: number
}

export interface OrderStockAdjustment {
  key: string
  addressId: string
  sourceEventId: string
  title: string
  quantity: number
  currentStock: number
  nextStock: number
  shortfall: number
  /** Custom targets are final merchant assertions and do not carry a residual decrement. */
  targetMode?: "custom"
}

export type OrderStockTargetMode = "calculated" | "custom"

function normalizeLookupId(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export function isPlainStockInput(value: string): boolean {
  return /^\d*$/.test(value)
}

export function getProductStockInputError(value: string): string | null {
  const normalized = value.trim()
  if (!normalized) return null
  if (!/^\d+$/.test(normalized)) {
    return "Stock must be a whole number or left blank."
  }

  const stock = Number(normalized)
  if (!Number.isSafeInteger(stock) || stock < 0) {
    return "Stock must be a non-negative safe integer."
  }
  return null
}

export function parseProductStockInput(value: string): number | undefined {
  const normalized = value.trim()
  if (!normalized) return undefined

  const error = getProductStockInputError(normalized)
  if (error) throw new Error(error)
  return Number(normalized)
}

export function getOrderStockDecisionKey(
  orderId: string,
  productAddressId: string
): string {
  return `${encodeURIComponent(orderId.trim())}:${encodeURIComponent(
    productAddressId.trim()
  )}`
}

export function applyOrderStockTarget(
  adjustment: OrderStockAdjustment,
  stock: number,
  targetMode: OrderStockTargetMode
): OrderStockAdjustment {
  if (!Number.isSafeInteger(stock) || stock < 0) {
    throw new Error("Stock must be a non-negative safe integer.")
  }

  if (targetMode === "calculated") {
    if (stock !== adjustment.nextStock) {
      throw new Error("Calculated stock must match the order adjustment.")
    }
    return adjustment
  }
  return {
    ...adjustment,
    nextStock: stock,
    targetMode: "custom",
  }
}

function doesOrderStockDecisionCoverAdjustment(input: {
  adjustment: OrderStockAdjustment
  persistedDecision: ProductStockDecision | null
}): boolean {
  const persistedAdjustment = input.persistedDecision?.adjustment
  if (!input.persistedDecision) return false
  if (!persistedAdjustment) return true
  if (
    persistedAdjustment.key !== input.adjustment.key ||
    persistedAdjustment.addressId !== input.adjustment.addressId
  ) {
    return false
  }
  if (input.persistedDecision.kind !== "applied") return true
  return getOrderStockDecisionFollowUpAdjustment(input) === null
}

/** Re-sign only the exact locally applied stock revision, never the order decrement. */
export function getUnpublishedOrderStockRepublishAdjustment(input: {
  adjustment: OrderStockAdjustment
  persistedDecision: ProductStockDecision | null
  record: CommerceProductRecord
}): OrderStockAdjustment {
  const decision = input.persistedDecision
  const applied = decision?.adjustment
  if (
    decision?.kind !== "unpublished" ||
    !applied ||
    applied.key !== input.adjustment.key ||
    applied.addressId !== input.adjustment.addressId ||
    input.record.addressId !== applied.addressId ||
    input.record.product.id !== applied.addressId ||
    input.record.eventId !== decision.localEventId ||
    input.record.product.stock !== applied.nextStock
  ) {
    throw new Error(
      "The rejected local stock revision is no longer current. Review the listing before publishing again."
    )
  }
  return applied
}

function getOrderStockDecisionFollowUpAdjustment(input: {
  adjustment: OrderStockAdjustment
  persistedDecision: ProductStockDecision | null
}): OrderStockAdjustment | null {
  const persistedAdjustment = input.persistedDecision?.adjustment
  if (
    input.persistedDecision?.kind !== "applied" ||
    !persistedAdjustment ||
    persistedAdjustment.key !== input.adjustment.key ||
    persistedAdjustment.addressId !== input.adjustment.addressId ||
    persistedAdjustment.targetMode === "custom" ||
    persistedAdjustment.shortfall <= 0 ||
    input.adjustment.sourceEventId === persistedAdjustment.sourceEventId ||
    input.adjustment.currentStock <= persistedAdjustment.nextStock
  ) {
    return null
  }

  const quantity = persistedAdjustment.shortfall
  const currentStock = input.adjustment.currentStock
  const nextStock = Math.max(0, currentStock - quantity)
  const shortfall = Math.max(0, quantity - currentStock)
  return {
    ...input.adjustment,
    quantity,
    currentStock,
    nextStock,
    shortfall,
  }
}

export function isOrderStockAdjustmentMutationDisabled(input: {
  adjustment: OrderStockAdjustment
  persistedDecision: ProductStockDecision | null
  hasPendingDelivery: boolean
  hasSessionDecision: boolean
}): boolean {
  return (
    input.hasPendingDelivery ||
    input.hasSessionDecision ||
    doesOrderStockDecisionCoverAdjustment(input)
  )
}

export function shouldShowOrderStockAdjustment(input: {
  adjustment: OrderStockAdjustment
  orderStatus: string | null | undefined
  hasSessionDecision: boolean
  persistedDecision: ProductStockDecision | null
}): boolean {
  if (input.persistedDecision?.kind === "unpublished") return true
  if (
    input.orderStatus === "cancelled" ||
    input.orderStatus === "complete" ||
    input.orderStatus === "delivered" ||
    input.orderStatus === "refund_requested"
  ) {
    return false
  }
  if (
    input.persistedDecision &&
    doesOrderStockDecisionCoverAdjustment({
      adjustment: input.adjustment,
      persistedDecision: input.persistedDecision,
    })
  ) {
    return (
      input.persistedDecision.kind === "applied" &&
      input.persistedDecision.adjustment?.targetMode !== "custom" &&
      (input.persistedDecision.adjustment?.shortfall ?? 0) > 0
    )
  }
  return !input.hasSessionDecision
}

export function getOrderStockAdjustmentForDisplay(input: {
  adjustment: OrderStockAdjustment
  persistedDecision: ProductStockDecision | null
}): OrderStockAdjustment {
  const followUpAdjustment = getOrderStockDecisionFollowUpAdjustment(input)
  if (followUpAdjustment) return followUpAdjustment
  const persistedAdjustment = input.persistedDecision?.adjustment
  if (input.persistedDecision?.kind === "unpublished" && persistedAdjustment) {
    return persistedAdjustment
  }
  if (
    input.persistedDecision?.kind === "applied" &&
    persistedAdjustment &&
    persistedAdjustment.targetMode !== "custom" &&
    persistedAdjustment.shortfall > 0 &&
    doesOrderStockDecisionCoverAdjustment(input)
  ) {
    return persistedAdjustment
  }
  return input.adjustment
}

export function buildOrderStockAdjustments(input: {
  orderId: string
  merchantPubkey: string
  items: OrderStockItem[]
  productRecords: CommerceProductRecord[]
}): OrderStockAdjustment[] {
  const merchantPubkey = input.merchantPubkey.trim()
  if (!merchantPubkey || !input.orderId.trim()) return []

  const recordsByLookupId = new Map<string, CommerceProductRecord>()
  for (const record of input.productRecords) {
    if (record.product.pubkey !== merchantPubkey) continue
    if (
      record.product.type !== "simple" &&
      record.product.type !== "variation"
    ) {
      continue
    }
    if (!record.dTag) continue
    if (
      typeof record.product.stock !== "number" ||
      !Number.isSafeInteger(record.product.stock) ||
      record.product.stock < 0
    ) {
      continue
    }

    for (const id of [record.addressId, record.product.id, record.eventId]) {
      recordsByLookupId.set(normalizeLookupId(id), record)
    }
  }

  const quantitiesByAddress = new Map<
    string,
    { record: CommerceProductRecord; quantity: number }
  >()
  const unsafeQuantityAddresses = new Set<string>()
  for (const item of input.items) {
    if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0) continue
    const record = recordsByLookupId.get(normalizeLookupId(item.productId))
    if (!record) continue
    if (unsafeQuantityAddresses.has(record.addressId)) continue

    const current = quantitiesByAddress.get(record.addressId)
    const quantity = (current?.quantity ?? 0) + item.quantity
    if (!Number.isSafeInteger(quantity)) {
      quantitiesByAddress.delete(record.addressId)
      unsafeQuantityAddresses.add(record.addressId)
      continue
    }
    quantitiesByAddress.set(record.addressId, {
      record,
      quantity,
    })
  }

  const adjustments: OrderStockAdjustment[] = []
  for (const { record, quantity } of quantitiesByAddress.values()) {
    const currentStock = record.product.stock!
    const nextStock = Math.max(0, currentStock - quantity)
    const shortfall = Math.max(0, quantity - currentStock)

    adjustments.push({
      key: getOrderStockDecisionKey(input.orderId, record.addressId),
      addressId: record.addressId,
      sourceEventId: record.eventId,
      title: record.product.title,
      quantity,
      currentStock,
      nextStock,
      shortfall,
    })
  }

  return adjustments.sort((left, right) =>
    left.title.localeCompare(right.title)
  )
}
