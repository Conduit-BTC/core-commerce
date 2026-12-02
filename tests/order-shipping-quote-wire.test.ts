/**
 * Money-path batch 37 (area 2): the shipping-quote group wire form. An order
 * whose lines ship under the merchant's weight-table policy carries one
 * signed quote per shipping group on the wire
 * (`serializeOrderRumorContent`, protocol/orders/order-message.ts) and has
 * it expanded back onto every line when read
 * (`expandOrderShippingPolicyQuotes`, through `parseOrderMessageRumorEvent`).
 * The other tests sent only orders without shipping quotes.
 *
 * The order is built as checkout builds it (place-order.ts): a signed policy
 * and signed listings (`support/shipping-policy-cart-fixture.ts`), the
 * checkout price (`buildCheckoutPricingIntent`), then the order payload from
 * its lines. The rumor is the kind 16 the buyer sends, unsigned, so nothing
 * here depends on a key.
 */
import { beforeAll, describe, expect, it } from "bun:test"
import {
  buildCheckoutPricingIntent,
  orderSchema,
  parseOrderMessageRumorEvent,
  serializeOrderRumorContent,
  type OrderSchema,
} from "../packages/core/src/internal"
import {
  policyListing,
  policyMerchant,
  preparedPolicyCart,
} from "./support/shipping-policy-cart-fixture"

const BUYER = "a".repeat(64)

let order: OrderSchema

beforeAll(async () => {
  const items = await preparedPolicyCart([
    {
      listing: await policyListing({
        dTag: "kettle",
        price: 100,
        format: "physical",
        weightGrams: 300,
      }),
      quantity: 2,
    },
    {
      listing: await policyListing({
        dTag: "mug",
        price: 50,
        format: "physical",
        weightGrams: 200,
      }),
      quantity: 1,
    },
    {
      listing: await policyListing({
        dTag: "ebook",
        price: 10,
        format: "digital",
      }),
      quantity: 1,
    },
  ])
  const pricing = buildCheckoutPricingIntent(items, null)
  if (pricing.status !== "ok") throw new Error(pricing.reason)
  // place-order.ts: the payload checkout validates and sends.
  order = orderSchema.parse({
    id: "order-quote-wire",
    merchantPubkey: policyMerchant,
    buyerPubkey: BUYER,
    buyerIdentityKind: "signed_in",
    items: pricing.items,
    subtotal: pricing.totalSats,
    currency: "SATS",
    shippingCostSats: pricing.shippingCost.totalSats,
    shippingCostStatus: pricing.shippingCost.status,
    shippingAddress: {
      name: "Ada",
      street: "1 Main St",
      city: "New York",
      postalCode: "10001",
      country: "US",
    },
    createdAt: 1_800_000_000_000,
  })
})

/** The buyer's order rumor around `content`, its tags agreeing with it. */
function rumor(content: string) {
  return {
    id: "1".repeat(64),
    pubkey: BUYER,
    kind: 16,
    created_at: 1_800_000_000,
    tags: [
      ["p", policyMerchant],
      ["type", "order"],
      ["order", "order-quote-wire"],
    ],
    content,
  }
}

const read = (content: string) =>
  parseOrderMessageRumorEvent(rumor(content) as never)

/** The wire document, for a test to change one thing in. */
function wire(): {
  items: Array<Record<string, unknown>>
  shippingPolicyQuotes: {
    version: number
    groups: Array<Record<string, unknown>>
  }
} & Record<string, unknown> {
  return JSON.parse(serializeOrderRumorContent(order))
}

const refusal = (content: string) => {
  try {
    read(content)
    return "accepted"
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

describe("the shipping-quote group wire form", () => {
  it("the fixture order is the case under test: two shipped lines under one quote, one digital line", () => {
    const quoted = order.items.filter((item) => item.shippingPolicyQuote)
    expect(quoted).toHaveLength(2)
    expect(quoted[0]!.shippingPolicyQuote).toEqual(
      quoted[1]!.shippingPolicyQuote
    )
    expect(order.items[2]!.shippingPolicyQuote).toBeUndefined()
    expect(order.shippingCostSats).toBe(50)
    expect(quoted.map((item) => item.shippingAllocatedCostSats)).toEqual([
      34, 16,
    ])
  })

  it("on the wire: one group holding the quote once, each shipped line pointing at it, the digital line untouched", () => {
    const sent = wire()
    expect(sent.shippingPolicyQuotes.version).toBe(1)
    expect(sent.shippingPolicyQuotes.groups).toEqual([
      JSON.parse(JSON.stringify(order.items[0]!.shippingPolicyQuote)),
    ])
    expect(sent.items.map((item) => item.shippingPolicyQuoteRef)).toEqual([
      0,
      0,
      undefined,
    ])
    for (const item of sent.items)
      expect(Object.keys(item)).not.toContain("shippingPolicyQuote")
  })

  it("round trip: what the merchant reads is the order checkout sent, every field", () => {
    const message = read(serializeOrderRumorContent(order))
    expect(message.type).toBe("order")
    expect(message.orderId).toBe("order-quote-wire")
    expect(message.payload).toEqual(order)
    // And again: reading the read order back gives the same wire bytes.
    expect(serializeOrderRumorContent(message.payload as OrderSchema)).toBe(
      serializeOrderRumorContent(order)
    )
  })

  it("a quote amount changed on the wire is refused by the quote schema", () => {
    const sent = wire()
    sent.shippingPolicyQuotes.groups[0]!.amountSats = 1
    expect(refusal(JSON.stringify(sent))).toContain(
      "Shipping quote terms do not match their signed policy and inputs."
    )
  })

  it("a quoted line's quantity changed on the wire is refused", () => {
    const sent = wire()
    sent.items[0]!.quantity = 3
    expect(() => read(JSON.stringify(sent))).toThrow(
      "Shipping quote must match this shipped order item."
    )
  })

  it("an allocation moved between the lines of a group is refused: each line's share is re-derived from the quote (owner decision B; was accepted, only the group's total was checked)", () => {
    const sent = wire()
    sent.items[0]!.shippingAllocatedCostSats = 10
    sent.items[1]!.shippingAllocatedCostSats = 40
    // The order and group totals are unchanged (50 sats); the quote gives
    // 34/16.
    expect(refusal(JSON.stringify(sent))).toContain(
      "Shipping quote group or destination does not match the order."
    )
    // The split checkout made reads as sent.
    const payload = read(serializeOrderRumorContent(order))
      .payload as OrderSchema
    expect(payload.items.map((item) => item.shippingAllocatedCostSats)).toEqual(
      [34, 16, undefined]
    )
  })

  it("orders checkout prices for other quantities read back with the split checkout made (uneven remainders included)", async () => {
    for (const [kettles, mugs] of [
      [1, 1],
      [1, 2],
      [3, 1],
      [4, 3],
    ] as const) {
      const items = await preparedPolicyCart([
        {
          listing: await policyListing({
            dTag: "kettle",
            price: 100,
            format: "physical",
            weightGrams: 300,
          }),
          quantity: kettles,
        },
        {
          listing: await policyListing({
            dTag: "mug",
            price: 50,
            format: "physical",
            weightGrams: 200,
          }),
          quantity: mugs,
        },
      ])
      const pricing = buildCheckoutPricingIntent(items, null)
      if (pricing.status !== "ok") throw new Error(pricing.reason)
      const placed = orderSchema.parse({
        ...order,
        items: pricing.items,
        subtotal: pricing.totalSats,
        shippingCostSats: pricing.shippingCost.totalSats,
      })
      const payload = read(serializeOrderRumorContent(placed))
        .payload as OrderSchema
      expect(
        payload.items.map((item) => item.shippingAllocatedCostSats)
      ).toEqual(pricing.items.map((item) => item.shippingAllocatedCostSats))
    }
  })

  it("a group allocation that no longer adds up to the quote is refused", () => {
    const sent = wire()
    sent.items[0]!.shippingAllocatedCostSats = 1
    sent.shippingCostSats = 17
    expect(refusal(JSON.stringify(sent))).toContain(
      "Shipping quote group or destination does not match the order."
    )
  })

  it("structural tampering with the group document is refused, each with its reason", () => {
    const cases: Array<
      [string, (sent: ReturnType<typeof wire>) => void, string]
    > = [
      [
        "a reference past the last group",
        (sent) => (sent.items[0]!.shippingPolicyQuoteRef = 1),
        "Invalid shipping quote group reference.",
      ],
      [
        "a reference that is not a whole number",
        (sent) => (sent.items[0]!.shippingPolicyQuoteRef = "0"),
        "Invalid shipping quote group reference.",
      ],
      [
        "a group no line uses",
        (sent) =>
          sent.shippingPolicyQuotes.groups.push(
            sent.shippingPolicyQuotes.groups[0]!
          ),
        "Shipping quote document contains an unused group.",
      ],
      [
        "an unknown document version",
        (sent) => (sent.shippingPolicyQuotes.version = 2),
        "Invalid shipping quote group document.",
      ],
      [
        "no groups",
        (sent) => (sent.shippingPolicyQuotes.groups = []),
        "Invalid shipping quote group document.",
      ],
      [
        "an inline quote beside the document",
        (sent) =>
          (sent.items[2]!.shippingPolicyQuote =
            sent.shippingPolicyQuotes.groups[0]),
        "Shipping quote groups cannot mix inline quote snapshots.",
      ],
      [
        "references without their document",
        (sent) => delete (sent as Record<string, unknown>).shippingPolicyQuotes,
        "Shipping quote reference is missing its group document.",
      ],
    ]
    for (const [, change, reason] of cases) {
      const sent = wire()
      change(sent)
      expect(refusal(JSON.stringify(sent))).toBe(reason)
    }
  })

  it("a quoted order sent inline (one full quote per line, the form before groups) still reads the same", () => {
    expect(read(JSON.stringify(order)).payload).toEqual(order)
  })

  it("an order that fails the order schema is refused before it is serialized", () => {
    const broken = structuredClone(order)
    broken.items[0]!.shippingAllocatedCostSats = undefined
    expect(() => serializeOrderRumorContent(broken)).toThrow()
  })
})
