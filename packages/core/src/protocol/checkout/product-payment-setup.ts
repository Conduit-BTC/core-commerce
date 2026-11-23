import { isValidLud16Address } from "./lightning-invoice"
import { getMerchantPaymentProfileState } from "./merchant-payment-readiness"

export type ProductPaymentSetupState =
  "checking" | "ready" | "missing" | "unavailable"

/**
 * Whether the merchant's profile carries a usable Lightning address, judged
 * by the same profile rule the buyer's checkout uses
 * (`getMerchantPaymentProfileState`): "checking" while the profile is loading
 * or refreshing, "unavailable" when it cannot be read with confidence.
 */
export function getProductPaymentSetupState(input: {
  lud16?: string | null
  isLoading: boolean
  isFetching: boolean
  lookupSettled: boolean
  evidenceIncomplete: boolean
  positiveAddressEvidence: boolean
  error?: unknown
}): ProductPaymentSetupState {
  const profileState = getMerchantPaymentProfileState(input)
  if (profileState === "loading") return "checking"
  if (profileState === "unavailable") return "unavailable"
  return isValidLud16Address(input.lud16?.trim() ?? "") ? "ready" : "missing"
}
