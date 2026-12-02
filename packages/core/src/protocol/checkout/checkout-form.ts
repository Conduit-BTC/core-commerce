// The checkout form as the buyer filled it in, and what checkout builds from
// it: field validation, the shipping address, the contact and buyer notes,
// the guest contact, address validity, shipping-zone eligibility and the
// order lifecycle items. Pure; the statements are the checkout screen's, with
// the form values it closed over passed in as `form`.
import { getCartFulfillmentLane, type CartItem } from "../cart/cart-model"
import type {
  OrderGuestContact,
  OrderShippingZoneEligibility,
} from "../orders/model"
import type { ShippingAddressSchema } from "../orders/order-schema"
import {
  validateAddressConsistency,
  type AddressValidityResult,
} from "../shipping/address-validation"
import { getCartShippingDestinationEligibility } from "../shipping/cart-shipping-options"
import {
  buildShippingAddressFromForm,
  validateGuestContactFields,
  validateGuestShippingFields,
  validateShippingFields,
  type ShippingCountryRules,
  type ShippingFieldKey,
  type ShippingFormState,
  type ShippingValidationError,
} from "./checkout-validation"
import type { OrderLifecycleItem } from "./model"

export type CheckoutStep = "shipping" | "payment" | "signing" | "sending"

/** The checkout form values, and the cart and buyer facts that decide which fields count. */
export interface CheckoutForm {
  shipping: ShippingFormState
  note: string
  isGuestCheckout: boolean
  isShippingCheckout: boolean
  isAllDigital: boolean
  guestContactRequirements: { requirePhone: boolean }
  /** The app's `config.shipping`; left out, the core defaults. */
  shippingRules?: ShippingCountryRules
}

export const SHIPPING_VALIDATION_FIELDS: ShippingFieldKey[] = [
  "country",
  "firstName",
  "lastName",
  "street",
  "postalCode",
  "city",
  "state",
  "phone",
  "email",
]

export function isValidationField(
  field: keyof ShippingFormState
): field is ShippingFieldKey {
  return SHIPPING_VALIDATION_FIELDS.includes(field as ShippingFieldKey)
}

export function validateCheckoutDetails(
  form: CheckoutForm,
  nextShipping: ShippingFormState
): ShippingValidationError[] {
  const { isAllDigital, isGuestCheckout, guestContactRequirements } = form
  const options = { ...guestContactRequirements, ...form.shippingRules }
  if (isAllDigital) {
    return isGuestCheckout
      ? validateGuestContactFields(nextShipping, options)
      : []
  }
  return isGuestCheckout
    ? validateGuestShippingFields(nextShipping, options)
    : validateShippingFields(nextShipping, form.shippingRules)
}

// ─── Build shipping address from form state ──────────────────────────────

export function buildShippingAddress(
  form: CheckoutForm
): ShippingAddressSchema | undefined {
  const { isShippingCheckout, shipping } = form
  if (!isShippingCheckout) return undefined
  return buildShippingAddressFromForm(shipping)
}

export function getShippingZoneEligibilityForItems(
  form: CheckoutForm,
  items: CartItem[]
): OrderShippingZoneEligibility {
  const { shipping } = form
  if (getCartFulfillmentLane(items) !== "shipping") {
    return "not_required"
  }
  const eligibility = getCartShippingDestinationEligibility(
    {
      country: shipping.country,
      subdivision: shipping.state,
      postalCode: shipping.postalCode,
    },
    items
  )
  return eligibility.eligible === true
    ? "eligible"
    : eligibility.eligible === false
      ? "ineligible"
      : "unknown"
}

export function buildContactNote(form: CheckoutForm): string | undefined {
  const { note, shipping } = form
  const lines = [
    note.trim() || undefined,
    shipping.phone.trim() ? `Phone: ${shipping.phone.trim()}` : undefined,
    shipping.email.trim() ? `Email: ${shipping.email.trim()}` : undefined,
  ].filter(Boolean) as string[]
  return lines.length > 0 ? lines.join("\n") : undefined
}

export function buildBuyerNote(form: CheckoutForm): string | undefined {
  const { note } = form
  return note.trim() || undefined
}

export function buildGuestContact(
  form: CheckoutForm
): OrderGuestContact | undefined {
  const { isGuestCheckout, shipping } = form
  if (!isGuestCheckout) return undefined
  const email = shipping.email.trim()
  const phone = shipping.phone.trim()
  if (!email) return undefined
  return { ...(email ? { email } : {}), ...(phone ? { phone } : {}) }
}

/**
 * Address validity gate (CND-127). Digital-only orders never require an
 * address. For physical orders we run the local, offline consistency check;
 * the caller blocks direct payment when the result is blocking.
 */
export function computeAddressValidity(
  form: CheckoutForm,
  addr: ShippingAddressSchema | undefined
): AddressValidityResult {
  const { isShippingCheckout, shipping } = form
  if (!isShippingCheckout || !addr) {
    return {
      status: "not_required",
      level: "not_required",
      issues: [],
      warnings: [],
      normalized: {
        name: "",
        street: "",
        city: "",
        postalCode: "",
        country: "",
      },
      canSubmitOrder: true,
      canDirectPay: true,
      profiledCountry: true,
    }
  }
  return validateAddressConsistency(
    {
      name: addr.name,
      street: addr.street,
      city: addr.city,
      state: addr.state,
      postalCode: addr.postalCode,
      country: addr.country,
      email: shipping.email,
      phone: shipping.phone,
    },
    form.shippingRules
  )
}

export function buildLifecycleItems(
  items: Array<{
    productId: string
    familyProductId?: string
    selectedSpecifications?: Array<{ key: string; value: string }>
    title?: string
    format: "physical" | "digital"
    quantity: number
    priceAtPurchase: number
    currency: string
    shippingCostSats?: number
    shippingPolicyQuote?: CartItem["shippingPolicyQuote"]
    shippingAllocatedCostSats?: number
    shippingOptionId?: string
    shippingOptionDTag?: string
    shippingCountryRules?: Array<{
      code: string
      restrictTo: string[]
      exclude: string[]
    }>
    sourcePrice?: {
      amount: number
      currency: string
      normalizedCurrency: string
    }
    sourceShippingCost?: {
      amount: number
      currency: string
      normalizedCurrency: string
    }
    fulfillment?: CartItem["fulfillment"]
  }>
): OrderLifecycleItem[] {
  return items.map((item) => {
    return {
      productId: item.productId,
      familyProductId: item.familyProductId,
      selectedSpecifications: item.selectedSpecifications?.map(
        (specification) => ({ ...specification })
      ),
      title: item.title,
      format: item.format,
      quantity: item.quantity,
      priceAtPurchase: item.priceAtPurchase,
      currency: item.currency,
      shippingCostSats: item.shippingCostSats,
      shippingPolicyQuote: item.shippingPolicyQuote,
      shippingAllocatedCostSats: item.shippingAllocatedCostSats,
      shippingOptionId: item.shippingOptionId,
      shippingOptionDTag: item.shippingOptionDTag,
      shippingCountryRules: item.shippingCountryRules?.map((rule) => ({
        code: rule.code,
        restrictTo: [...rule.restrictTo],
        exclude: [...rule.exclude],
      })),
      sourcePrice: item.sourcePrice
        ? {
            amount: item.sourcePrice.amount,
            currency: item.sourcePrice.currency,
            normalizedCurrency: item.sourcePrice.normalizedCurrency,
          }
        : undefined,
      sourceShippingCost: item.sourceShippingCost
        ? {
            amount: item.sourceShippingCost.amount,
            currency: item.sourceShippingCost.currency,
            normalizedCurrency: item.sourceShippingCost.normalizedCurrency,
          }
        : undefined,
      fulfillment: item.fulfillment,
    }
  })
}

export function getCheckoutEvidenceCheckingLabel(input: {
  availabilityChecking: boolean
}): string | null {
  if (input.availabilityChecking) return "Checking product availability"
  return null
}
