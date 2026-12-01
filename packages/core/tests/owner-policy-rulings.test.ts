/**
 * Values the owner ruled on 2026-11-22 ("Policy decisions from the owner" in
 * docs/architecture/plan.md) that the two apps used to decide differently.
 * Each case names what the losing side did before the merge.
 */
import { describe, expect, it } from "bun:test"
import {
  createShippingPolicyDraft,
  getMerchantNwcAddressStatus,
  getProductPaymentSetupState,
  getProductShippingMeasurements,
  profileFormSchema,
  validateProductPublishForm,
  type ProductPublishFormValues,
} from "../src/internal"
import { isAllowedRelayUrl } from "../src/protocol/checkout/anon-zap"
import { uniqueRelayUrls } from "../src/protocol/network/relay-url"
import {
  getTagValue,
  normalizeVariationParentProductId,
} from "../src/protocol/catalog/product-event"
import { parseProductAddressCoordinate } from "../src/protocol/catalog/product-deletion"
import { hasProfileContent } from "../src/protocol/identity/profile-frontier"
import { isValidNostrPublicKey } from "../src/protocol/kernel/signed-event"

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

describe("rulings of 2026-11-23 on the remaining payment-adjacent copies", () => {
  const settled = {
    isLoading: false,
    isFetching: false,
    lookupSettled: true,
    evidenceIncomplete: false,
    positiveAddressEvidence: false,
  }

  it("product payment setup uses the checkout's profile rule: refreshing is checking (it said ready or missing)", () => {
    expect(
      getProductPaymentSetupState({
        ...settled,
        isFetching: true,
        lud16: "shop@example.com",
      })
    ).toBe("checking")
    expect(
      getProductPaymentSetupState({ ...settled, isFetching: true, lud16: "" })
    ).toBe("checking")
  })

  it("product payment setup: a fresh address counts even when other profile evidence is incomplete (it said unavailable)", () => {
    expect(
      getProductPaymentSetupState({
        ...settled,
        evidenceIncomplete: true,
        positiveAddressEvidence: true,
        lud16: "shop@example.com",
      })
    ).toBe("ready")
    expect(
      getProductPaymentSetupState({
        ...settled,
        evidenceIncomplete: true,
        lud16: "",
      })
    ).toBe("unavailable")
    expect(getProductPaymentSetupState({ ...settled, lud16: "" })).toBe(
      "missing"
    )
  })

  it("the wallet address check validates the address as invoicing does (an invalid profile address said match)", () => {
    expect(
      getMerchantNwcAddressStatus({
        profileLud16: "not-an-address",
        connectionLud16: "not-an-address",
        walletLud16: null,
      })
    ).toBe("missing_profile")
    expect(
      getMerchantNwcAddressStatus({
        profileLud16: " Shop@Example.com ",
        connectionLud16: "shop@example.com",
        walletLud16: null,
      })
    ).toBe("match")
  })

  it("zap relay URLs with credentials, a query string or a fragment are refused (the request builder accepted them)", () => {
    expect(isAllowedRelayUrl("wss://relay.example.com")).toBe(true)
    expect(isAllowedRelayUrl("ws://127.0.0.1:7777")).toBe(true)
    expect(isAllowedRelayUrl("wss://user:pw@relay.example.com")).toBe(false)
    expect(isAllowedRelayUrl("wss://relay.example.com/?x=1")).toBe(false)
    expect(isAllowedRelayUrl("wss://relay.example.com/#a")).toBe(false)
    expect(isAllowedRelayUrl("ws://relay.example.com")).toBe(false)
  })

  it("listing and deletion relay lists are normalised (they only removed exact duplicates)", () => {
    expect(
      uniqueRelayUrls([
        "wss://relay.example.com/",
        "wss://relay.example.com",
        "ftp://nope",
      ])
    ).toEqual(["wss://relay.example.com"])
  })
})

describe("rulings of 2026-11-24 on the copies left apart", () => {
  const pubkey =
    "79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"

  it("a tag with no value is skipped for the next one of that name (the anonymous zap checkout returned nothing)", () => {
    expect(getTagValue([["d"], ["d", "mug"]], "d")).toBe("mug")
  })

  it("a profile whose only content is an unusable picture address is empty (profile reads counted it)", () => {
    expect(
      hasProfileContent({ pubkey, picture: "http://localhost/a.png" })
    ).toBe(false)
    expect(
      hasProfileContent({ pubkey, picture: "https://image.nostr.build/a.png" })
    ).toBe(true)
  })

  it("a product address whose d-tag holds a line break is accepted (product events refused it)", () => {
    expect(normalizeVariationParentProductId(`30402:${pubkey}:a\nb`)).toBe(
      `30402:${pubkey}:a\nb`
    )
  })

  it("hex keys must be lowercase (signed events accepted uppercase); product deletion still lowercases first", () => {
    expect(isValidNostrPublicKey(pubkey)).toBe(true)
    expect(isValidNostrPublicKey(pubkey.toUpperCase())).toBe(false)
    expect(
      parseProductAddressCoordinate(`30402:${pubkey.toUpperCase()}:mug`)
        ?.authorPubkey
    ).toBe(pubkey)
  })
})
