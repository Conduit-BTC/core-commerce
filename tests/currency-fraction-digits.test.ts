/**
 * Triage 2: a currency's decimal places come from a fixed ISO 4217 table,
 * never from the runtime's Intl data. Shipping policies carry prices in minor
 * units, so a browser that reports other decimal places would read a merchant's
 * 500 JPY as 5 JPY. Each case replaces `Intl.NumberFormat` with one that
 * reports two decimal places for every currency (or throws) and checks that
 * nothing changes.
 */
import { afterEach, describe, expect, it } from "bun:test"
import {
  convertShippingMinor,
  getCurrencyFractionDigits,
  shippingMinorUnitsToAmount,
  shippingMoneyToMinorUnits,
} from "../packages/core/src/internal"

const OriginalNumberFormat = Intl.NumberFormat

function browserReports(maximumFractionDigits: number | "throws") {
  Intl.NumberFormat = function (
    ...args: ConstructorParameters<typeof Intl.NumberFormat>
  ) {
    if (maximumFractionDigits === "throws") {
      throw new RangeError("No currency data in this browser")
    }
    const real = new OriginalNumberFormat(...args)
    return Object.assign(Object.create(real), {
      resolvedOptions: () => ({
        ...real.resolvedOptions(),
        maximumFractionDigits,
        minimumFractionDigits: maximumFractionDigits,
      }),
    })
  } as unknown as typeof Intl.NumberFormat
}

afterEach(() => {
  Intl.NumberFormat = OriginalNumberFormat
})

const ISO_4217 = {
  USD: 2,
  EUR: 2,
  HUF: 2,
  IDR: 2,
  JPY: 0,
  KRW: 0,
  ISK: 0,
  BHD: 3,
  KWD: 3,
  CLF: 4,
  SATS: 0,
  BTC: 8,
}

describe("currency decimal places", () => {
  for (const reported of [2, "throws"] as const) {
    it(`come from ISO 4217 when the browser reports ${reported}`, () => {
      browserReports(reported)
      for (const [currency, digits] of Object.entries(ISO_4217)) {
        expect([currency, getCurrencyFractionDigits(currency)]).toEqual([
          currency,
          digits,
        ])
      }
    })
  }

  it("a merchant's 500 JPY shipping band reads as 500 JPY in any browser", () => {
    const minor = shippingMoneyToMinorUnits(500, "JPY")
    browserReports(2)
    expect(shippingMinorUnitsToAmount(minor, "JPY")).toBe(500)
    expect(convertShippingMinor(minor, "JPY", "JPY")).toBe(500)
    // 500 JPY at 0.0066 USD per yen is 3.30 USD, i.e. 330 cents.
    expect(
      convertShippingMinor(minor, "JPY", "USD", {
        rate: 100_000,
        fetchedAt: 0,
        source: "env",
        fiatUsdRates: { JPY: 0.0066 },
      })
    ).toBe(330)
  })
})
