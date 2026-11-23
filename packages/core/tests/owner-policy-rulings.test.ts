/**
 * Values the owner ruled on 2026-11-22 ("Policy decisions from the owner" in
 * docs/architecture/plan.md) that the two apps used to decide differently.
 * Each case names what the losing side did before the merge.
 */
import { describe, expect, it } from "bun:test"
import {
  createShippingPolicyDraft,
  getProductShippingMeasurements,
  profileFormSchema,
  validateProductPublishForm,
  type ProductPublishFormValues,
} from "../src/internal"

function productForm(
  overrides: Partial<ProductPublishFormValues> = {}
): ProductPublishFormValues {
  return {
    title: "Widget",
    price: "10",
    stock: "",
    currency: "USD",
    format: "digital",
    shippingPricingMode: "fixed",
    shippingCost: "",
    usePresetShippingZone: false,
    customShippingConfig: { countries: [] },
    images: [{ url: "https://example.com/widget.png" }],
    tags: "one, two, three",
    ...overrides,
  }
}

describe("fallback currency is USD in the product and shipping editors", () => {
  it("a handling charge with no currency is read as USD (it was read as SATS)", () => {
    expect(
      getProductShippingMeasurements({ shippingHandling: "150" })
        .shippingHandling
    ).toEqual({ amount: 150, currency: "USD", normalizedCurrency: "USD" })
    expect(
      getProductShippingMeasurements({ shippingHandling: "1.25" })
        .shippingHandling
    ).toEqual({ amount: 1.25, currency: "USD", normalizedCurrency: "USD" })
  })

  it("the new shipping policy draft and a blank product currency both use USD", () => {
    expect(createShippingPolicyDraft().currency).toBe("USD")
    // A blank currency validates the price as USD: cents are accepted.
    expect(
      validateProductPublishForm(productForm({ currency: "", price: "1.25" }), {
        hasPresetShippingZone: false,
      }).errors.price
    ).toBeUndefined()
  })
})

describe("product title length is 200 on the main product form", () => {
  const titleError = (title: string) =>
    validateProductPublishForm(productForm({ title }), {
      hasPresetShippingZone: false,
    }).errors.title

  it("a title over 200 characters is refused (the form had no limit)", () => {
    expect(titleError("x".repeat(201))).toBe(
      "Keep the title to 200 characters or fewer."
    )
    // Measured after trimming, like the required-title check.
    expect(titleError(` ${"x".repeat(200)} `)).toBeUndefined()
    expect(titleError("x".repeat(200))).toBeUndefined()
  })
})

describe("profile field lengths come from core", () => {
  it("the profile form schema refuses one character over each limit", () => {
    const limits = { name: 50, displayName: 100, about: 500, nip05: 100 }
    for (const [field, max] of Object.entries(limits)) {
      expect(
        profileFormSchema.safeParse({ [field]: "x".repeat(max) }).success
      ).toBe(true)
      expect(
        profileFormSchema.safeParse({ [field]: "x".repeat(max + 1) }).success
      ).toBe(false)
    }
  })
})
