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

export type CartHudCheckoutBlocker =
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

export type CartHudCapabilityInput = {
  listingFresh: boolean
  shopperPresetReady: boolean
  walletReady: boolean
  itemPricesAvailable: boolean
  shippingReady: boolean
  merchantLightningReady: boolean
}

export function getCartHudCheckoutCapability(
  input: CartHudCapabilityInput
): CartHudCheckoutCapability {
  const blockers: CartHudCheckoutBlocker[] = []
  if (!input.listingFresh) blockers.push("listing_freshness_unavailable")
  if (!input.shopperPresetReady) blockers.push("shopper_preset_unavailable")
  if (!input.walletReady) blockers.push("wallet_unavailable")
  if (!input.itemPricesAvailable) blockers.push("price_unavailable")
  if (!input.shippingReady) blockers.push("shipping_unavailable")
  if (!input.merchantLightningReady) {
    blockers.push("merchant_lightning_unavailable")
  }
  return {
    state: blockers.length === 0 ? "zap_ready" : "route_to_checkout",
    blockers,
  }
}

export function reconcileCartHudMerchant(
  current: string | null,
  merchants: readonly string[]
): string | null {
  if (current && merchants.includes(current)) return current
  return merchants[0] ?? null
}
