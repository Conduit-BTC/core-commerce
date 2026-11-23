import type { ShippingFieldKey } from "@conduit/core"

export const SHIPPING_PHONE_ERROR_ID = "ship-phone-error"
export const SHIPPING_EMAIL_ERROR_ID = "ship-email-error"

export function shippingFieldLabel(field: ShippingFieldKey): string {
  switch (field) {
    case "country":
      return "Country"
    case "firstName":
      return "First name"
    case "lastName":
      return "Last name"
    case "street":
      return "Street address"
    case "postalCode":
      return "Postal/ZIP code"
    case "city":
      return "City"
    case "state":
      return "State / Province / Region"
    case "email":
      return "Email"
    case "phone":
      return "Phone"
  }
}

export function getCheckoutEvidenceCheckingLabel(input: {
  availabilityChecking: boolean
}): string | null {
  if (input.availabilityChecking) return "Checking product availability"
  return null
}
