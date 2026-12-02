// Checkout intent rules: the fragment, JSON, item and unit limits, the parsed intent and result shapes, and the partner code syntax.

import type { CheckoutSource } from "./checkout-attribution"

export const CHECKOUT_INTENT_MAX_FRAGMENT_BYTES = 8 * 1024
export const CHECKOUT_INTENT_MAX_JSON_BYTES = 6 * 1024
// Ceilings. A store may lower the item and per-line limits
// (`checkout.limits`); the byte and total-unit limits are fixed.
export const CHECKOUT_INTENT_MAX_ITEMS = 20
export const CHECKOUT_INTENT_MAX_QUANTITY_PER_LINE = 99
export const CHECKOUT_INTENT_MAX_UNITS = 100

export type CheckoutIntentItem = {
  product: string
  coordinate: string
  quantity: number
}

export type CheckoutIntent = {
  v: 1
  mode: "buy" | "cart"
  items: CheckoutIntentItem[]
  /** A syntactically valid claim. Registration is checked separately. */
  partner?: string
  source?: CheckoutSource
}

type CheckoutIntentError = "invalid_intent" | "unsupported_version"
export type CheckoutIntentParseResult =
  | { status: "valid"; intent: CheckoutIntent }
  | { status: "invalid"; error: CheckoutIntentError }

export function isCheckoutPartnerCode(value: string): boolean {
  return /^[a-z0-9][a-z0-9_-]{2,63}$/.test(value)
}
