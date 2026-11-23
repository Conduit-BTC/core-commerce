import type { CartItem } from "../../protocol/cart/cart-model"
import { resolveCheckoutAttribution } from "../../protocol/checkout/checkout-attribution"
import type { CheckoutIntent } from "../../protocol/checkout/checkout-intent"
import type { CheckoutReferralClaim } from "../../protocol/checkout/checkout-referral"
import {
  clearCheckoutReferral,
  read,
  save,
} from "../../platform-web/storage/checkout-referral-store"

export function bindCheckoutReferral(
  intent: CheckoutIntent,
  merchantPubkey: string,
  purchaseId: string,
  sessionScope: string,
  createdAt = Date.now()
): void {
  const attribution = resolveCheckoutAttribution(intent)
  if (!attribution) {
    clearCheckoutReferral()
    return
  }
  save({
    ...attribution,
    linkMode: intent.mode,
    merchantPubkey,
    purchaseId,
    lines: intent.items
      .map(({ coordinate, quantity }) => ({ coordinate, quantity }))
      .sort((a, b) => a.coordinate.localeCompare(b.coordinate)),
    sessionScope,
    createdAt,
  })
}

export function getCheckoutReferralClaim(
  merchantPubkey: string | undefined,
  purchaseId: string | undefined,
  items: readonly CartItem[],
  sessionScope: string | undefined
): CheckoutReferralClaim | undefined {
  // A stale async buyer frame has no authority to read or clear a newer binding.
  if (!sessionScope) return undefined
  const current = read()
  if (!current) return undefined
  const lines = items
    .map((item) => ({ coordinate: item.productId, quantity: item.quantity }))
    .sort((a, b) => a.coordinate.localeCompare(b.coordinate))
  if (
    current.merchantPubkey !== merchantPubkey ||
    current.purchaseId !== purchaseId ||
    current.sessionScope !== sessionScope ||
    JSON.stringify(current.lines) !== JSON.stringify(lines)
  ) {
    clearCheckoutReferral()
    return undefined
  }
  return {
    ...(current.sourceDomain ? { sourceDomain: current.sourceDomain } : {}),
    sourceMethod: current.sourceMethod,
    ...(current.partnerCode ? { partnerCode: current.partnerCode } : {}),
    linkMode: current.linkMode,
  }
}
