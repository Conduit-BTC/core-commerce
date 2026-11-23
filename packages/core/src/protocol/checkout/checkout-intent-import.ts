import type { CartItem } from "../cart/cart-model"

export type CheckoutImportError =
  | "merchant_scope_mismatch"
  | "product_unresolved"
  | "relay_unavailable"
  | "product_unavailable"
  | "incompatible_checkout"

export type CheckoutImportPreparation =
  | {
      status: "ready"
      merchantPubkey: string
      items: CartItem[]
    }
  | { status: "error"; error: CheckoutImportError }
