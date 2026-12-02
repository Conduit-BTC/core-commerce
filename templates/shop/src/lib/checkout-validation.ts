import type { ShippingFieldKey } from "@conduit-markets/core"

/**
 * The delivery form's input ids. The inputs use them, and the checkout
 * screen passes them to `useCheckoutActions`, which focuses the first invalid
 * field by its id when a submit fails. Rename an input's id here.
 */
export const SHIPPING_FIELD_IDS = {
  country: "ship-country",
  firstName: "ship-first-name",
  lastName: "ship-last-name",
  street: "ship-street",
  postalCode: "ship-postal",
  city: "ship-city",
  state: "ship-state",
  email: "ship-email",
  phone: "ship-phone",
} as const satisfies Record<ShippingFieldKey, string>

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
