/**
 * Characterisation tests: whole-sat allocation of a shipping quote across
 * order lines (`allocateShippingPolicySats`).
 *
 * These pin what the code does today, ahead of the restructure (map step 0d).
 * They describe current behaviour; they do not judge it. The allocation is
 * recomputed by the order schema on both sides, so buyer and merchant must
 * keep producing the same numbers.
 */
import { describe, expect, it } from "bun:test"
import {
  allocateShippingPolicySats,
  type ShippingPolicyQuote,
} from "../src/internal"

/** Only the fields the allocation reads. */
function quote(
  amount: { amountSats?: number; amountMinor?: number; currency?: string },
  items: Array<[productId: string, quantity: number]>
): ShippingPolicyQuote {
  return {
    amountMinor: amount.amountMinor ?? amount.amountSats ?? 0,
    currency: amount.currency ?? "SATS",
    ...(amount.amountSats === undefined
      ? {}
      : { amountSats: amount.amountSats }),
    items: items.map(([productId, quantity]) => ({ productId, quantity })),
  } as unknown as ShippingPolicyQuote
}
const allocate = (...args: Parameters<typeof quote>) =>
  Object.fromEntries(allocateShippingPolicySats(quote(...args)))

describe("allocateShippingPolicySats", () => {
  it("splits in proportion to quantity when it divides evenly", () => {
    expect(
      allocate({ amountSats: 100 }, [
        ["a", 1],
        ["b", 3],
      ])
    ).toEqual({
      a: 25,
      b: 75,
    })
    expect(allocate({ amountSats: 90 }, [["only", 4]])).toEqual({ only: 90 })
  })

  it("rounds each share down, then hands the remainder out one sat at a time in product-id order", () => {
    expect(
      allocate({ amountSats: 100 }, [
        ["c", 1],
        ["a", 1],
        ["b", 1],
      ])
    ).toEqual({ a: 34, b: 33, c: 33 })
    expect(
      allocate({ amountSats: 101 }, [
        ["c", 1],
        ["a", 1],
        ["b", 1],
      ])
    ).toEqual({ a: 34, b: 34, c: 33 })
    // The remainder goes by id order, not to the largest line.
    expect(
      allocate({ amountSats: 10 }, [
        ["z", 5],
        ["a", 1],
        ["m", 1],
      ])
    ).toEqual({ a: 2, m: 1, z: 7 })
  })

  it("always sums to the quoted amount and never depends on the input order", () => {
    for (const amountSats of [0, 1, 2, 7, 99, 1_000, 21_000_000]) {
      const forward = allocateShippingPolicySats(
        quote({ amountSats }, [
          ["a", 3],
          ["b", 1],
          ["c", 7],
        ])
      )
      const reverse = allocateShippingPolicySats(
        quote({ amountSats }, [
          ["c", 7],
          ["b", 1],
          ["a", 3],
        ])
      )
      expect([...forward.values()].reduce((sum, v) => sum + v, 0)).toBe(
        amountSats
      )
      expect(Object.fromEntries(forward)).toEqual(Object.fromEntries(reverse))
    }
  })

  it("a zero quote allocates zero to every line; one sat goes to the first id", () => {
    expect(
      allocate({ amountSats: 0 }, [
        ["a", 1],
        ["b", 2],
      ])
    ).toEqual({
      a: 0,
      b: 0,
    })
    expect(
      allocate({ amountSats: 1 }, [
        ["b", 100],
        ["a", 1],
      ])
    ).toEqual({
      a: 1,
      b: 0,
    })
  })

  it("without amountSats it converts amountMinor from a bitcoin unit, and throws for a fiat currency with no rate", () => {
    expect(
      allocate({ amountMinor: 40, currency: "SATS" }, [
        ["a", 1],
        ["b", 1],
      ])
    ).toEqual({ a: 20, b: 20 })
    expect(() =>
      allocate({ amountMinor: 500, currency: "USD" }, [["a", 1]])
    ).toThrow()
  })

  it("PINNED: amountSats wins over amountMinor and currency without comparing them", () => {
    expect(
      allocate({ amountSats: 10, amountMinor: 99_999, currency: "USD" }, [
        ["a", 1],
      ])
    ).toEqual({ a: 10 })
  })

  it("is unavailable for no lines, a non-positive or fractional quantity, a negative or fractional amount, or a repeated product", () => {
    const unavailable = "Shipping policy allocation is unavailable."
    expect(() => allocate({ amountSats: 10 }, [])).toThrow(unavailable)
    expect(() => allocate({ amountSats: 10 }, [["a", 0]])).toThrow(unavailable)
    expect(() =>
      allocate({ amountSats: 10 }, [
        ["a", -1],
        ["b", 3],
      ])
    ).toThrow(unavailable)
    expect(() => allocate({ amountSats: 10 }, [["a", 1.5]])).toThrow(
      unavailable
    )
    expect(() => allocate({ amountSats: -1 }, [["a", 1]])).toThrow(unavailable)
    expect(() => allocate({ amountSats: 1.5 }, [["a", 1]])).toThrow(unavailable)
    expect(() =>
      allocate({ amountSats: 10 }, [
        ["a", 1],
        ["a", 2],
      ])
    ).toThrow(unavailable)
  })
})
