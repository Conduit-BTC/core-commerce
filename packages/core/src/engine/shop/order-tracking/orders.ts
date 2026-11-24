// The buyer's order list: load the saved lifecycles, join them with the inbox
// conversations into rows, find the requested order, attach the stored
// payment attempt, resume public receipt observers, and expire a guest
// order session.
import { clearSessionGuestOrderSigningIdentity } from "../../../platform-web/storage/guest-order-identity-store"
import {
  getOrderLifecycleRow,
  listOrderLifecycles,
  pruneExpiredGuestOrderData,
} from "../../../platform-web/storage-dexie/order-lifecycle"
import { getPaymentAttemptRow } from "../../../platform-web/storage-dexie/payment-attempt-repository"
import type {
  OrderLifecycle,
  StoredPaymentAttempt,
} from "../../../protocol/checkout/model"
import { canObserveOrderPublicZapReceipt } from "../../../protocol/checkout/order-payment-rules"
import {
  mergeBuyerOrderConversations,
  type BuyerConversation,
} from "../../../protocol/orders/buyer-order-conversations"
import {
  findOrderConversation,
  getOrderConversationId,
} from "../../../protocol/orders/order-conversation"
import {
  deriveOrderHeaderStatus,
  type OrderHeaderStatus,
  type OrderViewModel,
} from "../../../protocol/orders/order-view"
import type { GuestOrderSigningIdentity } from "../guest-order-identity"
import { reconcileOrderPaymentForDisplay } from "../order-payment-recovery"
import {
  isOrderPaymentRunning,
  observeOrderPublicZapReceipt,
} from "../order-payment-service"
import { buildOrderViewModel } from "./view-model"

/** A merged order: durable local lifecycle and/or relay conversation. */
export interface BuyerOrderRow {
  id: string
  orderId: string
  merchantPubkey: string
  lifecycle?: OrderLifecycle
  conversation?: BuyerConversation
  vm: OrderViewModel
  headerStatus: OrderHeaderStatus
  updatedAt: number
}

/** Account: every saved order, reconciled. Guest: only the requested order it owns. */
export async function loadBuyerOrderLifecycles({
  buyerPubkey,
  hasAccount,
  orderId,
  guestIdentity,
}: {
  buyerPubkey: string | null
  hasAccount: boolean
  orderId: string | undefined
  guestIdentity: GuestOrderSigningIdentity | null
}): Promise<OrderLifecycle[]> {
  if (hasAccount) {
    const rows = await listOrderLifecycles(buyerPubkey!)
    return Promise.all(
      rows.map((lifecycle) => reconcileOrderPaymentForDisplay(lifecycle))
    )
  }
  if (!orderId || !guestIdentity) return []
  const lifecycle = await getOrderLifecycleRow(orderId)
  if (!lifecycle || lifecycle.buyerPubkey !== guestIdentity.pubkey) return []
  return [await reconcileOrderPaymentForDisplay(lifecycle)]
}

// Join local recovery and inbox evidence only for the same participants.
export function buildBuyerOrderRows(
  buyerPubkey: string | null,
  lifecycles: readonly OrderLifecycle[],
  conversations: readonly BuyerConversation[]
): BuyerOrderRow[] {
  const rows: BuyerOrderRow[] = []
  const entries = mergeBuyerOrderConversations(
    buyerPubkey ?? "",
    lifecycles,
    conversations
  )
  for (const entry of entries) {
    const { id, orderId, merchantPubkey } = entry
    const vm = buildOrderViewModel({
      orderId,
      merchantPubkey,
      lifecycle: entry.lifecycle,
      conversation: entry.conversation,
      messages: entry.conversation?.messages,
    })
    rows.push({
      id,
      orderId,
      merchantPubkey,
      lifecycle: entry.lifecycle,
      conversation: entry.conversation,
      vm,
      headerStatus: deriveOrderHeaderStatus(vm),
      updatedAt: vm.updatedAt,
    })
  }
  return rows.sort((a, b) => b.updatedAt - a.updatedAt)
}

/** The row a URL asks for: by order id, and by counterparty when one is given. */
export function findRequestedBuyerOrder(
  rows: readonly BuyerOrderRow[],
  {
    orderId,
    counterparty,
    buyerPubkey,
  }: {
    orderId: string
    counterparty: string | undefined
    buyerPubkey: string | null
  }
): BuyerOrderRow | null {
  const requestedId =
    counterparty && buyerPubkey
      ? getOrderConversationId({
          orderId,
          buyerPubkey,
          merchantPubkey: counterparty,
        })
      : undefined
  const requested = findOrderConversation(rows, orderId, requestedId)
  return requested
}

/** The stored payment attempt for an order, only when it belongs to these participants. */
export async function loadBuyerPaymentAttempt({
  orderId,
  buyerPubkey,
  merchantPubkey,
}: {
  orderId: string
  buyerPubkey: string | null
  merchantPubkey: string
}): Promise<StoredPaymentAttempt | null> {
  const attempt = await getPaymentAttemptRow(orderId)
  return attempt?.buyerPubkey === buyerPubkey &&
    attempt?.merchantPubkey === merchantPubkey
    ? attempt
    : null
}

/** Rebuild a row's view with its stored payment attempt. */
export function withBuyerPaymentAttempt(
  row: BuyerOrderRow,
  attempt: StoredPaymentAttempt | null | undefined
): BuyerOrderRow {
  if (!attempt) return row
  const vm = buildOrderViewModel({
    orderId: row.orderId,
    merchantPubkey: row.merchantPubkey,
    lifecycle: row.lifecycle,
    conversation: row.conversation,
    messages: row.conversation?.messages,
    paymentAttempt: attempt,
  })
  return {
    ...row,
    vm,
    headerStatus: deriveOrderHeaderStatus(vm),
  }
}

/** Resume public receipt observation for every saved order that is waiting on one. */
export function resumeBuyerReceiptObservers({
  lifecycles,
  guestIdentity,
  signerConnected,
  buyerPubkey,
  shouldContinue,
}: {
  lifecycles: readonly OrderLifecycle[]
  guestIdentity: GuestOrderSigningIdentity | null
  signerConnected: boolean
  buyerPubkey: string | null
  shouldContinue: () => boolean
}): void {
  for (const lifecycle of lifecycles) {
    if (isOrderPaymentRunning(lifecycle.orderId)) continue
    if (!canObserveOrderPublicZapReceipt(lifecycle)) continue
    const identity =
      guestIdentity?.orderId === lifecycle.orderId &&
      guestIdentity.pubkey === lifecycle.buyerPubkey &&
      guestIdentity.merchantPubkey === lifecycle.merchantPubkey
        ? guestIdentity
        : undefined
    void observeOrderPublicZapReceipt(
      lifecycle.orderId,
      identity,
      {},
      signerConnected ? buyerPubkey : null,
      signerConnected ? buyerPubkey : null,
      identity ? undefined : shouldContinue,
      {
        mode:
          identity || signerConnected ? "observe_and_deliver" : "observe_only",
      }
    )
  }
}

/** Forget an expired guest signing identity and prune its saved order data. */
export function expireGuestOrderSession(orderId: string): void {
  clearSessionGuestOrderSigningIdentity(orderId)
  void pruneExpiredGuestOrderData().catch(() => {})
}
