import type { SignedPublicNostrEvent } from "../../protocol/kernel/signed-event"
import {
  MAX_STORED_STOCK_DECISIONS,
  type OrderStockAdjustment,
} from "../../protocol/catalog/product-stock"
import type {
  ProductStockDecisionStore,
  PendingProductStockDeliveryStore,
} from "../../platform-web/storage/product-stock-store"

/** All tabs must serialize stock checkpoint and decision map writes. */
export type MerchantStockLockRequest = <T>(
  name: string,
  task: () => Promise<T>
) => Promise<T>

export async function withMerchantStockLock<T>(
  merchantPubkey: string,
  task: () => T | Promise<T>,
  requestLock?: MerchantStockLockRequest | null
): Promise<T> {
  const normalizedMerchant = merchantPubkey.trim()
  if (!normalizedMerchant) {
    throw new Error("A merchant account is required for stock recovery")
  }
  const browserRequestLock: MerchantStockLockRequest | null =
    typeof navigator !== "undefined" && navigator.locks
      ? (name, lockedTask) =>
          navigator.locks.request(name, async (lock) => {
            if (!lock) throw new Error("Stock recovery lock was not acquired")
            return lockedTask()
          })
      : null
  const acquire = requestLock === undefined ? browserRequestLock : requestLock
  if (!acquire) {
    throw new Error(
      "This browser cannot coordinate stock updates across tabs. No product change was staged."
    )
  }
  return acquire(`conduit:merchant:order-stock:v1:${normalizedMerchant}`, () =>
    Promise.resolve().then(task)
  )
}

type SignedOrderStockCheckpointInput = {
  merchantPubkey: string
  orderId: string
  adjustment: OrderStockAdjustment
  signedEvent: SignedPublicNostrEvent
  expectedUnpublishedEventId: string | null
  assertCurrentWriteBaseline: () => Promise<void>
  decisionStore: ProductStockDecisionStore
  pendingStore: PendingProductStockDeliveryStore
  requestLock?: MerchantStockLockRequest | null
}

/** Reserve an exact signed stock revision before the generic listing outbox runs. */
export async function checkpointSignedOrderStockDelivery(
  input: SignedOrderStockCheckpointInput
): Promise<true> {
  return withMerchantStockLock(
    input.merchantPubkey,
    () => checkpointSignedOrderStockDeliveryWithHeldLock(input),
    input.requestLock
  )
}

/** Only call while the merchant stock Web Lock is already held. */
export async function checkpointSignedOrderStockDeliveryWithHeldLock(
  input: Omit<SignedOrderStockCheckpointInput, "requestLock">
): Promise<true> {
  // Another tab may have projected a newer stock revision while this tab
  // was signing or waiting for the lock.
  await input.assertCurrentWriteBaseline()
  const decision = input.decisionStore.getPersisted(
    input.merchantPubkey,
    input.orderId,
    input.adjustment.addressId
  )
  if (input.expectedUnpublishedEventId === null) {
    if (decision) {
      throw new Error("This order's stock was already handled")
    }
  } else if (
    decision?.kind !== "unpublished" ||
    decision.localEventId !== input.expectedUnpublishedEventId
  ) {
    throw new Error("This order's stock recovery changed in another tab")
  }

  const decisions = input.decisionStore.getPersistedForMerchant(
    input.merchantPubkey
  )
  if (
    decisions.some(
      (candidate) =>
        candidate.kind !== "declined" &&
        candidate.adjustment?.key !== input.adjustment.key &&
        candidate.adjustment?.addressId === input.adjustment.addressId &&
        candidate.adjustment.sourceEventId === input.adjustment.sourceEventId
    )
  ) {
    throw new Error(
      "Another order already updated this product revision. Refresh the listing before continuing."
    )
  }

  const allPending = input.pendingStore.getPersistedForMerchant(
    input.merchantPubkey
  )
  // Keep a final-decision slot for every outstanding signed checkpoint.
  // Otherwise a published stock update could never be finalized after
  // the bounded decision journal fills.
  const undecidedPendingKeys = new Set(
    allPending
      .filter(
        (pending) =>
          !input.decisionStore.getPersisted(
            input.merchantPubkey,
            pending.orderId,
            pending.adjustment.addressId
          )
      )
      .map((pending) => pending.adjustment.key)
  )
  const reservedDecisionSlots =
    decisions.length +
    undecidedPendingKeys.size +
    (decision || undecidedPendingKeys.has(input.adjustment.key) ? 0 : 1)
  if (reservedDecisionSlots > MAX_STORED_STOCK_DECISIONS) {
    throw new Error(
      "Stock decision storage is full. No product change was staged."
    )
  }

  const pendingForProduct = allPending.filter(
    (pending) => pending.adjustment.addressId === input.adjustment.addressId
  )
  for (const pending of pendingForProduct) {
    const pendingDecision = input.decisionStore.getPersisted(
      input.merchantPubkey,
      pending.orderId,
      pending.adjustment.addressId
    )
    if (
      pendingDecision?.kind === "applied" ||
      (pendingDecision?.kind === "unpublished" &&
        pendingDecision.localEventId === pending.signedEvent.id)
    ) {
      // The decision was committed first; a failed cleanup may leave an
      // old checkpoint in storage. Its final decision supersedes it even
      // when another cleanup attempt also fails.
      input.pendingStore.delete(
        input.merchantPubkey,
        pending.orderId,
        pending.adjustment.addressId,
        { requireDurable: true }
      )
      continue
    }
    if (
      pending.adjustment.key !== input.adjustment.key ||
      pending.signedEvent.id !== input.signedEvent.id ||
      JSON.stringify(pending.adjustment) !== JSON.stringify(input.adjustment)
    ) {
      throw new Error(
        "Another signed stock update for this product is awaiting delivery"
      )
    }
  }
  if (
    !input.pendingStore.set(
      input.merchantPubkey,
      {
        orderId: input.orderId,
        adjustment: input.adjustment,
        signedEvent: input.signedEvent,
      },
      { requireDurable: true }
    )
  ) {
    throw new Error(
      "Could not save the signed stock update for recovery. No product change was staged."
    )
  }
  return true as const
}

/** Retry only bytes already reserved for this order, never a stale tab's copy. */
export async function confirmExactPendingStockDelivery(input: {
  merchantPubkey: string
  orderId: string
  adjustment: OrderStockAdjustment
  signedEventId: string
  pendingStore: PendingProductStockDeliveryStore
  decisionStore: ProductStockDecisionStore
  requestLock?: MerchantStockLockRequest | null
}): Promise<true> {
  return withMerchantStockLock(
    input.merchantPubkey,
    () => {
      const pending = input.pendingStore
        .getPersistedForMerchant(input.merchantPubkey)
        .find((candidate) => candidate.adjustment.key === input.adjustment.key)
      const decision = input.decisionStore.getPersisted(
        input.merchantPubkey,
        input.orderId,
        input.adjustment.addressId
      )
      if (
        !pending ||
        pending.signedEvent.id !== input.signedEventId ||
        JSON.stringify(pending.adjustment) !==
          JSON.stringify(input.adjustment) ||
        decision?.kind === "applied" ||
        decision?.kind === "declined" ||
        (decision?.kind === "unpublished" &&
          decision.localEventId === input.signedEventId)
      ) {
        throw new Error(
          "This exact stock update is no longer awaiting delivery. Refresh orders before retrying."
        )
      }
      return true as const
    },
    input.requestLock
  )
}

/** Commit the order decision before retiring its exact pending checkpoint. */
export async function settleSignedOrderStockDelivery(input: {
  merchantPubkey: string
  orderId: string
  adjustment: OrderStockAdjustment
  signedEventId: string
  kind: "applied" | "unpublished"
  decisionStore: ProductStockDecisionStore
  pendingStore: PendingProductStockDeliveryStore
  requestLock?: MerchantStockLockRequest | null
}): Promise<"saved" | "retry" | "stale"> {
  return withMerchantStockLock(
    input.merchantPubkey,
    () => {
      const pending = input.pendingStore
        .getPersistedForMerchant(input.merchantPubkey)
        .find((candidate) => candidate.adjustment.key === input.adjustment.key)
      if (
        !pending ||
        pending.signedEvent.id !== input.signedEventId ||
        JSON.stringify(pending.adjustment) !== JSON.stringify(input.adjustment)
      ) {
        return "stale"
      }
      const decision = input.decisionStore.getPersisted(
        input.merchantPubkey,
        input.orderId,
        input.adjustment.addressId
      )
      if (decision?.kind === "applied" || decision?.kind === "declined") {
        return "stale"
      }
      if (
        !input.decisionStore.set(
          input.merchantPubkey,
          input.orderId,
          input.adjustment.addressId,
          input.kind,
          input.adjustment,
          input.kind === "unpublished" ? input.signedEventId : undefined,
          { requireDurable: true }
        )
      ) {
        return "retry"
      }
      // A failed delete leaves a redundant pending record, but the durable
      // decision remains authoritative and prevents a second decrement.
      input.pendingStore.delete(
        input.merchantPubkey,
        input.orderId,
        input.adjustment.addressId,
        { requireDurable: true }
      )
      return "saved"
    },
    input.requestLock
  )
}
