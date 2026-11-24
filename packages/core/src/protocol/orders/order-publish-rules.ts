import { getEventHash } from "nostr-tools"
import type { PrivateMessageEvent } from "../messaging/model"
import type { OrderDeliveryRoute, OrderRelayDeliveryRecord } from "./model"

/**
 * Shared buyer order-message publishing (extracted from `checkout.tsx` so the
 * route and the route-independent payment service publish identically).
 *
 * These helpers have no React dependencies: they gift-wrap a kind-16 order
 * rumor to the merchant and, for authenticated buyers, a buyer self-copy. Guest
 * orders are merchant-only and keep only the redacted local lifecycle record.
 */

export type BuyerMessageDeliveryResult = {
  buyerSelfCopyError: string | null
  localCacheError: string | null
  checkpointFailure?: true
  /** Write lane that delivered the merchant leg (CND-208). */
  deliveryRoute: OrderDeliveryRoute
  /** Exact encrypted recipient wrap + per-relay outcomes for bounded retry. */
  orderRelayDelivery?: OrderRelayDeliveryRecord
  /** Non-blocking, content-free outcome for the advisory notification. */
  companionNotification: Promise<OrderCompanionNotificationStatus>
  /** Memoized recovery work that the owning checkout starts at a safe time. */
  startPostAcceptanceWork?: () => Promise<BuyerPostAcceptanceResult>
}

export type BuyerPostAcceptanceResult = {
  buyerSelfCopyError: string | null
  localCacheError: string | null
  checkpointFailure?: true
  companionNotification: OrderCompanionNotificationStatus
}

export type BuyerOrderPublishPhase =
  "not_staged" | "staged" | "write_started" | "accepted_committed"

export class BuyerOrderPublishError extends Error {
  readonly phase: BuyerOrderPublishPhase
  readonly cause: unknown

  constructor(message: string, phase: BuyerOrderPublishPhase, cause: unknown) {
    super(message)
    this.name = "BuyerOrderPublishError"
    this.phase = phase
    this.cause = cause
  }
}

export function shouldPreserveCheckoutOrderAttempt(error: unknown): boolean {
  return error instanceof BuyerOrderPublishError && error.phase !== "not_staged"
}

export type OrderCompanionNotificationStatus =
  | "sent"
  | "skipped_non_declared_route"
  | "skipped_non_order"
  | "skipped_session_changed"
  | "failed"

/** Stamp the buyer pubkey + derive the rumor id (so it can be cached/wrapped). */
export function prepareBuyerRumor(
  rumor: PrivateMessageEvent,
  buyerPubkey: string
): void {
  // Preserve the deployed named grammar and freeze its exact retry identity.
  if (rumor.pubkey && rumor.pubkey !== buyerPubkey)
    throw new Error("Buyer order rumor author does not match the account.")
  rumor.pubkey = buyerPubkey
  try {
    if (
      rumor.id &&
      rumor.id !== getEventHash({ ...rumor, created_at: rumor.created_at! })
    ) {
      throw new Error("Buyer order rumor id does not match its content.")
    }
    rumor.id = getEventHash({ ...rumor, created_at: rumor.created_at! })
  } catch (error) {
    if (error instanceof Error && error.message.includes("does not match"))
      throw error
    throw new Error("Failed to derive buyer order rumor id.", { cause: error })
  }
}

/**
 * Translate a delivery result into a buyer-facing notice when a non-critical
 * leg (local cache or buyer self-copy) needs retry. The merchant copy is always
 * critical and throws on failure, so reaching here means at least one intended
 * delivery relay accepted the merchant leg for pickup.
 */
export function getDeliveryNotice(
  delivery: Pick<
    BuyerMessageDeliveryResult,
    "localCacheError" | "buyerSelfCopyError" | "checkpointFailure"
  >,
  label: string
): string | null {
  if (delivery.localCacheError && delivery.buyerSelfCopyError) {
    return `${label} was accepted by Nostr delivery relays for merchant pickup, but order history recovery needs retry.`
  }
  if (delivery.localCacheError) {
    return `${label} was accepted by Nostr delivery relays for merchant pickup. Order history may update after relay sync.`
  }
  if (delivery.checkpointFailure) {
    return `${label} was accepted by Nostr delivery relays for merchant pickup and saved locally, but its delivery status could not be saved. Do not send it again.`
  }
  if (delivery.buyerSelfCopyError) {
    return `${label} was accepted by Nostr delivery relays for merchant pickup and saved locally. Buyer relay backup needs retry.`
  }
  return null
}
