import type { ShopperShippingPreset } from "../identity/shopper-presets"
import type { ShippingFormState } from "./checkout-validation"

export const DEFAULT_CHECKOUT_SHIPPING: ShippingFormState = {
  firstName: "",
  lastName: "",
  street: "",
  line2: "",
  city: "",
  state: "",
  postalCode: "",
  country: "US",
  name: "",
  phone: "",
  email: "",
}

export type CheckoutShippingDraftOwnership = {
  hasValidDraft: boolean
  ownerPubkey: string | null
}

export type CheckoutShippingDraftOwnershipAction =
  "claim" | "clear" | "defer" | "restore" | "seed"

/**
 * Selects a storage action without receiving checkout address or contact data.
 * Pending restoration deliberately defers even ownership inspection decisions.
 */
export function getCheckoutShippingDraftOwnershipAction(input: {
  identityPubkey: string | null
  isRestorePending: boolean
  ownership: CheckoutShippingDraftOwnership
}): CheckoutShippingDraftOwnershipAction {
  if (input.isRestorePending) return "defer"
  if (!input.ownership.hasValidDraft) return "seed"

  if (input.identityPubkey) {
    if (input.ownership.ownerPubkey === input.identityPubkey) return "restore"
    return input.ownership.ownerPubkey === null ? "claim" : "clear"
  }

  return input.ownership.ownerPubkey === null ? "restore" : "clear"
}

export function getShippingFormFromPreset(
  preset: ShopperShippingPreset
): ShippingFormState {
  const names = preset.recipientName.trim().split(/\s+/u)
  const lastName = names.length > 1 ? (names.pop() ?? "") : ""
  return {
    ...DEFAULT_CHECKOUT_SHIPPING,
    firstName: names.join(" "),
    lastName,
    name: preset.recipientName,
    street: preset.addressLine1,
    line2: preset.addressLine2 ?? "",
    city: preset.city,
    state: preset.stateOrRegion ?? "",
    postalCode: preset.postalCode,
    country: preset.country,
    email: preset.email ?? "",
    phone: preset.phone ?? "",
  }
}

export function getIdentityBoundShippingPreset(
  identityPubkey: string | null,
  presetOwnerPubkey: string | null,
  preset: ShopperShippingPreset | null
): ShopperShippingPreset | null {
  return identityPubkey && identityPubkey === presetOwnerPubkey ? preset : null
}
