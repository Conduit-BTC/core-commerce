// Settling the seller's manual stock update after delivery, recovering it
// after a failure, and the legacy pending deliveries still to settle. The
// Orders screen's stock mutation callbacks over a MerchantOrderScope.
import {
  buildLocalProductRetryNotice,
  buildProductDeliveryNotice,
} from "../../../protocol/catalog/product-delivery-notice"
import type { PendingProductStockDelivery } from "../../../protocol/catalog/product-stock"
import { SignedProductDeliveryError } from "../../../protocol/catalog/product-publishing-rules"
import type { StockDeliveryState } from "../../../protocol/orders/merchant-order-view"
import {
  confirmLocalProductStockRecovery,
  getLocalProductStockRecoveryForOrder,
  settleLocalProductStockRecovery,
  type LocalProductStockRecovery,
} from "../../../platform-web/storage-dexie/local-product-stock"
import { getRelayPublishDiagnosticsError } from "../product-publishing"
import {
  confirmExactPendingStockDelivery,
  settleSignedOrderStockDelivery,
} from "../product-stock"
import type { MerchantFulfilmentStores, MerchantOrderScope } from "./scope"
import type {
  MerchantStockUpdatePayload,
  MerchantStockUpdateResult,
} from "./stock-update"

/** After delivery: save the decision or keep the exact retry, and tell the merchant. */
export async function settleMerchantOrderStockUpdate(
  scope: MerchantOrderScope,
  result: MerchantStockUpdateResult,
  payload: MerchantStockUpdatePayload
): Promise<void> {
  const { isCurrentOrderAccount, isCurrentOrderAction } = scope
  const previousNotice =
    payload.action === "retry" ? payload.previousNotice : undefined
  const notice = buildProductDeliveryNotice(
    "publish",
    result.delivery,
    previousNotice
  )
  const merchantPubkey = result.signedEvent.pubkey
  if (
    !isCurrentOrderAccount(merchantPubkey) ||
    (result.authority && !isCurrentOrderAction(result.authority)) ||
    (result.retryOwner && !isCurrentOrderAccount(result.retryOwner))
  ) {
    return
  }
  scope.setStockDelivery({
    orderId: payload.orderId,
    adjustment: result.adjustment,
    notice,
    signedEvent: result.signedEvent,
    ...(result.journal ? { authority: "journal" } : {}),
  })
  if (notice.state === "delivered" || notice.state === "rejected") {
    let settlement: "saved" | "retry" | "stale" = "retry"
    try {
      settlement = result.journal
        ? await settleLocalProductStockRecovery({
            merchantPubkey,
            orderId: payload.orderId,
            addressId: result.adjustment.addressId,
            signedEventId: result.signedEvent.id,
            kind: notice.state === "rejected" ? "unpublished" : "applied",
          })
        : await settleSignedOrderStockDelivery({
            merchantPubkey,
            orderId: payload.orderId,
            adjustment: result.adjustment,
            signedEventId: result.signedEvent.id,
            kind: notice.state === "rejected" ? "unpublished" : "applied",
            decisionStore: scope.stores.decisions,
            pendingStore: scope.stores.pending,
          })
    } catch {
      // Keep the exact pending checkpoint if this tab lost storage or its
      // cross-tab lock after publishing. The next retry must recheck it.
    }
    if (settlement === "stale") {
      scope.setStockDelivery(null)
      scope.flash(
        "This stock update changed in another tab. Refresh orders before continuing."
      )
      await scope.refreshProducts()
      return
    }
    const decisionPersisted = settlement === "saved"
    if (decisionPersisted) {
      scope.updateSessionStockDecisionKeys((current) => {
        const next = new Set(current)
        next.delete(`${merchantPubkey}:${result.adjustment.key}`)
        return next
      })
    }
    const nextPendingDelivery = result.journal
      ? (
          await getLocalProductStockRecoveryForOrder(
            merchantPubkey,
            payload.orderId
          )
        ).find((row) => row.checkpoint.state === "pending")
      : scope.stores.pending
          .getForOrder(merchantPubkey, payload.orderId)
          .find((pending) => {
            const decision = scope.stores.decisions.get(
              merchantPubkey,
              pending.orderId,
              pending.adjustment.addressId
            )
            return (
              decision?.kind !== "applied" &&
              !(
                decision?.kind === "unpublished" &&
                decision.localEventId === pending.signedEvent.id
              )
            )
          })
    if (nextPendingDelivery) {
      scope.setStockDelivery({
        orderId: result.journal
          ? (nextPendingDelivery as LocalProductStockRecovery).checkpoint
              .orderId
          : (nextPendingDelivery as PendingProductStockDelivery).orderId,
        adjustment: result.journal
          ? (nextPendingDelivery as LocalProductStockRecovery).checkpoint
              .adjustment
          : (nextPendingDelivery as PendingProductStockDelivery).adjustment,
        notice: buildLocalProductRetryNotice("publish"),
        signedEvent: nextPendingDelivery.signedEvent,
        ...(result.journal ? { authority: "journal" } : {}),
      })
    } else if (!decisionPersisted) {
      scope.setStockDelivery({
        orderId: payload.orderId,
        adjustment: result.adjustment,
        notice: buildLocalProductRetryNotice("publish"),
        signedEvent: result.signedEvent,
        ...(result.journal ? { authority: "journal" } : {}),
      })
    }
    scope.flash(
      notice.state === "rejected"
        ? decisionPersisted
          ? `Stock updated locally for ${result.adjustment.title}, but the target relays rejected the signed update.`
          : `Stock updated locally for ${result.adjustment.title}, the target relays rejected the signed update, and this device could not remember the order decision after reload.`
        : decisionPersisted
          ? `Stock updated for ${result.adjustment.title}`
          : `Stock updated for ${result.adjustment.title}, but this device could not remember the order decision after reload.`
    )
  } else {
    let retryPersisted = false
    try {
      retryPersisted = result.journal
        ? !!(await confirmLocalProductStockRecovery({
            merchantPubkey,
            orderId: payload.orderId,
            addressId: result.adjustment.addressId,
            signedEventId: result.signedEvent.id,
          }))
        : (await confirmExactPendingStockDelivery({
            merchantPubkey,
            orderId: payload.orderId,
            adjustment: result.adjustment,
            signedEventId: result.signedEvent.id,
            pendingStore: scope.stores.pending,
            decisionStore: scope.stores.decisions,
          })) === true
    } catch {
      // Never replace another tab's checkpoint with this result.
    }
    scope.flash(
      retryPersisted
        ? `Stock update saved locally for ${result.adjustment.title}; relay delivery still needs attention.`
        : `Stock update saved locally for ${result.adjustment.title}, but this device could not remember the relay retry after reload.`
    )
  }
  await scope.refreshProducts()
  await scope.refreshStockJournal(merchantPubkey, payload.orderId)
}

/** After a failure: show the saved pending delivery again with the relay result. */
export async function recoverMerchantOrderStockUpdate(
  scope: MerchantOrderScope,
  error: unknown,
  payload: MerchantStockUpdatePayload
): Promise<void> {
  const { merchantPubkey: pubkey, isCurrentOrderAccount } = scope
  if (!pubkey || !isCurrentOrderAccount(pubkey)) return
  let recoveredPending: PendingProductStockDelivery | null = null
  let journalPending: LocalProductStockRecovery | null = null
  try {
    journalPending =
      (
        await getLocalProductStockRecoveryForOrder(pubkey, payload.orderId)
      ).find(
        (row) =>
          row.checkpoint.adjustment.key === payload.adjustment.key &&
          row.checkpoint.state === "pending"
      ) ?? null
  } catch {
    // Missing exact journal evidence is not permission to recreate a job.
  }
  try {
    recoveredPending =
      scope.stores.pending.getPersistedForMerchant(pubkey).find((pending) => {
        if (
          pending.orderId !== payload.orderId ||
          pending.adjustment.key !== payload.adjustment.key
        ) {
          return false
        }
        const decision = scope.stores.decisions.getPersisted(
          pubkey,
          pending.orderId,
          pending.adjustment.addressId
        )
        return (
          decision?.kind !== "applied" &&
          !(
            decision?.kind === "unpublished" &&
            decision.localEventId === pending.signedEvent.id
          )
        )
      }) ?? null
  } catch {
    // Browser storage may be unavailable; keep any current-session UI.
  }
  scope.setStockDelivery((current) => {
    const recovery: StockDeliveryState | null = journalPending
      ? {
          orderId: journalPending.checkpoint.orderId,
          adjustment: journalPending.checkpoint.adjustment,
          signedEvent: journalPending.signedEvent,
          notice: buildLocalProductRetryNotice("publish"),
          authority: "journal",
        }
      : recoveredPending
        ? {
            orderId: recoveredPending.orderId,
            adjustment: recoveredPending.adjustment,
            signedEvent: recoveredPending.signedEvent,
            notice: buildLocalProductRetryNotice("publish"),
          }
        : null
    const active = recovery ?? current
    if (
      !active ||
      active.orderId !== payload.orderId ||
      active.adjustment.key !== payload.adjustment.key
    ) {
      return current
    }

    const diagnosticsError = getRelayPublishDiagnosticsError(error)
    if (diagnosticsError) {
      return {
        ...active,
        notice: buildProductDeliveryNotice(
          "publish",
          diagnosticsError.diagnostics,
          payload.action === "retry" ? payload.previousNotice : active.notice
        ),
      }
    }
    if (error instanceof SignedProductDeliveryError) {
      return {
        ...active,
        notice:
          payload.action === "retry"
            ? payload.previousNotice
            : buildLocalProductRetryNotice("publish"),
      }
    }
    return active
  })
  await scope.refreshProducts()
}

/** The order's legacy pending stock deliveries that no saved decision settled. */
export function getUnsettledStockDeliveries(
  stores: MerchantFulfilmentStores,
  pubkey: string,
  orderId: string
): PendingProductStockDelivery[] {
  return stores.pending.getForOrder(pubkey, orderId).filter((pending) => {
    const decision = stores.decisions.get(
      pubkey,
      pending.orderId,
      pending.adjustment.addressId
    )
    return (
      decision?.kind !== "applied" &&
      !(
        decision?.kind === "unpublished" &&
        decision.localEventId === pending.signedEvent.id
      )
    )
  })
}
