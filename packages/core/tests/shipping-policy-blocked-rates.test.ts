import { describe, expect, it } from "bun:test"
import {
  buildShippingPolicyFromDraft,
  type ShippingPolicyDraft,
} from "../src/protocol/shipping/shipping-policy-form"

// Devin's review of #98: a seller app's shipping policy must not publish
// rates for countries the store blocks (shipping.blockedCountries), including
// domestic rates when the origin itself is blocked, or rates kept from before
// a country was blocked.
const band = (id: string) => [{ id, maxWeight: "1000", price: "5" }]
const draft = (international: string[]): ShippingPolicyDraft => ({
  title: "Standard shipping",
  originCountry: "US",
  currency: "USD",
  domestic: {
    enabled: true,
    freeShippingThreshold: "",
    rules: [
      {
        id: "d",
        country: "US",
        subdivision: "",
        postalPrefix: "",
        bands: band("db"),
      },
    ],
  },
  international: {
    enabled: international.length > 0,
    freeShippingThreshold: "",
    rules: international.map((country, index) => ({
      id: `i${index}`,
      country,
      subdivision: "",
      postalPrefix: "",
      bands: band(`ib${index}`),
    })),
  },
})

describe("shipping policy rates and the store's blocked destinations", () => {
  it("publishes when no rate goes to a blocked country", () => {
    expect(
      buildShippingPolicyFromDraft(draft(["CA"]), {
        blockedCountries: ["MX"],
      }).international?.rules.map((rule) => rule.country)
    ).toEqual(["CA"])
  })

  it("refuses an international rate to a blocked country", () => {
    expect(() =>
      buildShippingPolicyFromDraft(draft(["CA", "MX"]), {
        blockedCountries: ["MX"],
      })
    ).toThrow("Remove the rates for countries this store doesn't ship to: MX.")
  })

  it("refuses domestic rates when the origin itself is blocked", () => {
    expect(() =>
      buildShippingPolicyFromDraft(draft(["CA"]), { blockedCountries: ["US"] })
    ).toThrow("Remove the rates for countries this store doesn't ship to: US.")
  })

  it("without a blocked list, behaves as before", () => {
    expect(() => buildShippingPolicyFromDraft(draft(["MX"]))).not.toThrow()
  })
})
