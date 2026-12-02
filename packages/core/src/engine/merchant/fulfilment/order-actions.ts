// The seller's order actions behind the Orders screen: accept, decline,
// cancel, complete, reopen, confirm payment by hand, shipping, messages and
// the acceptance publication retry. Each is the screen's own body over a
// MerchantOrderScope; the locked ones take the scope's one lock.
import { getMerchantConversationState } from "../../../protocol/orders/merchant-order-phase"
import type { MerchantConversationSummary } from "../../../protocol/orders/order-conversation-summary"
import type { MerchantReopenInput } from "../../../protocol/orders/merchant-order-view"
import type { MerchantPaymentConfirmationInput } from "../../../protocol/orders/order-payment-release"
import type {
  KnownOrderStatus,
  OrderSchema,
} from "../../../protocol/orders/order-schema"
import { prepareShippingUpdate } from "../../../protocol/orders/shipping-update"
import { getOrderPolicyShipping } from "../../../protocol/orders/order-price-binding"
import { getOwnMerchantInventoryAcceptedOrderRow } from "../../../platform-web/storage-dexie/merchant-inventory-default-database"
import {
  acceptMerchantOrder,
  acceptMerchantOrderOnDevice,
  moveMerchantOrderStock,
  readMerchantAcceptedOrder,
} from "../merchant-order-acceptance"
import {
  isOrderPaidHere,
  recordOrderPaid,
  runExclusiveOrderAction,
  runExclusiveOrderActionOn,
  type OrderActionTarget,
} from "../merchant-order-action"
import { publishMerchantOrderMessage } from "../merchant-order-publish"
import { confirmMerchantPayment } from "../order-payment-release"
import {
  publishMerchantAcceptedInventory,
  resumeMerchantOrderAcceptancePublication as resumeAcceptedOrderPublication,
} from "./acceptance-publication"
import type { MerchantOrderAuthority, MerchantOrderScope } from "./scope"

/** The shipping form as the merchant filled it in. */
interface MerchantShippingDraft {
  trackingNumber: string
  carrier: string
  trackingUrl: string
  shippingNote: string
}

/** The order an action holds against the automatic payment check. */
export const actionOrder = (
  merchantPubkey: string | null,
  orderId: string | undefined
): OrderActionTarget | undefined =>
  merchantPubkey && orderId ? { merchantPubkey, orderId } : undefined

/** The order has a confirmed Nostr reply inbox. */
export function assertBuyerHasNostrInbox(scope: MerchantOrderScope): void {
  const { buyerInboxKnown } = scope.view
  if (!buyerInboxKnown) {
    throw new Error(
      "This order has no confirmed Nostr reply inbox. Follow up using the contact details on the order."
    )
  }
}

/** Shipping and completion need a confirmed payment and a consistent acceptance. */
async function assertPaidForFulfillment(
  scope: MerchantOrderScope
): Promise<void> {
  const { merchantPubkey: pubkey, selected, selectedOrder } = scope
  const { merchantPaid } = scope.view
  if (!pubkey || !selected) throw new Error("No order selected.")
  await readMerchantAcceptedOrder({
    merchantPubkey: pubkey,
    orderId: selected.orderId,
    order: selectedOrder,
  })
  if (!merchantPaid) {
    throw new Error(
      "Confirm payment before sending shipping updates or fulfilling a nonzero order."
    )
  }
}

/** Accept the order on this device: debit inventory once and seal the order as evidence. */
export async function commitMerchantOrderInventory(
  scope: MerchantOrderScope,
  order = scope.selectedOrder,
  { buyerQuoteAccepted = false }: { buyerQuoteAccepted?: boolean } = {}
) {
  const {
    merchantPubkey: pubkey,
    captureFreshOrderAuthority,
    isCurrentOrderAction,
  } = scope
  if (!pubkey || !order) throw new Error("No order selected.")
  const authority = captureFreshOrderAuthority()
  const result = await acceptMerchantOrderOnDevice({
    merchantPubkey: pubkey,
    authenticatedPubkey: scope.authenticatedPubkey,
    shouldContinue: () => isCurrentOrderAction(authority),
    order,
    orderProducts: scope.orderProducts,
    pricingRate: scope.pricingRate,
    decisions: scope.stores.decisions,
    buyerQuoteAccepted,
    getProductsByIds: scope.deps?.getProductsByIds,
  })
  await scope.refreshAcceptedInventory(pubkey, order.id)
  // Accepting does not price shipping the seller's policy does not price.
  const shipping = getOrderPolicyShipping(order)
  scope.setInventoryNotice(
    "Accepted and inventory saved on this device. Signing and delivery may still be pending." +
      (shipping.status === "unpriced" ? ` ${shipping.reason}` : "")
  )
  return result
}

/**
 * Cancel releases the order's accepted stock on this device and reopen
 * reserves it again, each once; the listing is republished as on acceptance.
 */
async function moveAcceptedOrderStock(
  scope: MerchantOrderScope,
  authority: MerchantOrderAuthority,
  orderId: string,
  order: OrderSchema | null,
  kind: "released" | "reserved"
): Promise<void> {
  const session = {
    merchantPubkey: authority.accountPubkey,
    authenticatedPubkey: scope.authenticatedPubkey,
    shouldContinue: () => scope.isCurrentOrderAction(authority),
  }
  if (!(await moveMerchantOrderStock({ ...session, orderId, order, kind })))
    return
  await scope.refreshAcceptedInventory(session.merchantPubkey, orderId)
  const moved =
    kind === "released" ? "Reserved stock released" : "Stock reserved again"
  scope.setInventoryNotice(
    `${moved} on this device. Signing and delivery may still be pending.`
  )
  await publishAcceptedInventory(scope, authority, orderId, moved)
}

/**
 * Sign and publish the listing revisions this device's stock moves left, as
 * acceptance does. A failure is left for "Retry acceptance publication" and
 * the notice says so.
 */
async function publishAcceptedInventory(
  scope: MerchantOrderScope,
  authority: MerchantOrderAuthority,
  orderId: string,
  done: string
): Promise<void> {
  const { pending, error } = await publishMerchantAcceptedInventory({
    merchantPubkey: authority.accountPubkey,
    authenticatedPubkey: scope.authenticatedPubkey,
    shouldContinue: () => scope.isCurrentOrderAction(authority),
    orderId,
    resume: scope.deps?.resumeAcceptedOrderPublication,
  })
  if (pending)
    scope.setInventoryNotice(
      `${done} locally. Inventory publication needs retry.${withReason(error)}`
    )
}

/** The failure's own words after a notice, as one more sentence. */
function withReason(error: string | undefined): string {
  const reason = error?.trim()
  if (!reason) return ""
  return ` ${reason}${/[.!?]$/.test(reason) ? "" : "."}`
}

/** Accept, decline, cancel or complete the order: the status the action names. */
export function advanceMerchantOrderStatus(
  scope: MerchantOrderScope,
  {
    nextStatus,
    conversation,
  }: {
    nextStatus: KnownOrderStatus
    conversation?: MerchantConversationSummary
  }
) {
  const {
    merchantPubkey: pubkey,
    authenticatedPubkey,
    selected,
    captureFreshOrderAuthority,
    isCurrentOrderAction,
  } = scope
  const { operationalDelivery } = scope.view
  const target = actionOrder(pubkey, (conversation ?? selected)?.orderId)
  return runExclusiveOrderActionOn(scope.lock, target, async () => {
    const authority = captureFreshOrderAuthority()
    const actionConversation = conversation ?? selected
    if (!pubkey || !actionConversation || authority.accountPubkey !== pubkey) {
      throw new Error("No conversation selected")
    }
    if (nextStatus === "shipped" || nextStatus === "complete") {
      await assertPaidForFulfillment(scope)
    }
    let inventoryAcceptanceAt: number | undefined
    const orderMessage = actionConversation.messages?.find(
      (message) => message.type === "order"
    )
    if (nextStatus === "cancelled") {
      await moveAcceptedOrderStock(
        scope,
        authority,
        actionConversation.orderId,
        orderMessage?.type === "order" ? orderMessage.payload : null,
        "released"
      )
    }
    if (nextStatus === "accepted") {
      if (orderMessage?.type !== "order")
        throw new Error("The original order is unavailable.")
      const acceptance = await commitMerchantOrderInventory(
        scope,
        orderMessage.payload
      )
      inventoryAcceptanceAt = acceptance.order.acceptedAt
      await publishAcceptedInventory(
        scope,
        authority,
        acceptance.order.orderId,
        "Accepted"
      )
    }
    let delivery:
      Awaited<ReturnType<typeof publishMerchantOrderMessage>> | undefined
    try {
      delivery = await (
        scope.deps?.publishMerchantOrderMessage ?? publishMerchantOrderMessage
      )({
        merchantPubkey: pubkey,
        buyerPubkey: actionConversation.buyerPubkey,
        orderId: actionConversation.orderId,
        type: "status_update",
        tags: [["status", nextStatus]],
        payload: { status: nextStatus },
        inventoryAcceptanceAt,
        delivery: operationalDelivery,
        signerInteraction: "external",
        authenticatedPubkey,
        shouldContinue: () => isCurrentOrderAction(authority),
      })
    } catch (error) {
      if (nextStatus !== "accepted") throw error
      scope.setInventoryNotice(
        "Accepted locally. The buyer notification and inventory publication can be retried."
      )
    }
    if (!isCurrentOrderAction(authority)) {
      throw new Error("Merchant signer session changed")
    }
    return { authority, actionConversation, delivery }
  })
}

/**
 * Reopen a cancelled order with the status it had before the cancellation.
 * Stock its cancellation released is reserved again first.
 */
export function reopenMerchantOrder(
  scope: MerchantOrderScope,
  input: MerchantReopenInput
) {
  const {
    authenticatedPubkey,
    captureFreshOrderAuthority,
    isCurrentOrderAction,
  } = scope
  const target = actionOrder(input.merchantPubkey, input.orderId)
  return runExclusiveOrderActionOn(scope.lock, target, async () => {
    const authority = captureFreshOrderAuthority()
    if (authority.accountPubkey !== input.merchantPubkey) {
      throw new Error("Merchant signer is not connected")
    }
    await moveAcceptedOrderStock(
      scope,
      authority,
      input.orderId,
      scope.selectedOrder?.id === input.orderId ? scope.selectedOrder : null,
      "reserved"
    )
    const delivery = await (
      scope.deps?.publishMerchantOrderMessage ?? publishMerchantOrderMessage
    )({
      merchantPubkey: input.merchantPubkey,
      buyerPubkey: input.buyerPubkey,
      orderId: input.orderId,
      type: "status_update",
      tags: input.transition.tags,
      payload: input.transition.payload,
      delivery: input.delivery,
      signerInteraction: "external",
      authenticatedPubkey,
      shouldContinue: () => isCurrentOrderAction(authority),
    })
    return { authority, delivery }
  })
}

/**
 * Confirm payment by hand. An order not yet accepted is accepted on this
 * device first and its listing republished, as acceptance does; no
 * `accepted` message is sent. `buyerQuoteAccepted` accepts a paid order whose
 * price is now below the listing, after the merchant was warned.
 */
export function confirmMerchantOrderPayment(
  scope: MerchantOrderScope,
  input: MerchantPaymentConfirmationInput,
  { buyerQuoteAccepted = false }: { buyerQuoteAccepted?: boolean } = {}
) {
  const {
    authenticatedPubkey,
    selected,
    captureFreshOrderAuthority,
    isCurrentOrderAction,
  } = scope
  const target = actionOrder(input.merchantPubkey, input.orderId)
  return runExclusiveOrderActionOn(scope.lock, target, async () => {
    const authority = captureFreshOrderAuthority()
    if (authority.accountPubkey !== input.merchantPubkey) {
      throw new Error("Payment confirmation belongs to another account")
    }
    // Paid published here already (by hand or by the automatic check) is not
    // published again from an order list that has not caught up yet.
    if (target && isOrderPaidHere(target))
      throw new Error("This order's payment is already confirmed.")
    if (
      input.order &&
      selected &&
      !getMerchantConversationState(selected).accepted
    ) {
      await commitMerchantOrderInventory(scope, input.order, {
        buyerQuoteAccepted,
      })
      await publishAcceptedInventory(
        scope,
        authority,
        input.order.id,
        "Accepted"
      )
    }
    await readMerchantAcceptedOrder({
      merchantPubkey: input.merchantPubkey,
      orderId: input.orderId,
      order: input.order,
    })
    const result = await (
      scope.deps?.confirmMerchantPayment ?? confirmMerchantPayment
    )({
      ...input,
      authenticatedPubkey,
      shouldContinue: () => isCurrentOrderAction(authority),
    })
    if (target) recordOrderPaid(target)
    return { authority, result }
  })
}

/** Send the carrier and tracking of a paid physical order. */
export function sendMerchantShippingUpdate(
  scope: MerchantOrderScope,
  draft: MerchantShippingDraft
) {
  const {
    merchantPubkey: pubkey,
    authenticatedPubkey,
    selected,
    captureFreshOrderAuthority,
    isCurrentOrderAction,
  } = scope
  const { operationalDelivery, buyerInboxKnown } = scope.view
  const { trackingNumber, carrier, trackingUrl, shippingNote } = draft
  return runExclusiveOrderAction(scope.lock, async () => {
    const authority = captureFreshOrderAuthority()
    const actionConversation = selected
    if (!pubkey || !actionConversation || authority.accountPubkey !== pubkey) {
      throw new Error("No ready merchant signer for this order")
    }
    await assertPaidForFulfillment(scope)
    const prepared = prepareShippingUpdate({
      trackingNumber,
      carrier,
      trackingUrl,
      note: shippingNote,
    })
    const delivery = await (
      scope.deps?.publishMerchantOrderMessage ?? publishMerchantOrderMessage
    )({
      merchantPubkey: pubkey,
      buyerPubkey: actionConversation.buyerPubkey,
      orderId: actionConversation.orderId,
      type: "shipping_update",
      tags: [
        ["tracking", prepared.trackingNumber],
        ["carrier", prepared.carrier],
      ],
      payload: {
        carrier: prepared.carrier,
        trackingNumber: prepared.trackingNumber,
        trackingUrl: prepared.trackingUrl,
        note: prepared.note,
      },
      delivery: operationalDelivery,
      signerInteraction: "external",
      authenticatedPubkey,
      shouldContinue: () => isCurrentOrderAction(authority),
    })
    return {
      authority,
      actionConversation,
      delivery,
      buyerInboxKnown,
      draft: {
        trackingNumber,
        carrier,
        trackingUrl,
        shippingNote,
      },
    }
  })
}

/**
 * Send the buyer a message on the order. Behind the order action lock, so it
 * cannot run beside an accept, confirm, cancel or stock update of the order.
 */
export function sendMerchantOrderNote(
  scope: MerchantOrderScope,
  content: string
) {
  const {
    merchantPubkey: pubkey,
    authenticatedPubkey,
    selected,
    captureFreshOrderAuthority,
    isCurrentOrderAction,
  } = scope
  const { operationalDelivery } = scope.view
  const target = actionOrder(pubkey, selected?.orderId)
  return runExclusiveOrderActionOn(scope.lock, target, async () => {
    const authority = captureFreshOrderAuthority()
    const actionConversation = selected
    if (!pubkey || !actionConversation || authority.accountPubkey !== pubkey) {
      throw new Error("No ready merchant signer for this order")
    }
    assertBuyerHasNostrInbox(scope)
    const preparedContent = content.trim()
    if (!preparedContent) throw new Error("Message is required")
    const delivery = await (
      scope.deps?.publishMerchantOrderMessage ?? publishMerchantOrderMessage
    )({
      merchantPubkey: pubkey,
      buyerPubkey: actionConversation.buyerPubkey,
      orderId: actionConversation.orderId,
      type: "message",
      payload: {
        note: preparedContent,
      },
      delivery: operationalDelivery,
      signerInteraction: "external",
      authenticatedPubkey,
      shouldContinue: () => isCurrentOrderAction(authority),
    })
    return { authority, actionConversation, content, delivery }
  })
}

/**
 * Replay the saved acceptance (no new debit), resume the inventory
 * publication and tell the buyer again. Behind the order action lock, so it
 * cannot run beside an accept, cancel or reopen of the order.
 */
export function retryMerchantAcceptancePublication(
  scope: MerchantOrderScope
): Promise<void> {
  const {
    merchantPubkey: pubkey,
    authenticatedPubkey,
    selectedOrder,
    captureFreshOrderAuthority,
    isCurrentOrderAction,
  } = scope
  const { merchantPaid, merchantOrderState, operationalDelivery } = scope.view
  const target = actionOrder(pubkey, selectedOrder?.id)
  return runExclusiveOrderActionOn(scope.lock, target, async () => {
    if (!pubkey || !selectedOrder) throw new Error("No order selected.")
    const authority = captureFreshOrderAuthority()
    const acceptance = await getOwnMerchantInventoryAcceptedOrderRow(
      pubkey,
      selectedOrder.id
    )
    if (!acceptance) throw new Error("The saved acceptance is unavailable.")
    // The existing-order fast path verifies the original buyer and terms;
    // retry must not retarget a saved decision to a conflicting order ID.
    await acceptMerchantOrder({
      merchantPubkey: pubkey,
      authenticatedPubkey,
      shouldContinue: () => isCurrentOrderAction(authority),
      order: selectedOrder,
      products: [],
    })
    const result = await (
      scope.deps?.resumeAcceptedOrderPublication ??
      resumeAcceptedOrderPublication
    )({
      merchantPubkey: pubkey,
      authenticatedPubkey,
      shouldContinue: () => isCurrentOrderAction(authority),
    })
    // A later milestone already communicates acceptance to the buyer.
    if (
      !merchantPaid &&
      (!merchantOrderState.status ||
        ["pending", "accepted"].includes(merchantOrderState.status))
    ) {
      await (
        scope.deps?.publishMerchantOrderMessage ?? publishMerchantOrderMessage
      )({
        merchantPubkey: pubkey,
        buyerPubkey: selectedOrder.buyerPubkey,
        orderId: selectedOrder.id,
        type: "status_update",
        tags: [["status", "accepted"]],
        payload: { status: "accepted" },
        inventoryAcceptanceAt: acceptance.acceptedAt,
        delivery: operationalDelivery,
        signerInteraction: "external",
        authenticatedPubkey,
        shouldContinue: () => isCurrentOrderAction(authority),
      })
    }
    scope.setInventoryNotice(
      result.pending
        ? `Accepted. Some inventory publication is still pending.${withReason(result.error)}`
        : "Accepted inventory updates published."
    )
  })
}
