/**
 * Triage 8: a listing without one valid price tag is not purchasable and has
 * no price anywhere (no "$10.00" from its content, no invented "$0.00", no
 * sort position from either), and a listing whose visibility tag is unknown or
 * contradicts itself is not public. Listings are signed with a disposable key
 * and admitted the way a relay read admits them. Offline.
 */
import { describe, expect, it } from "bun:test"
import { finalizeEvent } from "nostr-tools/pure"
import {
  admitPublicEvent,
  compareCommercePrices,
  evaluateListingAvailability,
  getComparablePriceValue,
  getProductPriceDisplay,
  getShopperPriceDisplay,
  parseProductEvent,
  type BtcUsdRateQuote,
} from "../packages/core/src/internal"

const secret = new Uint8Array(32).fill(41)
const IMAGE = "https://nostr.build/listing.png"
const rate = (): BtcUsdRateQuote => ({
  rate: 80_000,
  fetchedAt: Date.now(),
  source: "mempool",
})

async function listing(tags: string[][], content = "A listing") {
  const admitted = await admitPublicEvent(
    finalizeEvent(
      {
        kind: 30402,
        created_at: 1_800_000_000,
        tags: [
          ["d", "listing"],
          ["title", "Listing"],
          ["image", IMAGE],
          ...tags,
        ],
        content,
      },
      secret
    )
  )
  if (admitted.status !== "verified") throw new Error(admitted.status)
  return parseProductEvent(admitted.event)
}

describe("a listing with no price tag", () => {
  const variants = {
    "a price only in its JSON content (10 USD)": () =>
      listing(
        [],
        JSON.stringify({
          title: "Listing",
          price: 10,
          currency: "USD",
          images: [{ url: IMAGE }],
        })
      ),
    "a price only in its JSON content (1 sat)": () =>
      listing(
        [],
        JSON.stringify({
          title: "Listing",
          price: 1,
          currency: "SATS",
          images: [{ url: IMAGE }],
        })
      ),
    "no price at all": () => listing([]),
  }

  for (const [name, make] of Object.entries(variants)) {
    it(`${name}: is not purchasable, shows no price and sorts after priced listings`, async () => {
      const unpriced = await make()
      const priced = await listing([["price", "5000", "SATS"]])

      const availability = evaluateListingAvailability(unpriced)
      expect(availability.purchasable).toBe(false)
      expect(availability.marketVisible).toBe(false)
      expect(availability.reasons.map((reason) => reason.code)).toEqual([
        "invalid_price",
      ])

      for (const quote of [null, rate()]) {
        expect(getProductPriceDisplay(unpriced, quote)).toEqual({
          primary: "Price unavailable",
          secondary: null,
        })
        for (const currency of ["BITCOIN", "USD"] as const) {
          const display = getShopperPriceDisplay(
            unpriced,
            { currency, bitcoinUnit: "sats" },
            quote
          )
          expect([display.primary, display.secondary, display.sats]).toEqual([
            "Price unavailable",
            null,
            null,
          ])
        }
        expect(getComparablePriceValue(unpriced, quote)).toBeNull()
        expect(compareCommercePrices(priced, unpriced, quote, "asc")).toBe(-1)
        expect(compareCommercePrices(priced, unpriced, quote, "desc")).toBe(-1)
      }
    })
  }

  it("a variable parent is not hidden for it; its variations carry the prices", async () => {
    const parent = await listing([["type", "variable", "physical"]])
    expect(
      evaluateListingAvailability(parent, { variationGroupRole: "parent" })
        .state
    ).toBe("active")
  })
})

describe("a listing's visibility tag", () => {
  const cases: Array<[string, string[][], "public" | "private"]> = [
    ["absent", [], "public"],
    ["public", [["visibility", "public"]], "public"],
    ["on-sale", [["visibility", "on-sale"]], "public"],
    ["hidden", [["visibility", "hidden"]], "private"],
    ["unknown", [["visibility", "draft"]], "private"],
    ["without a value", [["visibility"]], "private"],
    [
      "public, then hidden",
      [
        ["visibility", "public"],
        ["visibility", "hidden"],
      ],
      "private",
    ],
  ]
  for (const [name, tags, expected] of cases) {
    it(`${name}: the listing is ${expected}`, async () => {
      const product = await listing([["price", "5000", "SATS"], ...tags])
      expect(product.visibility).toBe(expected)
      expect(evaluateListingAvailability(product).purchasable).toBe(
        expected === "public"
      )
    })
  }
})
