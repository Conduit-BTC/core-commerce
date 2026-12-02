import type { MerchantCheckoutCapability } from "@conduit-markets/core"

export function getMerchantCapabilityFallbackMessage(
  capability: MerchantCheckoutCapability
): string {
  if (capability.outcome === "blocked") {
    return (
      capability.blockedReason ??
      "An item in this cart is unavailable. Review the cart before checkout."
    )
  }
  if (capability.outcome === "preparing") {
    return "Checking merchant payment readiness."
  }
  if (capability.outcome === "zap_candidate") {
    return "Ready to zap out. Checkout confirms the merchant payment endpoint before paying."
  }
  if (capability.blockers.includes("low_stock_order_first")) {
    return "Checkout is needed: few left, so the seller confirms this order first."
  }
  if (capability.blockers.includes("price_unavailable")) {
    return "Checkout is needed to refresh the cart total."
  }
  if (capability.blockers.includes("shipping_unavailable")) {
    return "Checkout is needed to confirm shipping."
  }
  if (
    capability.blockers.includes("merchant_lightning_unavailable") ||
    capability.blockers.includes("lnurl_metadata_unavailable")
  ) {
    return "Checkout is needed to choose an available payment path."
  }
  if (capability.blockers.includes("amount_out_of_range")) {
    return "Checkout is needed because this total is outside the merchant's Lightning limits."
  }
  if (capability.blockers.includes("wallet_unavailable")) {
    return "Checkout is needed because an automatic wallet payment is not ready."
  }
  return "Checkout is needed to confirm shipping and payment readiness."
}

/** The cart's notice for stored lines it could not read and set aside. */
export function getSetAsideCartNotice(count: number): string | null {
  if (count <= 0) return null
  return count === 1
    ? "One item couldn't be loaded and was set aside."
    : `${count} items couldn't be loaded and were set aside.`
}
