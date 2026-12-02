import { describe, expect, it } from "bun:test"
import { isBuyerQuoteConsentWarning } from "../src/react/useMerchantInvoiceForm"

// Devin's review of #92: confirming payment with the unpriced-shipping
// warning must not count as accepting the buyer's item prices, so the
// acceptance still checks the items against the fresh listing.
describe("which Confirm payment warnings accept the buyer's item prices", () => {
  it("the unpriced-shipping warning does not", () => {
    expect(isBuyerQuoteConsentWarning("shipping_unpriced")).toBe(false)
  })

  it("an item-price or unloaded-price warning does", () => {
    expect(isBuyerQuoteConsentWarning("below_listing")).toBe(true)
    expect(isBuyerQuoteConsentWarning("unverified")).toBe(true)
  })

  it("no warning, or a bound price, does not", () => {
    expect(isBuyerQuoteConsentWarning("bound")).toBe(false)
    expect(isBuyerQuoteConsentWarning(undefined)).toBe(false)
  })
})
