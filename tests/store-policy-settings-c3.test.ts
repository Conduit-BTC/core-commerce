/**
 * Config C3: the store-owner policy settings core and the templates now read.
 *
 * - `tips.minSats`, `tips.presetsSats`: the smallest tip and the buttons.
 * - `checkout.limits`: lines and units per line of a checkout link.
 * - `listing.*` (seller app): currencies, the starting currency, tag and
 *   variation limits of the product editor.
 * - `shipping.blockedCountries` (locked countries plus the store's) and
 *   `shipping.strictAddressCountries`.
 * - `search.minRemoteQueryLength`, `messages.maxAttachmentBytes`.
 * - The new product id is cryptographically random (was `Math.random()`),
 *   in the same shape; the order note limit is one named constant.
 *
 * Each case configures core as an app's settings would and restores it.
 */
import { afterEach, describe, expect, it } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  config,
  configure,
  defineConduitConfig,
  type ConduitSettingsInput,
} from "../packages/core/src/config"
import { encodeProductNaddr } from "../packages/core/src/engine/catalog/product-reference"
import { createProductDTag } from "../packages/core/src/engine/merchant/product-editor"
import { createShippingPolicyDraft } from "../packages/core/src/engine/merchant/shipping-policy-draft"
import { sendPrivateAttachment } from "../packages/core/src/engine/messaging/private-file-upload"
import { searchNetworkProfiles } from "../packages/core/src/engine/account/profile-search"
import { prepareGuestProjectTip } from "../packages/core/src/engine/shop/guest-project-tip"
import { parseCheckoutIntentFragment } from "../packages/core/src/engine/shop/checkout-intent"
import {
  addProductTags,
  validateProductPublishForm,
  type ProductPublishFormValues,
} from "../packages/core/src/protocol/catalog/product-form"
import {
  addProductVariationAxis,
  createEmptyProductVariationForm,
  getProductVariationFormError,
  updateProductVariationAxis,
} from "../packages/core/src/protocol/catalog/product-variation-form"
import { isRemoteMarketSearchEligible } from "../packages/core/src/protocol/catalog/search-policy"
import { validateCheckoutDetails } from "../packages/core/src/protocol/checkout/checkout-form"
import {
  validateShippingFields,
  type ShippingFormState,
} from "../packages/core/src/protocol/checkout/checkout-validation"
import { validateProjectTipAmount } from "../packages/core/src/protocol/checkout/project-tip-authorization"
import { ORDER_NOTE_MAX_LENGTH } from "../packages/core/src/protocol/orders/order-schema"
import { validateAddressConsistency } from "../packages/core/src/protocol/shipping/address-validation"
import {
  SHIPPING_COUNTRIES,
  shippingCountriesExcept,
} from "../packages/core/src/protocol/shipping/countries"
import { getProductTagEditFeedback } from "../templates/sell/src/lib/productForm"

const network = { defaultRelay: "wss://relay.shop.example" }
const original = { ...config }
afterEach(() => configure(original))
const useSettings = (settings: ConduitSettingsInput) =>
  configure(defineConduitConfig({ network, ...settings }))
const locked = [
  "AF",
  "BY",
  "CU",
  "ER",
  "HT",
  "IR",
  "KP",
  "RU",
  "SD",
  "SS",
  "SY",
  "TM",
  "UA",
  "YE",
]
const repo = join(import.meta.dir, "..")

describe("tips.minSats", () => {
  it("the minimum is the store's, and the message names it", async () => {
    expect(validateProjectTipAmount(100)).toBe(100_000)
    expect(validateProjectTipAmount(250, 250)).toBe(250_000)
    expect(() => validateProjectTipAmount(150, 250)).toThrow(
      "Enter a whole number of at least 250 sats."
    )
    useSettings({
      tips: {
        enabled: true,
        lightningAddress: "tips@shop.example",
        recipientPubkey: "a".repeat(64),
        minSats: 1_000,
      },
    })
    // Refused before any network read.
    await expect(prepareGuestProjectTip(999)).rejects.toThrow(
      "Enter a whole number of at least 1,000 sats."
    )
  })
})

describe("checkout.limits", () => {
  const product = (n: number) =>
    encodeProductNaddr(`30402:${"b".repeat(64)}:product-${n}`)
  const cartLink = (lines: number, quantity = 1) =>
    `#cart=${encodeURIComponent(
      JSON.stringify({
        v: 1,
        items: Array.from({ length: lines }, (_, index) => ({
          product: product(index),
          quantity,
        })),
      })
    )}`

  it("a link over the store's lines or units per line is refused", () => {
    expect(parseCheckoutIntentFragment(cartLink(3)).status).toBe("valid")
    expect(parseCheckoutIntentFragment(cartLink(1, 10)).status).toBe("valid")
    useSettings({
      checkout: { limits: { maxLines: 2, maxQuantityPerLine: 5 } },
    })
    expect(parseCheckoutIntentFragment(cartLink(2)).status).toBe("valid")
    expect(parseCheckoutIntentFragment(cartLink(3))).toEqual({
      status: "invalid",
      error: "invalid_intent",
    })
    expect(parseCheckoutIntentFragment(cartLink(1, 6)).status).toBe("invalid")
    expect(parseCheckoutIntentFragment(`#buy=${product(1)}&qty=6`).status).toBe(
      "invalid"
    )
    expect(parseCheckoutIntentFragment(`#buy=${product(1)}&qty=5`).status).toBe(
      "valid"
    )
  })
})

describe("listing rules", () => {
  const form: ProductPublishFormValues = {
    title: "Mug",
    price: "12",
    stock: "",
    currency: "USD",
    format: "digital",
    shippingPricingMode: "fixed",
    shippingCost: "",
    usePresetShippingZone: false,
    customShippingConfig: { countries: [] },
    images: [{ url: "https://img.example/mug.jpg" }],
    tags: "a, b",
  }
  const rules = {
    currencies: ["EUR", "SATS"],
    tags: { min: 2, max: 3, maxLength: 5 },
    variations: { maxAxes: 1, maxCombinations: 2, maxValueLength: 4 },
  }
  const validate = (values: Partial<ProductPublishFormValues>) =>
    validateProductPublishForm(
      { ...form, ...values },
      { hasPresetShippingZone: false, rules }
    ).errors

  it("tags follow the store's count and length", () => {
    // Without rules, the ceilings: two tags are too few.
    expect(
      validateProductPublishForm(
        { ...form, currency: "EUR" },
        { hasPresetShippingZone: false }
      ).errors.tags
    ).toBe("Add at least 3 distinct tags.")
    expect(validate({ currency: "EUR" }).tags).toBeUndefined()
    expect(validate({ currency: "EUR", tags: "a" }).tags).toBe(
      "Add at least 2 distinct tags."
    )
    expect(validate({ currency: "EUR", tags: "a, b, c, d" }).tags).toBe(
      "Use 3 tags or fewer."
    )
    expect(validate({ currency: "EUR", tags: "a, toolong" }).tags).toBe(
      "Keep each tag to 5 characters or fewer."
    )
    expect(
      addProductTags("a, b, c", "d, toolong", rules.tags).rejected
    ).toEqual({ duplicates: [], tooLong: ["toolong"], tooMany: ["d"] })
  })

  it("a currency the store does not offer can not be published", () => {
    expect(validate({ currency: "USD" }).price).toBe(
      "USD is not offered here. Choose another currency."
    )
    expect(validate({ currency: "EUR" }).price).toBeUndefined()
  })

  it("the editor's tag feedback names the seller app's limits", () => {
    useSettings({ listing: { tags: { max: 4, maxLength: 10 } } })
    expect(
      getProductTagEditFeedback({
        tags: [],
        rejected: { duplicates: [], tooLong: ["x"], tooMany: [] },
      })
    ).toBe("Keep each tag to 10 characters or fewer.")
    expect(
      getProductTagEditFeedback({
        tags: [],
        rejected: { duplicates: [], tooLong: [], tooMany: ["x"] },
      })
    ).toBe("Use 4 tags or fewer.")
  })

  it("variations follow the store's limits; families up to the ceiling still edit", () => {
    let state = { ...createEmptyProductVariationForm(), enabled: true }
    const axis = state.axes[0]!.id
    state = updateProductVariationAxis(state, axis, "key", "Size")
    state = updateProductVariationAxis(state, axis, "values", "S, M, Large")
    const limits = rules.variations
    expect(addProductVariationAxis(state, "", limits)).toBe(state)
    expect(addProductVariationAxis(state).axes).toHaveLength(2)
    expect(getProductVariationFormError(state, "EUR", { limits })).toBe(
      "Keep each Size value to 4 characters or fewer."
    )
    state = updateProductVariationAxis(state, axis, "values", "S, M, L")
    expect(getProductVariationFormError(state, "EUR", { limits })).toBe(
      "Use 2 values or fewer for Size."
    )
    // The ceilings accept the same options.
    expect(getProductVariationFormError(state, "EUR")).not.toBe(
      "Use 2 values or fewer for Size."
    )
  })

  it("a new shipping policy starts in the store's default currency", () => {
    expect(createShippingPolicyDraft().currency).toBe("USD")
    useSettings({ listing: { currencies: ["EUR", "GBP"] } })
    expect(createShippingPolicyDraft().currency).toBe("EUR")
    useSettings({ listing: { defaultCurrency: "SATS" } })
    expect(createShippingPolicyDraft().currency).toBe("SATS")
  })
})

describe("shipping countries", () => {
  const shipping: ShippingFormState = {
    name: "",
    firstName: "Ada",
    lastName: "Lovelace",
    street: "10 Downing Street",
    line2: "",
    city: "London",
    state: "",
    postalCode: "SW1A 2AA",
    country: "FR",
    email: "",
    phone: "",
  } as ShippingFormState

  it("the store's blocked countries are not offered and checkout refuses them", () => {
    expect(SHIPPING_COUNTRIES.some(({ code }) => locked.includes(code))).toBe(
      false
    )
    expect(SHIPPING_COUNTRIES.some(({ code }) => code === "FR")).toBe(true)
    const offered = shippingCountriesExcept([...locked, "FR"])
    expect(offered.some(({ code }) => code === "FR")).toBe(false)
    expect(offered).toHaveLength(SHIPPING_COUNTRIES.length - 1)

    const countryError = (rules?: { blockedCountries: string[] }) =>
      validateShippingFields(
        { ...shipping, postalCode: "75001", city: "Paris" },
        rules
      ).find((error) => error.field === "country")
    expect(countryError()).toBeUndefined()
    expect(countryError({ blockedCountries: [...locked, "FR"] })).toEqual({
      field: "country",
      message: "Select a supported country",
    })
    // Checkout passes the app's config.shipping through the form.
    useSettings({ shipping: { blockedCountries: [...locked, "FR"] } })
    const form = {
      shipping: { ...shipping, postalCode: "75001", city: "Paris" },
      note: "",
      isGuestCheckout: false,
      isShippingCheckout: true,
      isAllDigital: false,
      guestContactRequirements: { requirePhone: false },
      shippingRules: config.shipping,
    }
    expect(
      validateCheckoutDetails(form, form.shipping).some(
        (error) => error.field === "country"
      )
    ).toBe(true)
  })

  it("a country left out of strictAddressCountries is not held to its postal format", () => {
    const address = {
      name: "Ada Lovelace",
      street: "10 Downing Street",
      city: "London",
      postalCode: "12345",
      country: "GB",
    }
    expect(validateAddressConsistency(address).issues).toEqual([
      expect.objectContaining({ field: "postalCode", code: "postal_format" }),
    ])
    const relaxed = validateAddressConsistency(address, {
      strictAddressCountries: ["US"],
    })
    expect(relaxed.issues).toEqual([])
    expect(relaxed.profiledCountry).toBe(false)
    expect(relaxed.warnings.map((warning) => warning.code)).toContain(
      "unknown_country"
    )
  })

  it("an empty strictAddressCountries turns the strict checks off (Devin, #95)", () => {
    const resolved = defineConduitConfig({
      network: { defaultRelay: "wss://relay.example.com" },
      shipping: { strictAddressCountries: [] },
    })
    expect(resolved.shipping.strictAddressCountries).toEqual([])
    expect(
      validateAddressConsistency(
        {
          name: "Ada Lovelace",
          street: "10 Downing Street",
          city: "London",
          postalCode: "12345",
          country: "GB",
        },
        resolved.shipping
      ).issues
    ).toEqual([])
  })
})

describe("shipping origins and the store's blocked destinations (Devin, #95)", () => {
  it("a country the store blocks as a destination can still be the origin", async () => {
    const { shippingCountryOptions, shippingOriginCountryOptions } =
      await import("../templates/sell/src/components/ShippingPolicyPreview")
    useSettings({
      shipping: {
        // The locked codes stay; the store adds its own country.
        blockedCountries: [
          ..."AF BY CU ER HT IR KP RU SD SS SY TM UA YE".split(" "),
          "US",
        ],
      },
    })
    const codes = (options: { value: string }[]) =>
      options.map((option) => option.value)
    expect(codes(shippingCountryOptions())).not.toContain("US")
    expect(codes(shippingOriginCountryOptions())).toContain("US")
    // The locked list is never an origin either.
    expect(codes(shippingOriginCountryOptions())).not.toContain("KP")
  })
})

describe("search.minRemoteQueryLength", () => {
  it("a query shorter than the store's minimum stays on this device", async () => {
    expect(isRemoteMarketSearchEligible("ab")).toBe(true)
    expect(isRemoteMarketSearchEligible("abc", 4)).toBe(false)
    let planned = 0
    const deps = {
      planSearchRelayTargets: () => {
        planned += 1
        return []
      },
      scanCachedProfiles: async () => {},
      loadCachedProfileRows: async () => new Map(),
      loadSellerPubkeys: async () => new Set<string>(),
    }
    await searchNetworkProfiles({ query: "abc" }, deps)
    expect(planned).toBe(1)
    useSettings({ search: { minRemoteQueryLength: 4 } })
    const result = await searchNetworkProfiles({ query: "abc" }, deps)
    expect(planned).toBe(1)
    expect(result.matches).toEqual([])
  })
})

describe("messages.maxAttachmentBytes", () => {
  it("a file over the store's limit is refused before anything is sent", async () => {
    const file = new File([new Uint8Array(2_048)], "photo.jpg")
    const send = () =>
      sendPrivateAttachment("a".repeat(64), ["b".repeat(64)], file)
    // Default 8 MiB: the size passes and the missing signer stops it.
    await expect(send()).rejects.toThrow("Reconnect your signer")
    useSettings({ messages: { maxAttachmentBytes: 1_024 } })
    await expect(send()).rejects.toThrow(
      "Private file is outside the supported size range"
    )
  })
})

describe("new product ids", () => {
  it("are a slug and six cryptographically random characters", () => {
    for (let index = 0; index < 200; index += 1) {
      expect(createProductDTag(" Blue  Mug! ")).toMatch(
        /^blue-mug-[0-9a-z]{6}$/
      )
    }
    expect(createProductDTag("***")).toMatch(/^product-[0-9a-z]{6}$/)
    // Bytes 252-255 are skipped so each character is equally likely.
    const bytes = [255, 0, 35, 36, 251, 252, 1, 2, 3, 4]
    let offset = 0
    const fixed = (length: number) =>
      Uint8Array.from(bytes.slice(offset, (offset += length)))
    expect(createProductDTag("Mug", fixed)).toBe("mug-0z0z12")
  })

  it("the seller template uses it instead of Math.random", () => {
    const products = readFileSync(
      join(repo, "templates/sell/src/routes/products.tsx"),
      "utf8"
    )
    expect(products).not.toContain("Math.random")
    expect(products).toContain("createProductDTag(form.title)")
  })
})

describe("order note limit", () => {
  it("is one named constant for the schema and the seller's note field", () => {
    expect(ORDER_NOTE_MAX_LENGTH).toBe(2_000)
    const schema = readFileSync(
      join(repo, "packages/core/src/protocol/orders/order-schema.ts"),
      "utf8"
    )
    expect(schema).not.toContain(".max(2000)")
    const orders = readFileSync(
      join(repo, "templates/sell/src/routes/orders.tsx"),
      "utf8"
    )
    expect(orders).not.toContain("maxLength={2000}")
    expect(orders).toContain("maxLength={ORDER_NOTE_MAX_LENGTH}")
  })
})
