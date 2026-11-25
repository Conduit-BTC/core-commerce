import {
  formatNpub,
  getOrderStatusDisplay,
  getProfileName,
  isMerchantOrderPaid,
  type MerchantConversationSummary,
  type OrderStatusDisplay,
  type Profile,
  type OrderQueueTab,
  type MerchantOrderSort,
  isMerchantGuestOrder,
  getMerchantConversationQueue,
  getMerchantConversationState,
} from "@conduit/core"

export const ORDER_PHASE_OPTIONS: Array<{
  value: OrderQueueTab
  label: string
}> = [
  { value: "all", label: "All" },
  { value: "paid_fulfill", label: "Paid — fulfill" },
  { value: "verify_payment", label: "Payment reported — verify" },
  { value: "unpaid_review", label: "Unpaid — review" },
  { value: "shipped", label: "Shipped" },
  { value: "closed", label: "Closed" },
]

export const ORDER_SORT_OPTIONS: Array<{
  value: MerchantOrderSort
  label: string
}> = [
  { value: "newest", label: "Newest orders" },
  { value: "recent", label: "Recently updated" },
  { value: "priority", label: "Needs attention — oldest first" },
]

export function isOrderQueueTab(value: unknown): value is OrderQueueTab {
  return ORDER_PHASE_OPTIONS.some((option) => option.value === value)
}

export function getMerchantBuyerDisplayName(
  conversation: MerchantConversationSummary,
  profile?: Profile
): string {
  if (isMerchantGuestOrder(conversation)) return "Guest shopper"
  return getProfileName(profile) || formatNpub(conversation.buyerPubkey, 8)
}

/**
 * The dashboard's order cards, from the conversations the Orders screen
 * lists. An order is open until it is closed (cancelled, complete, delivered
 * or refund requested).
 */
export function getDashboardOrderCounts(
  conversations: readonly MerchantConversationSummary[]
) {
  let open = 0
  let verifyPayment = 0
  let paidFulfill = 0
  for (const conversation of conversations) {
    const queue = getMerchantConversationQueue(conversation)
    if (queue !== "closed") open += 1
    if (queue === "verify_payment") verifyPayment += 1
    if (queue === "paid_fulfill") paidFulfill += 1
  }
  return {
    open,
    verifyPayment,
    paidFulfill,
    /** Said under the open count when there are no orders at all. */
    emptyNote: conversations.length === 0 ? "No orders yet" : null,
  }
}

export function getMerchantConversationStatusDisplay(
  conversation: MerchantConversationSummary
): OrderStatusDisplay {
  const state = getMerchantConversationState(conversation)
  const status = (state.status ?? "pending").toLowerCase()
  if (
    status === "cancelled" ||
    status === "complete" ||
    status === "delivered" ||
    status === "refund_requested"
  ) {
    return getOrderStatusDisplay(state.status)
  }
  if (state.shippingUpdated || status === "shipped") {
    return getOrderStatusDisplay("shipped")
  }
  if (isMerchantOrderPaid(state)) return getOrderStatusDisplay("paid")
  if (state.paymentReported) {
    return { tone: "warning", label: "Payment reported — verify" }
  }
  if (state.paymentObserved) {
    return { tone: "info", label: "Payment proof received" }
  }
  if (state.accepted) return getOrderStatusDisplay("accepted")
  if (state.invoiceSent) return getOrderStatusDisplay("invoiced")
  if (status !== "pending") return getOrderStatusDisplay(state.status)
  return getOrderStatusDisplay(state.status)
}
