import {
  getProfilePaymentAddress,
  type SelectedProfileContext,
} from "../identity/profile-frontier"

export type OrderPaymentAddressUpdate = {
  orderId: string
  merchantPubkey: string
  previousAddress: string
  newAddress: string
  expectedUpdatedAt: number
}

/**
 * The refusals for an address check that stops a payment before any wallet
 * call, shown as they are by the payment service and by Orders' retry.
 */
export const CURRENT_PROFILE_UNHELD_MESSAGE =
  "The merchant's newest profile could not be read from relays. Check the merchant's payment address on Orders before retrying. No payment was attempted."
export const SAVED_ADDRESS_NOT_ELIGIBLE_MESSAGE =
  "This order no longer accepts payment with its saved Lightning address."

/** Assess the selected signed authority independently of lifecycle admission. */
export function assessOrderPaymentAddress(
  context: SelectedProfileContext | undefined,
  merchantPubkey: string,
  savedAddress: string
):
  | "unchanged"
  | "unavailable"
  | "current_address_unusable"
  | "current_address_changed"
  | "current_profile_unheld" {
  if (context?.persistence === "unavailable") {
    throw new Error(
      "Saved profile authority is unavailable. Restore local storage and check the payment address again."
    )
  }
  if (context?.profile.pubkey !== merchantPubkey) return "unavailable"
  // A newer profile this device has seen but cannot read may have replaced
  // the saved address: unlike no profile at all, it never admits payment.
  if (!context.frontier) {
    return context.unheldFrontier ? "current_profile_unheld" : "unavailable"
  }
  const address = getProfilePaymentAddress(context)
  if (!address) return "current_address_unusable"
  if (address.toLowerCase() !== savedAddress.trim().toLowerCase()) {
    return "current_address_changed"
  }
  return "unchanged"
}
