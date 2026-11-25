import { afterEach, describe, expect, test } from "bun:test"
import { config, configure, type ConduitConfig } from "../src/config"
import { prepareGuestProjectTip } from "../src/engine/shop/guest-project-tip"
import {
  getDefaultCatalogSource,
  getProductCatalogQueryKey,
} from "../src/engine/shop/product-catalog-read"
import { prepareProjectTip } from "../src/engine/shop/project-tip"
import type { NostrEventSigner } from "../src/engine/ports/nostr-event-signer"
import {
  validateGuestContactFields,
  validateGuestShippingFields,
  type ShippingFormState,
} from "../src/protocol/checkout/checkout-validation"
import { stubFetch } from "../../../tests/support/fetch-stub"

// What core does with the store settings an app passes in. The settings
// themselves (defaults, validation) are covered in config-define.test.ts.

const original = { ...config }
const originalFetch = globalThis.fetch
afterEach(() => {
  configure(original)
  globalThis.fetch = originalFetch
})

function withSettings(
  settings: Partial<Pick<ConduitConfig, "catalog" | "checkout" | "tips">>
): void {
  configure({ ...original, ...settings })
}

const shipping: ShippingFormState = {
  name: "",
  firstName: "Jane",
  lastName: "Doe",
  street: "123 Main St",
  line2: "",
  city: "Austin",
  state: "TX",
  postalCode: "78701",
  country: "US",
  phone: "",
  email: "jane@example.com",
}
const phoneRequired = {
  field: "phone",
  message: "Phone is required for guest checkout",
} as const
const emailRequired = {
  field: "email",
  message: "Email is required for guest checkout",
} as const

describe("checkout.guest.requirePhone", () => {
  test("a guest needs only an email unless the option is set", () => {
    for (const validate of [
      validateGuestContactFields,
      validateGuestShippingFields,
    ]) {
      expect(validate(shipping)).toEqual([])
      expect(validate(shipping, {})).toEqual([])
      expect(validate(shipping, { requirePhone: false })).toEqual([])
      expect(validate({ ...shipping, email: " " })).toEqual([emailRequired])
    }
  })

  test("with the option a missing phone is an error on the phone field", () => {
    for (const validate of [
      validateGuestContactFields,
      validateGuestShippingFields,
    ]) {
      expect(validate(shipping, { requirePhone: true })).toEqual([
        phoneRequired,
      ])
      expect(
        validate({ ...shipping, phone: "  " }, { requirePhone: true })
      ).toEqual([phoneRequired])
      expect(
        validate({ ...shipping, email: "" }, { requirePhone: true })
      ).toEqual([phoneRequired, emailRequired])
      expect(
        validate(
          { ...shipping, phone: "+1 512 555 0100" },
          { requirePhone: true }
        )
      ).toEqual([])
    }
  })

  test("a phone that is given is checked the same way with or without it", () => {
    const malformed = { ...shipping, phone: "12" }
    const withoutOption = validateGuestContactFields(malformed)
    expect(withoutOption.map((error) => error.field)).toEqual(["phone"])
    expect(withoutOption).not.toContainEqual(phoneRequired)
    expect(
      validateGuestContactFields(malformed, { requirePhone: true })
    ).toEqual(withoutOption)
  })
})

describe("catalog.defaultSource", () => {
  test("is read when called, so it follows the app's setting", () => {
    expect(getDefaultCatalogSource()).toBe("combined")
    const input = { scope: "marketplace" } as const
    const combinedKey = getProductCatalogQueryKey(input, "cache")
    expect(combinedKey).toEqual(
      getProductCatalogQueryKey(
        { ...input, catalogSource: "combined" },
        "cache"
      )
    )

    withSettings({
      catalog: { ...original.catalog, defaultSource: "following" },
    })
    expect(getDefaultCatalogSource()).toBe("following")
    expect(getProductCatalogQueryKey(input, "cache")).toEqual(
      getProductCatalogQueryKey(
        { ...input, catalogSource: "following" },
        "cache"
      )
    )
    expect(getProductCatalogQueryKey(input, "cache")).not.toEqual(combinedKey)
  })
})

describe("tips.enabled", () => {
  test("off, no tip is prepared and nothing is requested or signed", async () => {
    const requests: string[] = []
    globalThis.fetch = stubFetch(async (input) => {
      requests.push(String(input))
      throw new Error("no request expected")
    })
    const signerCalls: string[] = []
    const signer = {
      getPublicKey: async () => {
        signerCalls.push("getPublicKey")
        throw new Error("no signer request expected")
      },
      signEvent: async () => {
        signerCalls.push("signEvent")
        throw new Error("no signer request expected")
      },
    } as unknown as NostrEventSigner

    withSettings({ tips: { ...original.tips, enabled: false } })
    await expect(prepareGuestProjectTip(100)).rejects.toThrow(
      "Tips are turned off."
    )
    await expect(
      prepareProjectTip({ amountSats: 100, signer })
    ).rejects.toThrow("Tips are turned off.")
    expect(requests).toEqual([])
    expect(signerCalls).toEqual([])
  })
})
