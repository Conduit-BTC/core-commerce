import type { CheckoutAttribution } from "./checkout-attribution"

export type CheckoutReferralClaim = CheckoutAttribution & {
  linkMode: "buy" | "cart"
}
