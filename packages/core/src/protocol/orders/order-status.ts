// Shared order-status presentation + a flow-aware state model.
//
// The apps support two order flows that emit the same NIP-17 messages in a
// different order:
//   - prepaid ("zap-out"): the buyer pays at checkout, then the merchant
//     accepts. Payment precedes acceptance.
//   - invoice ("order-first"): the merchant accepts, sends an invoice, then the
//     buyer pays. Acceptance precedes payment.
// Buyer evidence and merchant-confirmed settlement remain separate gates. Once
// the merchant confirms settlement, acceptance is implied: the remaining
// choice is to fulfill or cancel/refund, not to accept a paid order again.
//
// Types mirror @conduit-markets/ui's StatusPill variant and StatusStepperRow shape
// structurally so callers can pass the output straight through — without core
// depending on @conduit-markets/ui.

import { isKnownOrderStatus, type KnownOrderStatus } from "./order-schema"
import type { ParsedOrderMessage } from "./order-message"
import type { PaymentEvidenceShown } from "./model"
import { titleCase } from "../kernel/format"

type OrderStatusTone = "success" | "info" | "warning" | "error" | "neutral"

export interface OrderStatusDisplay {
  tone: OrderStatusTone
  label: string
}

type OrderTimelineStepStatus =
  "waiting" | "in_progress" | "complete" | "failed" | "retry_needed"

interface OrderTimelineStep {
  key: string
  title: string
  subtitle?: string
  status: OrderTimelineStepStatus
  label?: string
}

interface MerchantOrderCancellation {
  /** Immutable id of the currently observed cancellation event. */
  eventId: string
  /** Non-terminal status restored by an explicit correction. */
  resumeStatus: KnownOrderStatus
}

/** Derived merchant-facing order state, independent of message ordering. */
export interface MerchantOrderState {
  status: string | null | undefined
  /** Present only when the effective cancellation can be safely reopened. */
  cancellation?: MerchantOrderCancellation
  /** Merchant-confirmed payment has been observed. */
  paid?: boolean
  /** What the merchant's latest paid status message says the payment rests on. */
  paymentEvidence?: PaymentEvidenceShown
  /** Buyer payment evidence has been observed, but may still need verification. */
  paymentObserved?: boolean
  /** The buyer specifically reported an external payment. */
  paymentReported?: boolean
  /** Merchant acceptance has been observed anywhere in the trusted history. */
  accepted?: boolean
  /** The merchant has sent a payment request (invoice) for this order. */
  invoiceSent?: boolean
  /** A merchant shipping update has been recorded, with or without tracking. */
  shippingUpdated?: boolean
  /** False only for an explicitly digital-only order. */
  requiresShipping?: boolean
  /** Exact fulfillment lane when the order snapshot is available. */
  fulfillmentMode?: "shipping" | "digital" | "unknown"
  /** False for a known out-of-band guest; `unknown` for partial identity reads. */
  buyerReplyable?: boolean | "unknown"
}

export type OrderFlow = "prepaid" | "invoice"

// Statuses that imply the order has been accepted-or-beyond / shipped-or-beyond,
// used so a later status backfills earlier gates. None implies payment.
const ACCEPTED_STATUSES = new Set([
  "accepted",
  "processing",
  "shipped",
  "complete",
  "delivered",
])
const SHIPPED_STATUSES = new Set(["shipped", "complete", "delivered"])
const DELIVERED_STATUSES = new Set(["delivered", "complete"])
// Statuses a paid order has passed: a later one of these does not take it back.
const BEFORE_PAID_STATUSES = new Set(["pending", "invoiced", "accepted"])
const TERMINAL_ACTION_STATUSES = new Set([
  "cancelled",
  "complete",
  "delivered",
  "refund_requested",
])

type MerchantStatusMessage = Extract<
  ParsedOrderMessage,
  { type: "status_update" }
>

interface EffectiveMerchantOrderStatus {
  /** Latest effective status, including forward-compatible values. */
  status: string | null
  /** Latest effective status understood by this client. */
  knownStatus: KnownOrderStatus | null
  cancellation?: MerchantOrderCancellation
  /** Exact cancellation proven corrected within this observed event set. */
  reopenedCancellationId?: string
}

interface MerchantOrderParticipants {
  buyerPubkey: string
  merchantPubkey: string
}

function normalizeStatus(status: string | null | undefined): string {
  return (status ?? "pending").toLowerCase()
}

function knownOrderStatus(
  status: string | null | undefined
): KnownOrderStatus | null {
  if (status == null) return null
  const normalized = normalizeStatus(status)
  return isKnownOrderStatus(normalized) ? normalized : null
}

function safeOperationalStatus(
  status: string | null | undefined
): KnownOrderStatus | null {
  if (status == null) return null
  const normalized = normalizeStatus(status)
  if (!isKnownOrderStatus(normalized)) return null
  return TERMINAL_ACTION_STATUSES.has(normalized) ? null : normalized
}

function hasMerchantOrder(
  messages: readonly ParsedOrderMessage[],
  participants: MerchantOrderParticipants
): boolean {
  return messages.some(
    (message) =>
      message.type === "order" &&
      message.senderPubkey === participants.buyerPubkey &&
      message.recipientPubkey === participants.merchantPubkey
  )
}

function merchantStatusMessages(
  messages: readonly ParsedOrderMessage[],
  participants: MerchantOrderParticipants
): MerchantStatusMessage[] {
  const unique = new Map<string, MerchantStatusMessage>()
  for (const message of messages) {
    if (
      message.type !== "status_update" ||
      message.senderPubkey !== participants.merchantPubkey ||
      message.recipientPubkey !== participants.buyerPubkey ||
      unique.has(message.id)
    ) {
      continue
    }
    unique.set(message.id, message)
  }

  const ordered = [...unique.values()].sort(
    (left, right) =>
      left.createdAt - right.createdAt || left.id.localeCompare(right.id)
  )

  // An exact cancellation reference is stronger causal evidence than either
  // second-granularity timestamps or clock skew. Defer only corrections that
  // would otherwise sort before their referenced cancellation, preserving the
  // ordinary event order everywhere else. This is a projection of the observed
  // set, not a claim that a relay view is globally complete.
  const indexById = new Map(
    ordered.map((message, index) => [message.id, index] as const)
  )
  const deferredByCancellation = new Map<string, MerchantStatusMessage[]>()
  const deferredIds = new Set<string>()

  for (let index = 0; index < ordered.length; index += 1) {
    const message = ordered[index]
    const cancellationId = message?.payload.reopens
    const cancellationIndex = cancellationId
      ? indexById.get(cancellationId)
      : undefined
    if (
      !message ||
      !cancellationId ||
      cancellationIndex === undefined ||
      cancellationIndex <= index ||
      !safeOperationalStatus(message.payload.status) ||
      normalizeStatus(ordered[cancellationIndex]?.payload.status) !==
        "cancelled"
    ) {
      continue
    }
    const bucket = deferredByCancellation.get(cancellationId) ?? []
    bucket.push(message)
    deferredByCancellation.set(cancellationId, bucket)
    deferredIds.add(message.id)
  }

  if (deferredIds.size === 0) return ordered

  const projected: MerchantStatusMessage[] = []
  for (const message of ordered) {
    if (deferredIds.has(message.id)) continue
    projected.push(message)
    projected.push(...(deferredByCancellation.get(message.id) ?? []))
  }
  return projected
}

/**
 * Project the effective merchant status from the currently observed message
 * set. A cancellation remains active until the merchant appends a correction
 * that references that exact cancellation and restores its prior active state.
 */
export function getEffectiveMerchantOrderStatus(
  messages: readonly ParsedOrderMessage[],
  participants: MerchantOrderParticipants,
  fallbackStatus: string | null = null
): EffectiveMerchantOrderStatus {
  const statuses = merchantStatusMessages(messages, participants)
  if (statuses.length === 0) {
    return {
      status: fallbackStatus,
      knownStatus: knownOrderStatus(fallbackStatus),
    }
  }
  let status: string | null = hasMerchantOrder(messages, participants)
    ? "pending"
    : fallbackStatus
  let knownStatus = knownOrderStatus(status)
  let cancellation: MerchantOrderCancellation | undefined
  let reopenedCancellationId: string | undefined

  for (const message of statuses) {
    const { status: messageStatus, reopens } = message.payload
    const nextStatus = normalizeStatus(messageStatus)

    if (cancellation) {
      const correctedStatus =
        reopens === cancellation.eventId
          ? safeOperationalStatus(messageStatus)
          : null
      if (correctedStatus) {
        // The merchant-signed correction is authoritative for the restored
        // active status. Another bounded view may not have observed the same
        // pre-cancellation status that this client did.
        status = correctedStatus
        knownStatus = correctedStatus
        reopenedCancellationId = cancellation.eventId
        cancellation = undefined
      } else if (!reopens && nextStatus === "cancelled") {
        // A newer independent cancellation supersedes the earlier marker but
        // preserves the same pre-cancellation state for a possible correction.
        cancellation = { ...cancellation, eventId: message.id }
      } else if (!reopens && TERMINAL_ACTION_STATUSES.has(nextStatus)) {
        // A later terminal status remains a terminal progression. It can
        // supersede cancellation without reopening the active workflow.
        status = nextStatus
        knownStatus = knownOrderStatus(nextStatus)
        cancellation = undefined
      }
      continue
    }

    // A correction marker is never a generic status transition. Stale,
    // unknown, and replayed references leave the current projection unchanged.
    if (reopens) continue

    if (
      TERMINAL_ACTION_STATUSES.has(normalizeStatus(status)) &&
      !TERMINAL_ACTION_STATUSES.has(nextStatus)
    ) {
      continue
    }

    // Statuses can share a second and then sort by event id, and another
    // client may send "accepted" after "paid": paid never goes back.
    if (
      normalizeStatus(status) === "paid" &&
      BEFORE_PAID_STATUSES.has(nextStatus)
    ) {
      continue
    }

    if (nextStatus === "cancelled") {
      const resumeStatus = safeOperationalStatus(knownStatus)
      status = "cancelled"
      knownStatus = "cancelled"
      reopenedCancellationId = undefined
      if (resumeStatus) {
        cancellation = { eventId: message.id, resumeStatus }
      }
      continue
    }

    status = isKnownOrderStatus(nextStatus) ? nextStatus : messageStatus
    if (isKnownOrderStatus(nextStatus)) knownStatus = nextStatus
  }

  return {
    status,
    knownStatus,
    ...(status === "cancelled" && cancellation ? { cancellation } : {}),
    ...(reopenedCancellationId ? { reopenedCancellationId } : {}),
  }
}

export interface MerchantOrderReopenTransition {
  tags: string[][]
  payload: { status: KnownOrderStatus; reopens: string }
}

/** Canonical status update for correcting the effective cancellation. */
export function getMerchantOrderReopenTransition(
  state: MerchantOrderState
): MerchantOrderReopenTransition | null {
  if (normalizeStatus(state.status) !== "cancelled" || !state.cancellation) {
    return null
  }
  const { eventId, resumeStatus } = state.cancellation
  return {
    tags: [
      ["status", resumeStatus],
      ["reopens", eventId],
    ],
    payload: { status: resumeStatus, reopens: eventId },
  }
}

function toState(
  input: MerchantOrderState | string | null | undefined
): MerchantOrderState {
  if (input == null || typeof input === "string")
    return { status: input ?? null }
  return input
}

function getMerchantOrderFulfillmentMode(
  state: Pick<MerchantOrderState, "fulfillmentMode" | "requiresShipping">
): "shipping" | "digital" | "unknown" {
  if (state.fulfillmentMode) return state.fulfillmentMode
  if (state.requiresShipping === false) return "digital"
  return "unknown"
}

/**
 * Paid only on the merchant's explicit "paid" status: confirmed by hand or by
 * the merchant's wallet. A shipping update or a shipped, complete or delivered
 * status is not payment: another client can send one without "paid".
 */
export function isMerchantOrderPaid(state: MerchantOrderState): boolean {
  return !!state.paid || normalizeStatus(state.status) === "paid"
}

/**
 * What the merchant's latest paid status message says the payment rests on.
 * A paid message without the field, or with a value this client does not
 * know, is the merchant's word with no evidence named (`merchant_unstated`),
 * told apart from an explicit confirmation by hand. A correction that
 * reopens a cancellation restores a status and is not a new confirmation, so
 * it is skipped. With no paid message there is no evidence, even where the
 * order counts as paid.
 */
export function getMerchantPaymentEvidence(
  messages: readonly ParsedOrderMessage[],
  participants: MerchantOrderParticipants
): PaymentEvidenceShown | undefined {
  const confirmations = merchantStatusMessages(messages, participants).filter(
    (message) =>
      normalizeStatus(message.payload.status) === "paid" &&
      !message.payload.reopens
  )
  const latest = confirmations[confirmations.length - 1]
  if (!latest) return undefined
  const { evidence } = latest.payload
  return evidence === "merchant_wallet" || evidence === "merchant_confirmation"
    ? evidence
    : "merchant_unstated"
}

const PAYMENT_EVIDENCE_LABELS: Record<PaymentEvidenceShown, string> = {
  payment_secret: "Paid: the payment secret matches the invoice",
  buyer_proof:
    "Payment proof sent: your payment secret matches the invoice. The seller has not confirmed payment yet.",
  merchant_wallet: "Paid: confirmed by the merchant's wallet",
  merchant_confirmation: "Paid: confirmed by the merchant",
  merchant_unstated:
    "Paid: marked paid by the merchant, in an older message that does not say how",
}

/** One short line for an orders screen, next to its paid state. */
export function getPaymentEvidenceLabel(kind: PaymentEvidenceShown): string {
  return PAYMENT_EVIDENCE_LABELS[kind]
}

export function isMerchantOrderAccepted(state: MerchantOrderState): boolean {
  return (
    isMerchantOrderPaid(state) ||
    !!state.accepted ||
    ACCEPTED_STATUSES.has(normalizeStatus(state.status))
  )
}

export function getOrderStatusDisplay(
  status: string | null | undefined
): OrderStatusDisplay {
  const normalized = normalizeStatus(status)
  // A copy, so a caller that changes it cannot change the shared table.
  return isKnownOrderStatus(normalized)
    ? { ...ORDER_STATUS_DISPLAYS[normalized] }
    : { tone: "neutral", label: titleCase(status ?? "") || "Unknown" }
}

const ORDER_STATUS_DISPLAYS: Record<KnownOrderStatus, OrderStatusDisplay> = {
  pending: { tone: "warning", label: "Pending" },
  invoiced: { tone: "info", label: "Invoiced" },
  paid: { tone: "info", label: "Paid" },
  accepted: { tone: "info", label: "Accepted" },
  processing: { tone: "info", label: "Processing" },
  shipped: { tone: "info", label: "Shipped" },
  complete: { tone: "success", label: "Complete" },
  delivered: { tone: "success", label: "Delivered" },
  cancelled: { tone: "neutral", label: "Cancelled" },
  refund_requested: { tone: "warning", label: "Refund requested" },
}

// Infer the flow: the buyer paid without ever being invoiced by the merchant.
// Used merchant-side, where the checkout mode isn't known.
export function deriveOrderFlow(
  input: MerchantOrderState | string | null | undefined
): OrderFlow {
  const state = toState(input)
  return (isMerchantOrderPaid(state) || !!state.paymentObserved) &&
    !state.invoiceSent
    ? "prepaid"
    : "invoice"
}

const PREPAID_CHECKOUT_MODES = new Set([
  "anonymous_public_zap",
  "public_zap_as_shopper",
  "public_zap",
])

// Map a known checkout mode to the flow. Buyers know their flow authoritatively
// from `checkoutMode`; merchants fall back to `deriveOrderFlow`.
export function orderFlowFromCheckoutMode(
  mode: string | null | undefined
): OrderFlow {
  return mode && PREPAID_CHECKOUT_MODES.has(mode) ? "prepaid" : "invoice"
}

interface StageSpec {
  key: string
  done: boolean
  complete: { title: string; subtitle: string }
  active: { title: string; subtitle: string }
  waiting: { title: string; subtitle: string }
}

export function buildOrderStatusTimeline(
  input: MerchantOrderState | string | null | undefined
): OrderTimelineStep[] {
  const state = toState(input)
  const status = normalizeStatus(state.status)
  const stoppedStatus =
    status === "cancelled" || status === "refund_requested" ? status : null
  const paid = isMerchantOrderPaid(state)
  const paymentObserved = paid || !!state.paymentObserved
  const acceptedGate = isMerchantOrderAccepted(state)
  const flow = deriveOrderFlow(state)
  const fulfillmentMode = getMerchantOrderFulfillmentMode(state)

  const placed: StageSpec = {
    key: "placed",
    done: true,
    complete: {
      title: "Order placed",
      subtitle: "Order received from buyer.",
    },
    active: {
      title: "Receiving order",
      subtitle: "Wait for the buyer's order details.",
    },
    waiting: {
      title: "Order",
      subtitle: "The buyer's order will appear here.",
    },
  }
  const payment: StageSpec = {
    key: "payment",
    done: paid,
    complete: {
      title: "Payment confirmed",
      subtitle: "Settlement confirmed by merchant.",
    },
    active: paymentObserved
      ? {
          title: "Confirm payment",
          subtitle: "Verify settlement before fulfilling the order.",
        }
      : flow === "prepaid"
        ? {
            title: "Await payment evidence",
            subtitle: "Verify the checkout payment when evidence arrives.",
          }
        : state.invoiceSent
          ? {
              title: "Await payment",
              subtitle: "Confirm payment after the buyer pays the invoice.",
            }
          : {
              title: "Request payment",
              subtitle:
                state.buyerReplyable === false
                  ? "Contact the buyer outside Nostr to request payment."
                  : state.buyerReplyable === "unknown"
                    ? "Recover the buyer identity before requesting payment."
                    : "Send an invoice to the buyer.",
            },
    waiting: {
      title: "Payment",
      subtitle:
        flow === "prepaid"
          ? "Verify payment evidence when it arrives."
          : "Accept the order before requesting payment.",
    },
  }
  const accepted: StageSpec = {
    key: "accepted",
    done: acceptedGate,
    complete: {
      title: "Order accepted",
      subtitle: "Merchant confirmed the order.",
    },
    active: {
      title: "Review order",
      subtitle:
        flow === "prepaid"
          ? "Accept the order after payment is confirmed."
          : "Accept the order to request payment.",
    },
    waiting: {
      title: "Order review",
      subtitle:
        flow === "prepaid"
          ? "Review the order after payment is verified."
          : "Review the order before requesting payment.",
    },
  }
  const shippedGate = !!state.shippingUpdated || SHIPPED_STATUSES.has(status)
  const shipped: StageSpec = {
    key: "shipped",
    done: shippedGate,
    complete: {
      title: "Shipped",
      subtitle: state.shippingUpdated
        ? "Tracking details recorded."
        : "Order marked shipped.",
    },
    active: {
      title: "Shipping in progress",
      subtitle: "Add tracking details to mark this order shipped.",
    },
    waiting: {
      title: "Shipping",
      subtitle: "Add tracking after payment is confirmed.",
    },
  }
  const delivered: StageSpec = {
    key: "delivered",
    done: DELIVERED_STATUSES.has(status),
    complete: {
      title: "Delivered",
      subtitle: "Order completed.",
    },
    active: {
      title: "Confirm delivery",
      subtitle: "Mark the order delivered when fulfillment is complete.",
    },
    waiting: {
      title: "Delivery",
      subtitle:
        fulfillmentMode === "digital" || state.requiresShipping === false
          ? "Confirm delivery after fulfilling the digital order."
          : "Confirm delivery after shipment.",
    },
  }

  // Payment and acceptance are ordered by the flow; everything else is shared.
  const fulfillmentStages =
    fulfillmentMode === "digital" || state.requiresShipping === false
      ? []
      : [shipped]
  const ordered =
    paymentObserved && !paid
      ? [placed, payment, accepted, ...fulfillmentStages, delivered]
      : flow === "prepaid"
        ? [placed, payment, accepted, ...fulfillmentStages, delivered]
        : [placed, accepted, payment, ...fulfillmentStages, delivered]

  let frontMarked = false
  const rows: OrderTimelineStep[] = []
  for (const stage of ordered) {
    if (stage.done) {
      rows.push({
        key: stage.key,
        title: stage.complete.title,
        subtitle: stage.complete.subtitle,
        status: "complete",
      })
      continue
    }
    if (!frontMarked) {
      frontMarked = true
      if (stoppedStatus) {
        rows.push({
          key: stage.key,
          title:
            stoppedStatus === "cancelled"
              ? "Order cancelled"
              : "Refund requested",
          subtitle:
            stoppedStatus === "cancelled"
              ? "No further order action is required."
              : "Coordinate the Lightning refund outside this app.",
          status: stoppedStatus === "cancelled" ? "failed" : "retry_needed",
          label:
            stoppedStatus === "cancelled" ? "Cancelled" : "Refund requested",
        })
        break
      }
      rows.push({
        key: stage.key,
        title: stage.active.title,
        subtitle: stage.active.subtitle,
        status: "in_progress",
      })
      continue
    }
    rows.push({
      key: stage.key,
      title: stage.waiting.title,
      subtitle: stage.waiting.subtitle,
      status: "waiting",
    })
  }
  return rows
}

type MerchantOrderActionKind = "primary" | "destructive"

export interface MerchantOrderAction {
  action:
    | "accept"
    | "confirm_payment"
    | "record_shipment"
    | "complete"
    | "cancel"
    | "reopen"
  /** Status to publish for state transitions; shipment publishes its domain event. */
  status?: KnownOrderStatus
  /** Button label for the action. */
  label: string
  kind: MerchantOrderActionKind
}

// The merchant's next actions, flow-aware and gate-driven. Shipping is gated on
// confirmed payment, and a shipment event leads to explicit completion rather
// than exposing the raw status vocabulary as a manual console.
export function getMerchantOrderActions(
  input: MerchantOrderState | string | null | undefined
): MerchantOrderAction[] {
  const state = toState(input)
  const status = normalizeStatus(state.status)

  if (!isKnownOrderStatus(status)) return []
  if (status === "cancelled" && state.cancellation) {
    return [
      {
        action: "reopen",
        label: "Reopen order",
        kind: "primary",
      },
    ]
  }
  if (TERMINAL_ACTION_STATUSES.has(status)) return []

  if (isMerchantOrderPaid(state)) {
    if (state.requiresShipping === false) {
      return [
        {
          action: "cancel",
          status: "cancelled",
          label: "Cancel order",
          kind: "destructive",
        },
        {
          action: "complete",
          status: "complete",
          label: "Confirm delivery",
          kind: "primary",
        },
      ]
    }
    if (!!state.shippingUpdated || status === "shipped") {
      return [
        {
          action: "complete",
          status: "complete",
          label: "Mark delivered",
          kind: "primary",
        },
      ]
    }
    return [
      {
        action: "cancel",
        status: "cancelled",
        label: "Cancel order",
        kind: "destructive",
      },
      {
        action: "record_shipment",
        label: "Add shipping details",
        kind: "primary",
      },
    ]
  }

  if (state.paymentObserved) {
    return [
      {
        action: "cancel",
        status: "cancelled",
        label: "Cancel order",
        kind: "destructive",
      },
      {
        action: "confirm_payment",
        status: "paid",
        label: "Confirm payment",
        kind: "primary",
      },
    ]
  }

  if (!isMerchantOrderAccepted(state)) {
    return [
      {
        action: "cancel",
        status: "cancelled",
        label: "Decline order",
        kind: "destructive",
      },
      {
        action: "accept",
        status: "accepted",
        label: "Accept order",
        kind: "primary",
      },
    ]
  }

  // Shipped (by another client) without "paid": the merchant can still
  // confirm the payment (owner ruling 2026-11-24); delivery follows from paid.
  if (SHIPPED_STATUSES.has(status))
    return [
      {
        action: "confirm_payment",
        status: "paid",
        label: "Confirm payment received",
        kind: "primary",
      },
    ]

  // Accepted but not paid: shipping is not offered yet. Payment can be
  // confirmed by hand once an invoice was sent, for a guest (paid outside
  // Nostr), and for a replyable buyer before any invoice (owner, 2026-11-30:
  // a buyer who already paid must not be invoiced again; sending an invoice
  // stays available beside it). A buyer inbox not yet known: cancel only.
  if (
    state.invoiceSent ||
    state.buyerReplyable === false ||
    state.buyerReplyable === true
  ) {
    return [
      {
        action: "cancel",
        status: "cancelled",
        label: "Cancel order",
        kind: "destructive",
      },
      {
        action: "confirm_payment",
        status: "paid",
        label: "Confirm payment received",
        kind: "primary",
      },
    ]
  }

  return [
    {
      action: "cancel",
      status: "cancelled",
      label: "Cancel order",
      kind: "destructive",
    },
  ]
}
