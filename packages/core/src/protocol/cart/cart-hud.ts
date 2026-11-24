export function isCartHudPreparationEnabled(input: {
  expanded: boolean
  visible: boolean
  requestedScope: string | null
  currentScope: string
}): boolean {
  return (
    input.visible &&
    input.expanded &&
    input.requestedScope === input.currentScope
  )
}

type CartHudCheckoutBlocker =
  | "listing_freshness_unavailable"
  | "shopper_preset_unavailable"
  | "wallet_unavailable"
  | "price_unavailable"
  | "shipping_unavailable"
  | "merchant_lightning_unavailable"

export type CartHudCheckoutCapability = {
  state: "zap_ready" | "route_to_checkout"
  blockers: CartHudCheckoutBlocker[]
}

export function reconcileCartHudMerchant(
  current: string | null,
  merchants: readonly string[]
): string | null {
  if (current && merchants.includes(current)) return current
  return merchants[0] ?? null
}
