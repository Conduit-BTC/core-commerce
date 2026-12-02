// The seller's view of one order: which actions, invoice, shipping and stock
// controls it offers, from its conversation, its accepted-inventory row and
// the stock decisions saved on this device. Pure; the statements are the
// merchant Orders screen's, in their order.
import type { CommerceProductRecord } from "../catalog/product-selection"
import type { LocalProductStockCheckpoint } from "../catalog/model"
import type { ProductDeliveryNotice } from "../catalog/product-delivery-notice"
import {
  buildOrderStockAdjustments,
  getOrderStockAdjustmentForDisplay,
  isOrderStockAdjustmentMutationDisabled,
  shouldShowOrderStockAdjustment,
  type OrderStockAdjustment,
  type ProductStockDecision,
} from "../catalog/product-stock"
import type { SignedPublicNostrEvent } from "../kernel/signed-event"
import {
  buildMerchantOrderActionView,
  resolveMerchantPaymentConfirmationSelection,
  type MerchantOrderActionView,
  type MerchantPaymentConfirmationTarget,
} from "./merchant-order-action-view"
import type { MerchantOrderDelivery } from "./merchant-order-delivery"
import {
  canMerchantIssueOrderInvoice,
  getMerchantConversationCommunication,
  getMerchantConversationQueue,
  getMerchantConversationState,
  getMerchantOrderFulfillment,
  getMerchantSentInvoicePayableUntil,
  isMerchantOrderAtInvoiceStep,
  type MerchantOrderCommunication,
  type MerchantOrderFulfillment,
  type MerchantOrderQueue,
} from "./merchant-order-phase"
import type { MerchantConversationSummary } from "./order-conversation-summary"
import {
  getMerchantOrderActions,
  getMerchantOrderReopenTransition,
  isMerchantOrderPaid,
  type MerchantOrderAction,
  type MerchantOrderReopenTransition,
  type MerchantOrderState,
} from "./order-status"
import type { OrderSummary } from "./order-summary"

/** A reopen of a cancelled order, frozen when the merchant opens the dialog. */
export type MerchantReopenInput = {
  merchantPubkey: string
  buyerPubkey: string
  orderId: string
  delivery: MerchantOrderDelivery
  communication: MerchantOrderCommunication
  transition: MerchantOrderReopenTransition
}

/** The signed stock update awaiting relay delivery for one order. */
export type StockDeliveryState = {
  orderId: string
  adjustment: OrderStockAdjustment
  notice: ProductDeliveryNotice
  signedEvent: SignedPublicNostrEvent
  authority?: "journal"
}

export function journalStockDecision(
  rows: readonly { checkpoint: LocalProductStockCheckpoint }[],
  addressId: string
): ProductStockDecision | null {
  const row = rows.find(
    (candidate) => candidate.checkpoint.productAddressId === addressId
  )
  if (!row || row.checkpoint.state === "pending") return null
  return {
    kind: row.checkpoint.state,
    decidedAt: row.checkpoint.committedAt,
    adjustment: row.checkpoint.adjustment,
    ...(row.checkpoint.state === "unpublished"
      ? { localEventId: row.checkpoint.signedEventId }
      : {}),
  }
}

export const INVOICE_CURRENCY_OPTIONS = ["USD", "SATS"] as const

export function normalizeInvoiceCurrencyChoice(
  currency: string | undefined
): (typeof INVOICE_CURRENCY_OPTIONS)[number] | "" {
  const normalized = currency?.trim().toUpperCase()
  if (normalized === "SAT" || normalized === "SATS") return "SATS"
  if (normalized === "USD") return "USD"
  return ""
}

/** The selected order as the Orders screen renders it. */
interface MerchantOrderViewInput {
  merchantPubkey: string | null
  selected: MerchantConversationSummary | null
  orderSummary: OrderSummary | null
  /** The accepted-inventory row, only when it matches the order. */
  acceptedInventory: object | undefined
  inventoryAcceptanceConflict: boolean
  inventoryAcceptanceReady: boolean
  paymentConfirmationTarget: MerchantPaymentConfirmationTarget | null
  /** A listing revision the order's accepted stock left is not yet delivered. */
  acceptedInventoryUnpublished?: boolean
  /** The screen's clock, for whether a sent invoice can still be paid. */
  nowMs: number
}

export interface MerchantOrderView {
  communicationState: MerchantOrderCommunication
  buyerInboxKnown: boolean
  operationalDelivery: MerchantOrderDelivery
  orderFulfillment: MerchantOrderFulfillment
  merchantOrderState: MerchantOrderState
  merchantPaid: boolean
  orderActions: MerchantOrderAction[]
  reopenTransition: MerchantOrderReopenTransition | null
  currentReopenInput: MerchantReopenInput | null
  selectedQueue: MerchantOrderQueue | null
  /** The invoice panel is shown: a new invoice, or the saved one to resend. */
  canSendInvoice: boolean
  /** A new invoice may be made; resending the saved one is not limited. */
  canCreateInvoice: boolean
  /**
   * Why no new invoice may be made: an invoice sent for the order can still
   * be paid until then (ms). Null when that is not the reason.
   */
  invoicePayableUntil: number | null
  selectedInvoiceScope: {
    merchantPubkey: string
    buyerPubkey: string
    orderId: string
  } | null
  canRecordShipping: boolean
  canRequestPaymentOutOfBand: boolean
  actionView: MerchantOrderActionView
  paymentConfirmationSelection: MerchantConversationSummary | null
  /**
   * The saved acceptance still has something to publish, so "Retry
   * acceptance publication" is offered: a listing revision is undelivered,
   * or the order's history holds no merchant status that tells the buyer it
   * was accepted while the retry would still send one (no later step, such
   * as an invoice, paid or cancelled, has been sent).
   */
  acceptanceRetryNeeded: boolean
}

/** What the selected order offers: actions, invoice, shipping, delivery route. */
export function deriveMerchantOrderView(
  input: MerchantOrderViewInput
): MerchantOrderView {
  const {
    merchantPubkey: pubkey,
    selected,
    orderSummary,
    acceptedInventory,
    inventoryAcceptanceConflict,
    inventoryAcceptanceReady,
    paymentConfirmationTarget,
    acceptedInventoryUnpublished = false,
    nowMs,
  } = input
  const conversationState = selected
    ? getMerchantConversationState(selected)
    : null
  const communicationState = selected
    ? getMerchantConversationCommunication(selected)
    : "unknown"
  const buyerInboxKnown = communicationState === "nostr_replyable"
  const operationalDelivery: MerchantOrderDelivery = buyerInboxKnown
    ? "buyer_and_self"
    : "self_only"
  const orderFulfillment = getMerchantOrderFulfillment(
    orderSummary?.items ?? []
  )
  const merchantOrderState: MerchantOrderState = conversationState
    ? {
        ...conversationState,
        ...(acceptedInventory ? { accepted: true } : {}),
        ...(inventoryAcceptanceConflict ? { accepted: false } : {}),
        buyerReplyable:
          communicationState === "nostr_replyable"
            ? true
            : communicationState === "guest_out_of_band"
              ? false
              : "unknown",
        fulfillmentMode: orderFulfillment.mode,
        requiresShipping: orderFulfillment.requiresShipping,
      }
    : { status: null }
  const merchantPaid = isMerchantOrderPaid(merchantOrderState)
  const orderActions =
    selected && inventoryAcceptanceReady
      ? getMerchantOrderActions(merchantOrderState)
      : []
  const reopenTransition = getMerchantOrderReopenTransition(merchantOrderState)
  const currentReopenInput: MerchantReopenInput | null =
    pubkey && selected && reopenTransition
      ? {
          merchantPubkey: pubkey,
          buyerPubkey: selected.buyerPubkey,
          orderId: selected.orderId,
          delivery: operationalDelivery,
          communication: communicationState,
          transition: reopenTransition,
        }
      : null
  const selectedQueue = selected ? getMerchantConversationQueue(selected) : null
  const invoiceStep = {
    buyerInboxKnown,
    queue: selectedQueue,
    state: merchantOrderState,
  }
  const canSendInvoice = isMerchantOrderAtInvoiceStep(invoiceStep)
  const sentInvoicePayableUntil = selected
    ? getMerchantSentInvoicePayableUntil(selected)
    : null
  const canCreateInvoice = canMerchantIssueOrderInvoice({
    ...invoiceStep,
    sentInvoicePayableUntil,
    nowMs,
  })
  const invoicePayableUntil =
    canSendInvoice && !canCreateInvoice ? sentInvoicePayableUntil : null
  const selectedInvoiceScope =
    pubkey && selected
      ? {
          merchantPubkey: pubkey,
          buyerPubkey: selected.buyerPubkey,
          orderId: selected.orderId,
        }
      : null
  const canRecordShipping =
    inventoryAcceptanceReady &&
    selectedQueue === "paid_fulfill" &&
    merchantPaid &&
    orderFulfillment.requiresShipping &&
    !merchantOrderState.shippingUpdated
  const canRequestPaymentOutOfBand =
    communicationState === "guest_out_of_band" &&
    selectedQueue === "unpaid_review" &&
    !merchantPaid &&
    !merchantOrderState.paymentObserved &&
    !!merchantOrderState.accepted
  const actionView = buildMerchantOrderActionView({
    actions: orderActions,
    canSendInvoice,
    canRecordShipping,
    canRequestPaymentOutOfBand,
    fulfillmentActionsAuthorized: inventoryAcceptanceReady,
  })
  const paymentConfirmationSelection =
    resolveMerchantPaymentConfirmationSelection({
      target: paymentConfirmationTarget,
      selected,
      actions: actionView.primaryButtonActions,
    })
  const acceptanceRetryNeeded =
    !!acceptedInventory &&
    !inventoryAcceptanceConflict &&
    (acceptedInventoryUnpublished ||
      (!!conversationState &&
        !conversationState.accepted &&
        (!conversationState.status || conversationState.status === "pending")))
  return {
    communicationState,
    buyerInboxKnown,
    operationalDelivery,
    orderFulfillment,
    merchantOrderState,
    merchantPaid,
    orderActions,
    reopenTransition,
    currentReopenInput,
    selectedQueue,
    canSendInvoice,
    canCreateInvoice,
    invoicePayableUntil,
    selectedInvoiceScope,
    canRecordShipping,
    canRequestPaymentOutOfBand,
    actionView,
    paymentConfirmationSelection,
    acceptanceRetryNeeded,
  }
}

/** The device's saved stock decisions, read on every call. */
interface MerchantStockDecisionReader {
  get(
    merchantPubkey: string,
    orderId: string,
    productAddressId: string
  ): ProductStockDecision | null
}

interface MerchantOrderStockViewInput {
  merchantPubkey: string | null
  selected: MerchantConversationSummary | null
  orderSummary: OrderSummary | null
  /** The accepted-inventory row, only when it matches the order. */
  acceptedInventory: object | undefined
  inventoryAcceptanceReady: boolean
  /** The order the per-order reset last ran for, and the selected one. */
  stockDecisionHydratedSelectionId: string | null
  selectedStockDecisionId: string | null
  localStockJournalLoaded: boolean
  localStockJournal: readonly { checkpoint: LocalProductStockCheckpoint }[]
  orderProducts: CommerceProductRecord[]
  stockDelivery: StockDeliveryState | null
  sessionStockDecisionKeys: ReadonlySet<string>
  merchantOrderState: MerchantOrderState
  stockDecisionStore: MerchantStockDecisionReader
}

export interface MerchantOrderStockView {
  stockAdjustments: OrderStockAdjustment[]
  stockMutationDisabledKeys: Set<string>
  unpublishedStockKeys: Set<string>
  /** Lines shown as signed while their delivery is pending; locked. */
  pendingStockKeys: Set<string>
  selectedStockDelivery: StockDeliveryState | null
  stockDeliveryCanRetry: boolean
}

/** The stock adjustments the order offers and which of them are locked. */
export function deriveMerchantOrderStockView(
  input: MerchantOrderStockViewInput
): MerchantOrderStockView {
  const {
    merchantPubkey: pubkey,
    selected,
    orderSummary,
    acceptedInventory,
    inventoryAcceptanceReady,
    stockDecisionHydratedSelectionId,
    selectedStockDecisionId,
    localStockJournalLoaded,
    localStockJournal,
    orderProducts,
    stockDelivery,
    sessionStockDecisionKeys,
    merchantOrderState,
    stockDecisionStore,
  } = input
  const stockAdjustments =
    !!acceptedInventory ||
    !inventoryAcceptanceReady ||
    !selected ||
    !orderSummary ||
    !pubkey ||
    stockDecisionHydratedSelectionId !== selectedStockDecisionId ||
    !localStockJournalLoaded
      ? []
      : buildOrderStockAdjustments({
          orderId: selected.orderId,
          merchantPubkey: pubkey,
          items: orderSummary.items,
          productRecords: orderProducts,
        }).flatMap((adjustment) => {
          const pendingAdjustment =
            stockDelivery?.notice.state !== "delivered" &&
            stockDelivery?.notice.state !== "rejected" &&
            stockDelivery?.orderId === selected.orderId &&
            stockDelivery.adjustment.key === adjustment.key
              ? stockDelivery.adjustment
              : null
          const persistedDecision =
            journalStockDecision(localStockJournal, adjustment.addressId) ??
            stockDecisionStore.get(
              pubkey,
              selected.orderId,
              adjustment.addressId
            )
          // A line whose signed update awaits delivery is shown as signed and
          // locked, not hidden: that delivery is its one lock, so the
          // session key is not asked as well.
          if (pendingAdjustment) {
            return shouldShowOrderStockAdjustment({
              adjustment: pendingAdjustment,
              orderStatus: merchantOrderState.status,
              hasSessionDecision: false,
              persistedDecision,
            })
              ? [pendingAdjustment]
              : []
          }
          if (
            !shouldShowOrderStockAdjustment({
              adjustment,
              orderStatus: merchantOrderState.status,
              hasSessionDecision: sessionStockDecisionKeys.has(
                `${pubkey}:${adjustment.key}`
              ),
              persistedDecision,
            })
          ) {
            return []
          }
          return [
            getOrderStockAdjustmentForDisplay({
              adjustment,
              persistedDecision,
            }),
          ]
        })
  const stockMutationDisabledKeys = new Set<string>()
  const unpublishedStockKeys = new Set<string>()
  const pendingStockKeys = new Set<string>()
  for (const adjustment of stockAdjustments) {
    const hasPendingDelivery = Boolean(
      stockDelivery &&
      stockDelivery.notice.state !== "delivered" &&
      stockDelivery.notice.state !== "rejected" &&
      selected &&
      stockDelivery.orderId === selected.orderId &&
      stockDelivery.adjustment.key === adjustment.key
    )
    const persistedDecision =
      pubkey && selected
        ? (journalStockDecision(localStockJournal, adjustment.addressId) ??
          stockDecisionStore.get(
            pubkey,
            selected.orderId,
            adjustment.addressId
          ))
        : null
    if (hasPendingDelivery) pendingStockKeys.add(adjustment.key)
    if (
      persistedDecision?.kind === "unpublished" &&
      !hasPendingDelivery &&
      !sessionStockDecisionKeys.has(`${pubkey}:${adjustment.key}`)
    ) {
      unpublishedStockKeys.add(adjustment.key)
    }
    if (
      isOrderStockAdjustmentMutationDisabled({
        adjustment,
        persistedDecision,
        hasPendingDelivery,
        hasSessionDecision: sessionStockDecisionKeys.has(
          `${pubkey}:${adjustment.key}`
        ),
      })
    ) {
      stockMutationDisabledKeys.add(adjustment.key)
    }
  }
  const selectedStockDelivery =
    stockDelivery?.orderId === selected?.orderId ? stockDelivery : null
  const stockDeliveryCanRetry =
    selectedStockDelivery?.notice.state === "partial" ||
    selectedStockDelivery?.notice.state === "retry_needed"
  return {
    stockAdjustments,
    stockMutationDisabledKeys,
    unpublishedStockKeys,
    pendingStockKeys,
    selectedStockDelivery,
    stockDeliveryCanRetry,
  }
}

/** A reopen confirmation still refers to the order's current cancellation. */
export function isReopenConfirmationCurrent(
  reopenConfirmation: MerchantReopenInput,
  currentReopenInput: MerchantReopenInput | null
): boolean {
  const frozenCancellationId = reopenConfirmation.transition.payload.reopens
  const currentCancellationId =
    currentReopenInput?.transition.payload.reopens ?? null
  return frozenCancellationId === currentCancellationId
}

/** An inventory notice, kept with the order whose action set it. */
export type MerchantOrderNotice = { orderKey: string; message: string }

/** The inventory notice to show for the selected order: only its own. */
export function getSelectedOrderNotice(
  notice: MerchantOrderNotice | null,
  selectedOrderKey: string | null
): string {
  return notice && notice.orderKey === selectedOrderKey ? notice.message : ""
}
