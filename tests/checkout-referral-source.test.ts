/**
 * Known issues batch 28: a checkout's referral source (`resolveCheckoutAttribution`
 * in protocol/checkout/checkout-attribution.ts) had to be the registrable
 * domain itself, so a subdomain cleared the binding; and since `tldts` 7.6
 * made `softr.app` a public suffix, a referral the older build saved as
 * "softr.app" (for `store.softr.app`) was cleared when the shopper came back.
 * A subdomain now reads as its registrable domain, and the old saved value
 * stays readable. A new link still cannot claim a public suffix.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { resolveCheckoutAttribution } from "../packages/core/src/protocol/checkout/checkout-attribution"
import { normalizeCheckoutSourceDomain } from "../packages/core/src/protocol/checkout/checkout-source-domain"
import { getCheckoutReferralClaim } from "../packages/core/src/engine/shop/checkout-referral"
import type { CartItem } from "../packages/core/src/protocol/cart/cart-model"

const referrer = (domain: string) =>
  resolveCheckoutAttribution({ source: { domain, method: "referrer" } })

describe("the referral source is reduced to its registrable domain", () => {
  it("a shop on a suffix domain keeps its own name", () => {
    expect(referrer("store.softr.app")?.sourceDomain).toBe("store.softr.app")
  })

  it("a subdomain reads as its registrable domain (was: cleared)", () => {
    expect(referrer("www.store.softr.app")?.sourceDomain).toBe(
      "store.softr.app"
    )
    expect(referrer("shop.example.com")?.sourceDomain).toBe("example.com")
    expect(
      resolveCheckoutAttribution({
        source: { domain: "Shop.Example.com.", method: "claimed" },
      })
    ).toEqual({ sourceDomain: "example.com", sourceMethod: "claimed" })
  })

  it("what is not a domain is still refused", () => {
    for (const domain of ["localhost", "127.0.0.1", "co.uk", "app", ""])
      expect(referrer(domain)).toBeUndefined()
  })

  it("a new link cannot claim a public suffix", () => {
    expect(normalizeCheckoutSourceDomain("softr.app")).toBeNull()
    expect(normalizeCheckoutSourceDomain("github.io")).toBeNull()
  })
})

describe("a referral the older build saved", () => {
  const values = new Map<string, string>()
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window")
  beforeAll(() => {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      writable: true,
      value: {
        sessionStorage: {
          getItem: (key: string) => values.get(key) ?? null,
          setItem: (key: string, value: string) => values.set(key, value),
          removeItem: (key: string) => values.delete(key),
        },
      },
    })
  })
  afterAll(() => {
    if (originalWindow)
      Object.defineProperty(globalThis, "window", originalWindow)
    else Reflect.deleteProperty(globalThis, "window")
  })

  const merchant = "a".repeat(64)
  const coordinate = `30402:${merchant}:ebook`
  const items = [{ productId: coordinate, quantity: 1 }] as CartItem[]
  function saveOldReferral(sourceDomain: string) {
    values.set(
      "conduit:checkout-referral:v1",
      JSON.stringify({
        sourceDomain,
        sourceMethod: "referrer",
        linkMode: "buy",
        merchantPubkey: merchant,
        purchaseId: "purchase-1",
        lines: [{ coordinate, quantity: 1 }],
        sessionScope: "scope-1",
        createdAt: Date.now() - 60_000,
      })
    )
  }

  it('"softr.app", saved for store.softr.app, is still read (was: cleared)', () => {
    saveOldReferral("softr.app")
    expect(
      getCheckoutReferralClaim(merchant, "purchase-1", items, "scope-1")
    ).toEqual({
      sourceDomain: "softr.app",
      sourceMethod: "referrer",
      linkMode: "buy",
    })
  })

  it("a saved subdomain reads as its registrable domain", () => {
    saveOldReferral("shop.example.com")
    expect(
      getCheckoutReferralClaim(merchant, "purchase-1", items, "scope-1")
        ?.sourceDomain
    ).toBe("example.com")
  })
})
