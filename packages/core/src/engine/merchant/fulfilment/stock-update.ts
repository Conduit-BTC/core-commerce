// The seller's manual stock update for one order: update, republish an
// unpublished revision, or retry a signed one. The Orders screen's stock
// mutation body over a MerchantOrderScope, run with its settlement
// (stock-settlement.ts) behind the order action lock.
import {
  buildLocalProductDeliveryNotice,
  type ProductDeliveryNotice,
} from "../../../protocol/catalog/product-delivery-notice"
import {
  assertOrderStockRevisionCurrent,
  captureOrderStockRevision,
  prepareOrderStockUpdate,
} from "../../../protocol/catalog/order-stock-fulfillment"
import {
  getUnpublishedOrderStockRepublishAdjustment,
  isOrderStockAdjustmentMutationDisabled,
  type OrderStockAdjustment,
} from "../../../protocol/catalog/product-stock"
import type { SignedPublicNostrEvent } from "../../../protocol/kernel/signed-event"
import { journalStockDecision } from "../../../protocol/orders/merchant-order-view"
import type { OrderSummary } from "../../../protocol/orders/order-summary"
import {
  confirmLocalProductStockRecovery,
  getLocalProductStockRecoveryForOrder,
} from "../../../platform-web/storage-dexie/local-product-stock"
import { getOwnMerchantInventoryAcceptedOrderRow } from "../../../platform-web/storage-dexie/merchant-inventory-default-database"
import { getCachedMerchantStorefront } from "../../catalog/commerce"
import {
  deliverQueuedProductListings,
  ensureSignedProductListingsQueued,
} from "../merchant-listing-delivery"
import { signAndPublishProductWriteBundle } from "../product-publishing"
import {
  checkpointSignedOrderStockDeliveryWithHeldLock,
  confirmExactPendingStockDelivery,
} from "../product-stock"
import { runExclusiveOrderActionOn } from "../merchant-order-action"
import { actionOrder } from "./order-actions"
import type { MerchantOrderScope } from "./scope"
import { settleMerchantOrderStockUpdate } from "./stock-settlement"

export type MerchantStockUpdatePayload =
  | {
      action: "update"
      orderId: string
      adjustment: OrderStockAdjustment
      orderItems: OrderSummary["items"]
    }
  | {
      action: "republish"
      orderId: string
      adjustment: OrderStockAdjustment
    }
  | {
      action: "retry"
      orderId: string
      adjustment: OrderStockAdjustment
      signedEvent: SignedPublicNostrEvent
      previousNotice: ProductDeliveryNotice
    }

export type MerchantStockUpdateResult = Awaited<
  ReturnType<typeof runMerchantOrderStockUpdate>
>

/**
 * The Orders screen's stock update: sign and deliver, then settle, behind
 * the order action lock, so it cannot run beside an accept, confirm, cancel
 * or message on the order. A failure is left for
 * recoverMerchantOrderStockUpdate.
 */
export function updateMerchantOrderStock(
  scope: MerchantOrderScope,
  payload: MerchantStockUpdatePayload
): Promise<void> {
  const target = actionOrder(scope.merchantPubkey, payload.orderId)
  return runExclusiveOrderActionOn(scope.lock, target, async () => {
    const result = await runMerchantOrderStockUpdate(scope, payload)
    await settleMerchantOrderStockUpdate(scope, result, payload)
  })
}

/** Sign and deliver the stock revision; updateMerchantOrderStock holds the lock. */
export async function runMerchantOrderStockUpdate(
  scope: MerchantOrderScope,
  payload: MerchantStockUpdatePayload
) {
  const {
    merchantPubkey: pubkey,
    authenticatedPubkey,
    sessionStockDecisionKeys,
    captureFreshOrderAuthority,
    isCurrentOrderAccount,
    isCurrentOrderAction,
  } = scope
  if (!pubkey) throw new Error("Merchant signer is not connected")

  if (payload.action === "retry") {
    if (
      payload.signedEvent.pubkey !== pubkey ||
      !isCurrentOrderAccount(pubkey)
    ) {
      throw new Error("This signed stock update belongs to another account.")
    }
    const journalRows = await getLocalProductStockRecoveryForOrder(
      pubkey,
      payload.orderId
    )
    const journalRow = journalRows.find(
      (row) =>
        row.checkpoint.productAddressId === payload.adjustment.addressId &&
        row.checkpoint.signedEventId === payload.signedEvent.id
    )
    if (
      !journalRow &&
      journalRows.some(
        (row) =>
          row.checkpoint.productAddressId === payload.adjustment.addressId
      )
    ) {
      throw new Error("A newer signed stock revision replaced this retry")
    }
    const queued = journalRow
      ? (
          await confirmLocalProductStockRecovery({
            merchantPubkey: pubkey,
            orderId: payload.orderId,
            addressId: payload.adjustment.addressId,
            signedEventId: payload.signedEvent.id,
          })
        ).listingJob
      : await (async () => {
          await confirmExactPendingStockDelivery({
            merchantPubkey: pubkey,
            orderId: payload.orderId,
            adjustment: payload.adjustment,
            signedEventId: payload.signedEvent.id,
            pendingStore: scope.stores.pending,
            decisionStore: scope.stores.decisions,
          })
          return (
            scope.deps?.ensureSignedProductListingsQueued ??
            ensureSignedProductListingsQueued
          )({
            merchantPubkey: pubkey,
            signedEvents: [payload.signedEvent],
            authenticatedPubkey,
            shouldContinue: () => isCurrentOrderAccount(pubkey),
          })
        })()
    const delivery = await (
      scope.deps?.deliverQueuedProductListings ?? deliverQueuedProductListings
    )(queued.id, {
      authenticatedPubkey,
      shouldContinue: () => isCurrentOrderAccount(pubkey),
      expectedSignedEvents: [payload.signedEvent],
    })
    return {
      authority: null,
      retryOwner: pubkey,
      journal: !!journalRow,
      delivery,
      signedEvent: payload.signedEvent,
      adjustment: payload.adjustment,
    }
  }

  const authority = captureFreshOrderAuthority()

  const latestLocal = await (
    scope.deps?.getCachedMerchantStorefront ?? getCachedMerchantStorefront
  )({
    merchantPubkey: pubkey,
    includeMarketHidden: true,
  })
  const record = latestLocal.data.find(
    (candidate) => candidate.addressId === payload.adjustment.addressId
  )
  if (!record || record.product.pubkey !== pubkey || !record.dTag) {
    throw new Error(
      "The merchant listing is not available on this device. Refresh orders and try again."
    )
  }
  const journalRows = await getLocalProductStockRecoveryForOrder(
    pubkey,
    payload.orderId
  )
  const journalDecision = journalStockDecision(journalRows, record.addressId)
  const legacyDecision = scope.stores.decisions.get(
    pubkey,
    payload.orderId,
    record.addressId
  )
  if (journalDecision && legacyDecision) {
    throw new Error("Conflicting stock recovery records need reconciliation")
  }
  const persistedDecision = journalDecision ?? legacyDecision
  const legacyRepublish =
    payload.action === "republish" &&
    !journalDecision &&
    legacyDecision?.kind === "unpublished"
  const { adjustment: effectiveAdjustment, fulfillmentIntent } =
    payload.action === "republish"
      ? {
          adjustment: getUnpublishedOrderStockRepublishAdjustment({
            adjustment: payload.adjustment,
            persistedDecision,
            record,
          }),
          fulfillmentIntent: {
            kind: "preserve_existing" as const,
            baseline: record.product,
          },
        }
      : prepareOrderStockUpdate({
          merchantPubkey: pubkey,
          orderId: payload.orderId,
          items: payload.orderItems,
          adjustment: payload.adjustment,
          record,
          persistedDecision,
        })
  const hasPendingDelivery =
    scope.stores.pending
      .getForOrder(pubkey, payload.orderId)
      .some((pending) => pending.adjustment.key === effectiveAdjustment.key) ||
    journalRows.some(
      (row) =>
        row.checkpoint.productAddressId === record.addressId &&
        row.checkpoint.state === "pending"
    )
  if (
    payload.action === "republish"
      ? hasPendingDelivery ||
        sessionStockDecisionKeys.has(`${pubkey}:${effectiveAdjustment.key}`)
      : isOrderStockAdjustmentMutationDisabled({
          adjustment: effectiveAdjustment,
          persistedDecision,
          hasPendingDelivery,
          hasSessionDecision: sessionStockDecisionKeys.has(
            `${pubkey}:${effectiveAdjustment.key}`
          ),
        })
  ) {
    throw new Error(
      "This stock update is already applied or awaiting delivery."
    )
  }
  if (await getOwnMerchantInventoryAcceptedOrderRow(pubkey, payload.orderId))
    throw new Error("This order already consumed inventory at acceptance.")
  const expectedRevision = captureOrderStockRevision(record)
  const assertCurrentWriteBaseline = async () => {
    if (!isCurrentOrderAccount(pubkey)) {
      throw new Error("Stock update belongs to another account.")
    }
    const currentLocal = await (
      scope.deps?.getCachedMerchantStorefront ?? getCachedMerchantStorefront
    )({
      merchantPubkey: pubkey,
      includeMarketHidden: true,
    })
    assertOrderStockRevisionCurrent({
      merchantPubkey: pubkey,
      expected: expectedRevision,
      current: currentLocal.data.find(
        (candidate) => candidate.addressId === expectedRevision.addressId
      ),
    })
  }
  let signedEvent: SignedPublicNostrEvent | null = null
  const delivery = await (
    scope.deps?.signAndPublishProductWriteBundle ??
    signAndPublishProductWriteBundle
  )({
    merchantPubkey: pubkey,
    authenticatedPubkey,
    shouldContinue: () => isCurrentOrderAction(authority),
    assertCurrentWriteBaseline,
    listings: [
      {
        product: {
          ...record.product,
          stock: effectiveAdjustment.nextStock,
          updatedAt: Date.now(),
        },
        dTag: record.dTag,
        previousEventId: record.eventId,
        previousEventCreatedAt: record.eventCreatedAt,
        fulfillmentIntent,
      },
    ],
    ...(!legacyRepublish
      ? {
          durableCommit: {
            stock: {
              orderId: payload.orderId,
              adjustment: effectiveAdjustment,
              ...(payload.action === "republish" &&
              journalDecision?.kind === "unpublished"
                ? {
                    replacesSignedEventId: journalDecision.localEventId,
                  }
                : {}),
            },
          },
        }
      : {}),
    ...(legacyRepublish
      ? {
          legacyCommit: {
            recovery: {
              kind: "stock_republish" as const,
              previousStockEventId: persistedDecision?.localEventId ?? "",
            },
            reserveSignedUnderLock: async (bundle) => {
              if (!isCurrentOrderAccount(pubkey)) {
                throw new Error(
                  "Signed stock update belongs to another account."
                )
              }
              const event = bundle.events[0]
              if (!event)
                throw new Error("No signed stock update was prepared.")
              return checkpointSignedOrderStockDeliveryWithHeldLock({
                merchantPubkey: pubkey,
                orderId: payload.orderId,
                adjustment: effectiveAdjustment,
                signedEvent: event,
                expectedUnpublishedEventId:
                  payload.action === "republish"
                    ? (persistedDecision?.localEventId ?? "")
                    : null,
                assertCurrentWriteBaseline,
                decisionStore: scope.stores.decisions,
                pendingStore: scope.stores.pending,
              })
            },
          },
        }
      : {}),
    onSignedLocal: async (bundle) => {
      if (!isCurrentOrderAccount(pubkey)) {
        throw new Error("Signed stock update belongs to another account.")
      }
      const rawEvent = bundle.events[0]
      if (!rawEvent) throw new Error("No signed stock update was prepared.")
      signedEvent = rawEvent
      scope.updateSessionStockDecisionKeys((current) => {
        const next = new Set(current)
        next.add(`${pubkey}:${effectiveAdjustment.key}`)
        return next
      })
      scope.setStockDelivery({
        orderId: payload.orderId,
        adjustment: effectiveAdjustment,
        notice: buildLocalProductDeliveryNotice("publish"),
        signedEvent: rawEvent,
        ...(!legacyRepublish ? { authority: "journal" as const } : {}),
      })
    },
  })

  if (!signedEvent) {
    throw new Error("The signed stock update was not saved locally")
  }
  return {
    authority,
    retryOwner: null,
    journal: !legacyRepublish,
    delivery,
    signedEvent,
    adjustment: effectiveAdjustment,
  }
}
