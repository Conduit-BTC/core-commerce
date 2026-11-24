import {
  groupCartPurchases,
  isSameCartLineFulfillment,
  type CartItemIdentity,
  type CartItemInput,
  type CartItemStockEvidence,
} from "../../protocol/cart/cart-model"
import {
  getMerchantAddedAt,
  hasStrictlyNewerProductRevision,
  materializeLines,
  sanitizeCartItemImage,
  selectCartItemSnapshot,
  takeId,
  type CanonicalCartRecord,
  type CartLine,
  type CartMutationResult,
  type CartPurchaseClaim,
  type RecordMutation,
} from "../../protocol/cart/cart-repository-rules"
import { orderItemFulfillmentSchema } from "../../protocol/orders/order-schema"
import {
  mutateCartWithFactory,
  mutateObservedCart,
} from "../../platform-web/storage-dexie/shopping-cart-repository"

function mutateCart(mutation: RecordMutation): Promise<CartMutationResult> {
  return mutateCartWithFactory(() => mutation)
}

function findLineIndex(
  record: CanonicalCartRecord,
  identity: CartItemIdentity
): number {
  if (identity.cartLineId) {
    return record.lines.findIndex(
      (line) =>
        line.id === identity.cartLineId &&
        line.item.merchantPubkey === identity.merchantPubkey &&
        line.item.productId === identity.productId
    )
  }
  const matches = record.lines.flatMap((line, index) =>
    line.item.merchantPubkey === identity.merchantPubkey &&
    line.item.productId === identity.productId
      ? [index]
      : []
  )
  return matches.length === 1 ? matches[0]! : -1
}

function appendBatch(
  record: CanonicalCartRecord,
  line: CartLine,
  quantity: number
): void {
  line.batches.push({ id: takeId(record, "batch"), quantity })
}

function removeAllocatedBatches(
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

function productQuantity(
  record: CanonicalCartRecord,
  item: CartItemIdentity
): number {
  return record.lines
    .filter(
      (line) =>
        line.item.productId === item.productId &&
        line.item.merchantPubkey === item.merchantPubkey
    )
    .reduce(
      (sum, line) =>
        sum + line.batches.reduce((n, batch) => n + batch.quantity, 0),
      0
    )
}

export function addCartRepositoryItem(
  input: CartItemInput & { merchantAddedAt?: number },
  quantity = 1
): Promise<CartMutationResult> {
  return mutateCart((record) => {
    if (
      input.fulfillment !== undefined &&
      !orderItemFulfillmentSchema.safeParse(input.fulfillment).success
    ) {
      return false
    }
    const requested = Math.max(1, Math.floor(quantity))
    const sanitized = sanitizeCartItemImage({ ...input, quantity: requested })
    const index = record.lines.findIndex(
      (line) =>
        line.item.merchantPubkey === input.merchantPubkey &&
        line.item.productId === input.productId &&
        isSameCartLineFulfillment(line.item, sanitized)
    )
    if (index >= 0) {
      const line = record.lines[index]!
      const nextItem = selectCartItemSnapshot(line.item, sanitized)
      if (
        nextItem.stock === 0 ||
        (typeof nextItem.stock === "number" &&
          productQuantity(record, input) + requested > nextItem.stock)
      ) {
        return false
      }
      line.item = nextItem
      appendBatch(record, line, requested)
      return true
    }

    if (
      sanitized.stock === 0 ||
      (typeof sanitized.stock === "number" &&
        productQuantity(record, input) + requested > sanitized.stock)
    ) {
      return false
    }
    const lineId = takeId(record, "line")
    const merchantAddedAt =
      getMerchantAddedAt(record, input.merchantPubkey) ??
      input.merchantAddedAt ??
      Date.now()
    const line: CartLine = {
      id: lineId,
      item: { ...sanitized, merchantAddedAt },
      batches: [],
    }
    appendBatch(record, line, requested)
    record.lines.push(line)
    return true
  })
}

export function incrementCartRepositoryItem(
  identity: CartItemIdentity,
  quantity = 1,
  currentStockEvidence?: CartItemStockEvidence
): Promise<CartMutationResult> {
  return mutateCart((record) => {
    const index = findLineIndex(record, identity)
    if (index < 0) return false
    const line = record.lines[index]!
    const requested = Math.max(1, Math.floor(quantity))
    const stock =
      currentStockEvidence === undefined
        ? line.item.stock
        : line.item.stock === undefined ||
            hasStrictlyNewerProductRevision(line.item, currentStockEvidence)
          ? currentStockEvidence.stock
          : currentStockEvidence.stock === undefined
            ? line.item.stock
            : Math.min(line.item.stock, currentStockEvidence.stock)
    if (
      typeof stock === "number" &&
      productQuantity(record, identity) + requested > stock
    ) {
      return false
    }
    appendBatch(record, line, requested)
    return true
  })
}

/**
 * Refresh a rendered line from current product evidence and increment it in one
 * transaction. The exact line incarnation is mandatory so a delayed product
 * action cannot recreate a line that another tab removed.
 */
export function refreshAndIncrementCartRepositoryItem(
  identity: CartItemIdentity,
  input: CartItemInput,
  quantity = 1
): Promise<CartMutationResult> {
  return mutateCart((record) => {
    if (!identity.cartLineId) return false
    const index = findLineIndex(record, identity)
    if (index < 0) return false

    const line = record.lines[index]!
    const requested = Math.max(1, Math.floor(quantity))
    const current = line.batches.reduce((sum, batch) => sum + batch.quantity, 0)
    const sanitized = sanitizeCartItemImage({
      ...input,
      quantity: current,
    })
    if (
      sanitized.merchantPubkey !== line.item.merchantPubkey ||
      sanitized.productId !== line.item.productId ||
      !isSameCartLineFulfillment(line.item, sanitized)
    ) {
      return false
    }

    const nextItem = selectCartItemSnapshot(line.item, sanitized)
    if (
      nextItem.stock === 0 ||
      (typeof nextItem.stock === "number" &&
        productQuantity(record, input) + requested > nextItem.stock)
    ) {
      return false
    }

    line.item = nextItem
    appendBatch(record, line, requested)
    return true
  })
}

export function decrementCartRepositoryItem(
  identity: CartItemIdentity
): Promise<CartMutationResult> {
  return mutateObservedCart((observed) => {
    const observedIndex = findLineIndex(observed, identity)
    const observedLine = observed.lines[observedIndex]
    const observedBatchIds =
      observedLine?.batches.map((batch) => batch.id).reverse() ?? []
    return (record) => {
      if (!observedLine || observedBatchIds.length === 0) return false
      const index = record.lines.findIndex(
        (line) => line.id === observedLine.id
      )
      if (index < 0) return false
      const line = record.lines[index]!
      const batchIndex = observedBatchIds.reduce(
        (match, batchId) =>
          match >= 0
            ? match
            : line.batches.findIndex((batch) => batch.id === batchId),
        -1
      )
      if (batchIndex < 0) return false
      const batch = line.batches[batchIndex]!
      if (batch.quantity > 1) batch.quantity -= 1
      else line.batches.splice(batchIndex, 1)
      if (line.batches.length === 0) record.lines.splice(index, 1)
      return true
    }
  })
}

export function removeCartRepositoryItem(
  identity: CartItemIdentity
): Promise<CartMutationResult> {
  return mutateObservedCart((observed) => {
    const observedIndex = findLineIndex(observed, identity)
    const observedLine = observed.lines[observedIndex]
    const allocations = observedLine
      ? [
          {
            lineId: observedLine.id,
            batches: observedLine.batches.map((batch) => ({ ...batch })),
          },
        ]
      : []
    return (record) => removeAllocatedBatches(record, allocations)
  })
}

export function clearCartRepository(): Promise<CartMutationResult> {
  return mutateObservedCart((observed) => {
    const allocations = observed.lines.map((line) => ({
      lineId: line.id,
      batches: line.batches.map((batch) => ({ ...batch })),
    }))
    return (record) => removeAllocatedBatches(record, allocations)
  })
}

export function clearCartRepositoryPurchase(
  purchaseId: string
): Promise<CartMutationResult> {
  return mutateObservedCart((observed) => {
    const purchase = groupCartPurchases(materializeLines(observed.lines)).find(
      (group) => group.id === purchaseId
    )
    const lineIds = new Set(
      (purchase?.items ?? []).flatMap((item) =>
        item.cartLineId ? [item.cartLineId] : []
      )
    )
    const allocations = observed.lines
      .filter((line) => lineIds.has(line.id))
      .map((line) => ({
        lineId: line.id,
        batches: line.batches.map((batch) => ({ ...batch })),
      }))
    return (record) => removeAllocatedBatches(record, allocations)
  })
}

export function consumeCartPurchase(
  claim: CartPurchaseClaim
): Promise<CartMutationResult> {
  return mutateCartWithFactory(
    () => (record) => removeAllocatedBatches(record, claim.allocations),
    false
  )
}
