/**
 * Characterisation tests: order message wire format and order status
 * derivation.
 *
 * These pin what the code does today, ahead of the restructure (map step 0d).
 * They describe current behaviour; they do not judge it. Tests whose name
 * starts with "PINNED" record behaviour that looks surprising or risky.
 *
 * The messages are the kind-16 rumors that travel inside NIP-17 gift wraps.
 * Tag and content shapes asserted here are wire formats: other clients and
 * already-stored history depend on them.
 *
 * Not reachable from core, so rebuilt here exactly as the callers build them
 * and marked as such: the buyer's order rumor (assembled inline in the market
 * app's checkout route) and the JSON body of merchant messages (a private
 * function in `merchant-order-publish.ts`).
 */
import { describe, expect, it } from "bun:test"
import {
  buildLightningPaymentProofMessage,
  buildMerchantOrderRumorTags,
  buildOrderStatusTimeline,
  decodeCommerceMessageRumor,
  deriveOrderFlow,
  extractOrderSummary,
  getEffectiveMerchantOrderStatus,
  getMerchantOrderActions,
  getMerchantOrderReopenTransition,
  groupOrderConversationMessages,
  hasPaymentProofEvidence,
  isExternalPaymentReportMessage,
  isMerchantOrderAccepted,
  isMerchantOrderPaid,
  orderFlowFromCheckoutMode,
  orderSchema,
  parseOrderMessageRumorEvent,
  serializeOrderRumorContent,
  type OrderSchema,
  type ParsedOrderMessage,
} from "../src/internal"
import {
  invoiceFixture,
  realPreimages,
} from "../../../tests/support/order-payment-fixture"
import { makeSignedBolt11Fixture } from "../../../tests/support/signed-bolt11-fixture"

const buyer = "b".repeat(64)
const merchant = "a".repeat(64)
const stranger = "c".repeat(64)
const productId = `30402:${merchant}:widget`
const hex = (character: string) => character.repeat(64)

const order: OrderSchema = {
  id: "order-1",
  merchantPubkey: merchant,
  buyerPubkey: buyer,
  items: [
    {
      productId,
      title: "Widget",
      format: "digital",
      quantity: 2,
      priceAtPurchase: 50,
      currency: "SATS",
    },
  ],
  subtotal: 100,
  currency: "SATS",
  shippingCostStatus: "not_required",
  note: "Ring twice",
  createdAt: 1_700_000_000_000,
}

/** Tags without the NIP-89 client tag, whose presence depends on deployment config. */
const withoutClientTag = (tags: string[][]) =>
  tags.filter((tag) => tag[0] !== "client")

let sequence = 0
function rumor(input: {
  from: string
  to: string
  type?: string
  tags?: string[][]
  content: string
  createdAt?: number
  id?: string
  orderId?: string | null
}) {
  sequence += 1
  return {
    id: input.id ?? sequence.toString(16).padStart(64, "0"),
    kind: 16,
    pubkey: input.from,
    created_at: input.createdAt ?? 1_700_000_000 + sequence,
    content: input.content,
    tags: [
      ["p", input.to],
      ...(input.type ? [["type", input.type]] : []),
      ...(input.orderId === null
        ? []
        : [["order", input.orderId ?? "order-1"]]),
      ...(input.tags ?? []),
    ],
  }
}

/** The merchant message body, as the private builder in merchant-order-publish.ts assembles it. */
function merchantContent(payload: Record<string, unknown>, createdAt = 1) {
  return JSON.stringify({
    ...payload,
    orderId: "order-1",
    merchantPubkey: merchant,
    buyerPubkey: buyer,
    createdAt,
  })
}

function merchantRumor(
  type:
    | "payment_request"
    | "status_update"
    | "shipping_update"
    | "receipt"
    | "message",
  payload: Record<string, unknown>,
  tags: string[][] = [],
  extra: { createdAt?: number; id?: string } = {}
) {
  sequence += 1
  return {
    id: extra.id ?? sequence.toString(16).padStart(64, "0"),
    kind: 16,
    pubkey: merchant,
    created_at: extra.createdAt ?? 1_700_000_000 + sequence,
    tags: buildMerchantOrderRumorTags({
      buyerPubkey: buyer,
      orderId: "order-1",
      type,
      tags,
    }),
    content: merchantContent(payload),
  }
}

const parse = (event: ReturnType<typeof rumor>) =>
  parseOrderMessageRumorEvent(event)

function orderMessage(): ParsedOrderMessage {
  return parse(
    rumor({
      from: buyer,
      to: merchant,
      type: "order",
      content: serializeOrderRumorContent(order),
      createdAt: 1_700_000_000,
    })
  )
}
const status = (
  value: string,
  extra: { createdAt?: number; id?: string; reopens?: string } = {}
) =>
  parse(
    merchantRumor(
      "status_update",
      { status: value, ...(extra.reopens ? { reopens: extra.reopens } : {}) },
      [
        ["status", value],
        ...(extra.reopens ? [["reopens", extra.reopens]] : []),
      ],
      extra
    )
  )
const invoiceMessage = (invoice = "lnbc1invoice") =>
  parse(
    merchantRumor(
      "payment_request",
      { invoice, amount: 100, currency: "SATS" },
      [
        ["amount", "100"],
        ["currency", "SATS"],
        ["payment_method", "lightning"],
      ]
    )
  )
const shipping = () =>
  parse(
    merchantRumor(
      "shipping_update",
      { carrier: "UPS", trackingNumber: "1Z999" },
      [
        ["carrier", "UPS"],
        ["tracking", "1Z999"],
      ]
    )
  )
function proof(
  payload: Record<string, unknown>,
  from = buyer,
  to = merchant
): ParsedOrderMessage {
  return parse(
    rumor({
      from,
      to,
      type: "payment_proof",
      tags: [
        ["amount", "100"],
        ["currency", "SATS"],
        ["rail", "lightning"],
      ],
      content: JSON.stringify(payload),
    })
  )
}
// A secret that hashes to the invoice: the merchant side checks it (triage 9).
const PAID_INVOICE = invoiceFixture(33)
const PAID_SECRET = realPreimages.get(PAID_INVOICE)!
const walletProof = () =>
  proof({ invoice: PAID_INVOICE, preimage: PAID_SECRET, action: "invoice" })
const participants = { buyerPubkey: buyer, merchantPubkey: merchant }

describe("wire format: the buyer's order message", () => {
  it("an order without shipping quotes is sent as the plain JSON of the order", () => {
    expect(serializeOrderRumorContent(order)).toBe(JSON.stringify(order))
    expect(() =>
      serializeOrderRumorContent({ ...order, items: [] } as OrderSchema)
    ).toThrow()
  })

  it("round-trips through the tags checkout writes: p, type, order, amount, currency, item", () => {
    // Rebuilt as templates/shop/src/routes/checkout.tsx assembles it.
    const event = rumor({
      from: buyer,
      to: merchant,
      type: "order",
      tags: [
        ["amount", "100"],
        ["currency", "SATS"],
        ["item", productId, "2"],
      ],
      content: serializeOrderRumorContent(order),
      createdAt: 1_700_000_000,
      id: hex("1"),
    })
    expect(parse(event)).toEqual({
      id: hex("1"),
      orderId: "order-1",
      type: "order",
      createdAt: 1_700_000_000_000,
      senderPubkey: buyer,
      recipientPubkey: merchant,
      rawContent: JSON.stringify(order),
      payload: orderSchema.parse(order),
    })
  })

  it("a rumor with no type tag is read as an order, and the order id falls back to the payload id", () => {
    const parsed = parse(
      rumor({
        from: buyer,
        to: merchant,
        orderId: null,
        content: JSON.stringify(order),
      })
    )
    expect(parsed.type).toBe("order")
    expect(parsed.orderId).toBe("order-1")
  })

  it("money-path 36: an order whose order id tag differs from its payload id is refused (was: the tag won)", () => {
    expect(() =>
      parse(
        rumor({
          from: buyer,
          to: merchant,
          type: "order",
          orderId: "another-order",
          content: JSON.stringify(order),
        })
      )
    ).toThrow("Order message identity does not match its order.")
  })

  it("money-path 36: an order whose payload names another buyer or merchant than its author and recipient is refused (was: not compared)", () => {
    for (const [from, to] of [
      [stranger, merchant],
      [buyer, stranger],
      [merchant, buyer],
    ] as const)
      expect(() =>
        parse(
          rumor({ from, to, type: "order", content: JSON.stringify(order) })
        )
      ).toThrow("Order message identity does not match its order.")
    // Hex keys compare without regard to case, as the order publisher does.
    const upper = parse(
      rumor({
        from: buyer,
        to: merchant.toUpperCase(),
        type: "order",
        content: JSON.stringify({ ...order, buyerPubkey: buyer.toUpperCase() }),
      })
    )
    expect(upper.type).toBe("order")
  })

  it("an order that fails the schema throws rather than parsing loosely", () => {
    expect(() =>
      parse(rumor({ from: buyer, to: merchant, type: "order", content: "{}" }))
    ).toThrow()
    expect(() =>
      parse(
        rumor({ from: buyer, to: merchant, type: "order", content: "not json" })
      )
    ).toThrow()
  })
})

describe("wire format: the buyer's payment proof", () => {
  it("builds the version-1 lightning proof body", () => {
    const before = Math.floor(Date.now() / 1000)
    const built = buildLightningPaymentProofMessage({
      orderId: "order-1",
      action: "invoice",
      amount: 100,
      amountMsats: 100_000,
      currency: "SATS",
      invoice: "lnbc1invoice",
      preimage: hex("d"),
      paymentHash: hex("e"),
      feeMsats: 12,
      source: "nwc",
      proofDeliveryStatus: "sent",
    })
    const { verification, ...rest } = built
    expect(rest).toEqual({
      version: 1,
      rail: "lightning",
      orderId: "order-1",
      action: "invoice",
      amount: 100,
      amountMsats: 100_000,
      currency: "SATS",
      invoice: "lnbc1invoice",
      preimage: hex("d"),
      paymentHash: hex("e"),
      feeMsats: 12,
      source: "nwc",
      proofDeliveryStatus: "sent",
    })
    expect(verification?.state).toBe("buyer_evidence_received")
    expect(verification?.checks).toEqual([])
    expect(verification?.checkedAt).toBeGreaterThanOrEqual(before)
  })

  it("refuses to build a proof without a preimage, with mismatched msats, or a zap proof without its request id", () => {
    const base = {
      orderId: "order-1",
      action: "invoice",
      amount: 100,
      amountMsats: 100_000,
      currency: "SATS",
      invoice: "lnbc1invoice",
      preimage: hex("d"),
      source: "nwc",
    } as const
    expect(() =>
      buildLightningPaymentProofMessage({ ...base, preimage: "" })
    ).toThrow()
    expect(() =>
      buildLightningPaymentProofMessage({ ...base, amountMsats: 100_001 })
    ).toThrow()
    expect(() =>
      buildLightningPaymentProofMessage({ ...base, action: "zap" })
    ).toThrow()
  })

  it("round-trips through the tags the market app writes: p, type, order, amount, currency, rail", () => {
    // Tags as templates/shop/src/lib/order-publish.ts buildPaymentProofRumor writes them.
    const body = buildLightningPaymentProofMessage({
      orderId: "order-1",
      action: "invoice",
      amount: 100,
      amountMsats: 100_000,
      currency: "SATS",
      invoice: "lnbc1invoice",
      preimage: hex("d"),
      source: "nwc",
    })
    const parsed = proof(body)
    expect(parsed.type).toBe("payment_proof")
    expect(parsed.payload).toEqual(body)
    expect(parsed.senderPubkey).toBe(buyer)
    expect(parsed.recipientPubkey).toBe(merchant)
  })

  it("tags override the JSON body for amount, currency and rail; the order id comes from the tag", () => {
    const parsed = parse(
      rumor({
        from: buyer,
        to: merchant,
        type: "payment_proof",
        orderId: "order-1",
        tags: [
          ["amount", "100"],
          ["currency", "SATS"],
          ["rail", "lightning"],
        ],
        content: JSON.stringify({
          orderId: "order-other",
          amount: 5,
          currency: "USD",
          rail: "onchain",
          invoice: "lnbc1invoice",
          preimage: "p",
        }),
      })
    )
    expect(parsed.payload).toMatchObject({
      orderId: "order-1",
      amount: 100,
      currency: "SATS",
      rail: "lightning",
    })
  })

  it("counts as evidence only with invoice+preimage or zap request+receipt, and never when failed or disputed", () => {
    const evidence = (payload: Record<string, unknown>) => {
      const parsed = proof(payload)
      return parsed.type === "payment_proof"
        ? hasPaymentProofEvidence(parsed.payload)
        : null
    }
    const paid = { invoice: PAID_INVOICE, preimage: PAID_SECRET }
    expect(evidence(paid)).toBe(true)
    expect(evidence({ zapRequestId: "q", zapReceiptId: "r" })).toBe(true)
    expect(evidence({ invoice: PAID_INVOICE })).toBe(false)
    expect(evidence({ preimage: PAID_SECRET })).toBe(false)
    expect(evidence({ invoice: PAID_INVOICE, preimage: "  " })).toBe(false)
    expect(evidence({ zapRequestId: "q" })).toBe(false)
    expect(
      evidence({
        ...paid,
        verification: { state: "verification_failed" },
      })
    ).toBe(false)
    expect(
      evidence({
        ...paid,
        verification: { state: "disputed" },
      })
    ).toBe(false)
  })

  it("triage 9: the preimage must hash to the invoice's payment hash (was PINNED: evidence was a presence check)", () => {
    const evidence = (payload: Record<string, unknown>) => {
      const parsed = proof(payload)
      return parsed.type === "payment_proof"
        ? hasPaymentProofEvidence(parsed.payload)
        : null
    }
    expect(
      evidence({ invoice: "not-an-invoice", preimage: "not-a-preimage" })
    ).toBe(false)
    expect(evidence({ invoice: PAID_INVOICE, preimage: hex("c") })).toBe(false)
    expect(evidence({ invoice: PAID_INVOICE, preimage: PAID_SECRET })).toBe(
      true
    )
  })

  it("an external payment report is an invoice plus action 'external_invoice' or source 'external'", () => {
    expect(
      isExternalPaymentReportMessage(
        proof({ invoice: "lnbc1", action: "external_invoice" })
      )
    ).toBe(true)
    expect(
      isExternalPaymentReportMessage(
        proof({ invoice: "lnbc1", source: "external" })
      )
    ).toBe(true)
    expect(
      isExternalPaymentReportMessage(proof({ action: "external_invoice" }))
    ).toBe(false)
    expect(
      isExternalPaymentReportMessage(
        proof({ invoice: "lnbc1", action: "invoice", source: "nwc" })
      )
    ).toBe(false)
  })
})

describe("wire format: merchant messages", () => {
  it("every merchant message starts with p (buyer), type, order, then the caller's tags", () => {
    expect(
      withoutClientTag(
        buildMerchantOrderRumorTags({
          buyerPubkey: buyer,
          orderId: "order-1",
          type: "status_update",
          tags: [["status", "accepted"]],
        })
      )
    ).toEqual([
      ["p", buyer],
      ["type", "status_update"],
      ["order", "order-1"],
      ["status", "accepted"],
    ])
  })

  it("status update: round-trips status, note and reopens; the parsed payload drops the envelope fields", () => {
    const parsed = parse(
      merchantRumor(
        "status_update",
        { status: "accepted", note: "On it" },
        [["status", "accepted"]],
        { id: hex("2"), createdAt: 1_700_000_050 }
      )
    )
    expect(parsed).toEqual({
      id: hex("2"),
      orderId: "order-1",
      type: "status_update",
      createdAt: 1_700_000_050_000,
      senderPubkey: merchant,
      recipientPubkey: buyer,
      rawContent: merchantContent({ status: "accepted", note: "On it" }),
      payload: { status: "accepted", note: "On it" },
    })
  })

  it("status update: the status tag wins over the JSON body, and an unknown status string is kept", () => {
    const tagged = parse(
      merchantRumor("status_update", { status: "accepted" }, [
        ["status", "paid"],
      ])
    )
    expect(tagged.payload).toEqual({ status: "paid" })
    const unknown = parse(
      merchantRumor("status_update", { status: "on_hold" }, [
        ["status", "on_hold"],
      ])
    )
    expect(unknown.payload).toEqual({ status: "on_hold" })
    expect(() => parse(merchantRumor("status_update", {}, []))).toThrow()
  })

  it("status update: a reopens marker must be one 64-hex id and agree between tag and body", () => {
    const reopened = parse(
      merchantRumor(
        "status_update",
        { status: "accepted", reopens: hex("9") },
        [
          ["status", "accepted"],
          ["reopens", hex("9")],
        ]
      )
    )
    expect(reopened.payload).toEqual({ status: "accepted", reopens: hex("9") })
    expect(() =>
      parse(
        merchantRumor(
          "status_update",
          { status: "accepted", reopens: hex("8") },
          [
            ["status", "accepted"],
            ["reopens", hex("9")],
          ]
        )
      )
    ).toThrow("Conflicting order status correction markers")
    expect(() =>
      parse(
        merchantRumor("status_update", { status: "accepted" }, [
          ["status", "accepted"],
          ["reopens", "not-hex"],
        ])
      )
    ).toThrow()
  })

  it("payment request: the tags the merchant invoice module writes round-trip to invoice, amount, currency, note", () => {
    const parsed = parse(
      merchantRumor(
        "payment_request",
        {
          invoice: "lnbc1invoice",
          amount: 100,
          currency: "SATS",
          note: "Thanks",
        },
        [
          ["amount", "100"],
          ["currency", "SATS"],
          ["payment_method", "lightning"],
        ]
      )
    )
    expect(parsed.type).toBe("payment_request")
    expect(parsed.payload).toEqual({
      invoice: "lnbc1invoice",
      amount: 100,
      currency: "SATS",
      note: "Thanks",
    })
  })

  it("payment request: non-JSON content is taken as the bare invoice", () => {
    const parsed = parse(
      rumor({
        from: merchant,
        to: buyer,
        type: "payment_request",
        content: "  lnbc1bare  ",
      })
    )
    expect(parsed.payload).toEqual({ invoice: "lnbc1bare" })
    expect(() =>
      parse(
        rumor({
          from: merchant,
          to: buyer,
          type: "payment_request",
          content: "",
        })
      )
    ).toThrow()
  })

  it("PINNED: the amount tag and the invoice string are independent; nothing here checks that the invoice encodes that amount", () => {
    const parsed = parse(
      merchantRumor("payment_request", { invoice: "anything", amount: 100 }, [
        ["amount", "5"],
      ])
    )
    expect(parsed.payload).toEqual({ invoice: "anything", amount: 5 })
  })

  it("shipping update: carrier and tracking tags round-trip; trackingUrl must be a URL", () => {
    const parsed = parse(
      merchantRumor(
        "shipping_update",
        {
          carrier: "UPS",
          trackingNumber: "1Z999",
          trackingUrl: "https://track.example/1Z999",
          note: "Left today",
        },
        [
          ["carrier", "UPS"],
          ["tracking", "1Z999"],
        ]
      )
    )
    expect(parsed.payload).toEqual({
      carrier: "UPS",
      trackingNumber: "1Z999",
      trackingUrl: "https://track.example/1Z999",
      note: "Left today",
    })
    // A shipping update with no fields at all is still a valid message.
    expect(parse(merchantRumor("shipping_update", {})).payload).toEqual({})
    expect(() =>
      parse(merchantRumor("shipping_update", { trackingUrl: "not a url" }))
    ).toThrow()
  })

  it("receipt and message carry only a note", () => {
    expect(
      parse(merchantRumor("receipt", { note: "Received" })).payload
    ).toEqual({ note: "Received" })
    expect(parse(merchantRumor("message", { note: "Hello" })).payload).toEqual({
      note: "Hello",
    })
    expect(
      parse(
        rumor({ from: buyer, to: merchant, type: "message", content: "plain" })
      ).payload
    ).toEqual({ note: "plain" })
  })

  it("an unknown type tag throws", () => {
    expect(() =>
      parse(rumor({ from: buyer, to: merchant, type: "refund", content: "{}" }))
    ).toThrow()
  })
})

describe("wire format: Open Markets numeric types with the Conduit extension tag", () => {
  const extension = (type: string, payload: Record<string, unknown>) => [
    "conduit",
    "1",
    type,
    JSON.stringify(payload),
  ]

  it("an order (type 1) is read from the extension tag when its items and amount agree with the common tags", () => {
    const parsed = parse(
      rumor({
        from: buyer,
        to: merchant,
        type: "1",
        tags: [
          ["amount", "100"],
          ["item", productId, "2"],
          extension("order", order),
        ],
        content: "Human readable order text",
      })
    )
    expect(parsed.type).toBe("order")
    expect(parsed.type === "order" && parsed.payload).toEqual(
      orderSchema.parse(order)
    )
    // rawContent becomes the extension JSON, not the human text.
    expect(parsed.rawContent).toBe(JSON.stringify(order))
  })

  it("rejects an extension that disagrees with the common tags", () => {
    const make = (tags: string[][], type = "1") =>
      rumor({ from: buyer, to: merchant, type, tags, content: "" })
    expect(() =>
      parse(
        make([
          ["amount", "99"],
          ["item", productId, "2"],
          extension("order", order),
        ])
      )
    ).toThrow("Commerce extension terms mismatch")
    expect(() =>
      parse(
        make([
          ["amount", "100"],
          ["item", productId, "3"],
          extension("order", order),
        ])
      )
    ).toThrow("Commerce extension terms mismatch")
    expect(() =>
      parse(
        make(
          [
            ["amount", "100"],
            ["item", productId, "2"],
            extension("order", order),
          ],
          "2"
        )
      )
    ).toThrow("Unsupported or conflicting commerce extension")
    expect(() =>
      parse(
        make([
          ["amount", "100"],
          ["item", productId, "2"],
          extension("order", { ...order, id: "order-2" }),
        ])
      )
    ).toThrow("Commerce extension correlation mismatch")
  })

  it("payment request (2), status (3) and shipping (4) extensions must match their common tags", () => {
    const request = parse(
      rumor({
        from: merchant,
        to: buyer,
        type: "2",
        tags: [
          ["amount", "100"],
          ["payment", "lightning", "lnbc1invoice"],
          extension("payment_request", {
            invoice: "lnbc1invoice",
            amount: 100,
          }),
        ],
        content: "",
      })
    )
    expect(request.payload).toEqual({ invoice: "lnbc1invoice", amount: 100 })
    expect(() =>
      parse(
        rumor({
          from: merchant,
          to: buyer,
          type: "2",
          tags: [
            ["amount", "100"],
            ["payment", "lightning", "lnbc1other"],
            extension("payment_request", {
              invoice: "lnbc1invoice",
              amount: 100,
            }),
          ],
          content: "",
        })
      )
    ).toThrow("Commerce extension invoice mismatch")

    expect(
      parse(
        rumor({
          from: merchant,
          to: buyer,
          type: "3",
          tags: [
            ["status", "paid"],
            extension("status_update", { status: "paid" }),
          ],
          content: "",
        })
      ).payload
    ).toEqual({ status: "paid" })
    expect(() =>
      parse(
        rumor({
          from: merchant,
          to: buyer,
          type: "3",
          tags: [
            ["status", "confirmed"],
            extension("status_update", { status: "paid" }),
          ],
          content: "",
        })
      )
    ).toThrow("Commerce extension status mismatch")
    expect(() =>
      parse(
        rumor({
          from: merchant,
          to: buyer,
          type: "4",
          tags: [
            ["carrier", "DHL"],
            extension("shipping_update", { carrier: "UPS" }),
          ],
          content: "",
        })
      )
    ).toThrow("Commerce extension shipping mismatch")
  })

  it("a numeric type without the extension tag is not a Conduit message type and throws", () => {
    expect(() =>
      parse(rumor({ from: buyer, to: merchant, type: "1", content: "{}" }))
    ).toThrow()
  })
})

describe("decodeCommerceMessageRumor: which inbox rumors become order messages", () => {
  it("a well-formed Conduit message is 'supported' and carries the parsed order message", () => {
    const decoded = decodeCommerceMessageRumor(
      merchantRumor("status_update", { status: "accepted" }, [
        ["status", "accepted"],
      ])
    )
    expect(decoded.category).toBe("commerce")
    if (decoded.category !== "commerce") throw new Error("unreachable")
    expect(decoded.protocol).toBe("conduit")
    expect(decoded.status).toBe("supported")
    expect(decoded.fields).toEqual({
      messageType: "status_update",
      orderId: "order-1",
      subject: undefined,
      amountSats: undefined,
      status: "accepted",
    })
    expect(decoded.parsedOrderMessage?.type).toBe("status_update")
  })

  it("is 'malformed' without an order tag, with non-JSON content, or when the payload fails its schema; no parsed message is exposed", () => {
    const malformed = (event: ReturnType<typeof rumor>) => {
      const decoded = decodeCommerceMessageRumor(event)
      if (decoded.category !== "commerce") return decoded.category
      expect(decoded.parsedOrderMessage).toBeUndefined()
      return decoded.status
    }
    expect(
      malformed(
        rumor({
          from: merchant,
          to: buyer,
          type: "status_update",
          orderId: null,
          content: JSON.stringify({ status: "paid" }),
        })
      )
    ).toBe("malformed")
    // A bare-invoice payment request parses, but the inbox requires JSON.
    expect(
      malformed(
        rumor({
          from: merchant,
          to: buyer,
          type: "payment_request",
          content: "lnbc1bare",
        })
      )
    ).toBe("malformed")
    expect(
      malformed(
        rumor({ from: buyer, to: merchant, type: "order", content: "{}" })
      )
    ).toBe("malformed")
    expect(
      malformed(
        rumor({
          from: buyer,
          to: merchant,
          type: "message",
          content: JSON.stringify({ note: "  " }),
        })
      )
    ).toBe("malformed")
  })

  it("is 'unsupported' for a newer version or an unknown type, and 'unrelated' for a kind-16 with no commerce tags", () => {
    const decodedStatus = (event: ReturnType<typeof rumor>) => {
      const decoded = decodeCommerceMessageRumor(event)
      return decoded.category === "commerce" ? decoded.status : decoded.category
    }
    expect(
      decodedStatus(
        rumor({
          from: buyer,
          to: merchant,
          type: "payment_proof",
          content: JSON.stringify({ version: 2, invoice: "i", preimage: "p" }),
        })
      )
    ).toBe("unsupported")
    expect(
      decodedStatus(
        rumor({ from: buyer, to: merchant, type: "refund", content: "{}" })
      )
    ).toBe("unsupported")
    expect(
      decodedStatus({
        id: hex("3"),
        kind: 16,
        pubkey: buyer,
        created_at: 1,
        tags: [["p", merchant]],
        content: "hello",
      })
    ).toBe("unrelated")
  })

  it("kind 14 is a direct message whatever its tags", () => {
    const decoded = decodeCommerceMessageRumor({
      id: hex("4"),
      kind: 14,
      pubkey: buyer,
      created_at: 1,
      tags: [
        ["p", merchant],
        ["type", "order"],
        ["order", "order-1"],
      ],
      content: JSON.stringify(order),
    })
    expect(decoded.category).toBe("direct")
  })
})

describe("grouping messages into order conversations", () => {
  it("roles come from the message type: order and proof are buyer to merchant, the rest merchant to buyer", () => {
    const groups = groupOrderConversationMessages(
      [orderMessage(), status("accepted"), walletProof()],
      merchant
    )
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({
      orderId: "order-1",
      buyerPubkey: buyer,
      merchantPubkey: merchant,
      id: JSON.stringify(["order-1", buyer, merchant]),
    })
    expect(groups[0]?.messages).toHaveLength(3)
  })

  it("drops messages the principal is not a party to, and self-addressed ones", () => {
    const foreign = parse(
      rumor({
        from: stranger,
        to: buyer,
        type: "status_update",
        tags: [["status", "paid"]],
        content: "{}",
      })
    )
    expect(groupOrderConversationMessages([foreign], merchant)).toEqual([])
  })

  it("PINNED: the same order id from two different buyers yields two separate conversations, not a conflict", () => {
    const second = parse(
      rumor({
        from: stranger,
        to: merchant,
        type: "order",
        content: JSON.stringify({ ...order, buyerPubkey: stranger }),
      })
    )
    const groups = groupOrderConversationMessages(
      [orderMessage(), second],
      merchant
    )
    expect(groups.map((group) => group.buyerPubkey).sort()).toEqual(
      [buyer, stranger].sort()
    )
  })
})

describe("order status: the effective merchant status", () => {
  const effective = (
    messages: ParsedOrderMessage[],
    fallback?: string | null
  ) => getEffectiveMerchantOrderStatus(messages, participants, fallback)

  it("PINNED: with an order but no merchant status update, the status is the caller's fallback (null by default), not 'pending'", () => {
    expect(effective([orderMessage()])).toEqual({
      status: null,
      knownStatus: null,
    })
    expect(effective([orderMessage()], "pending")).toEqual({
      status: "pending",
      knownStatus: "pending",
    })
    expect(effective([])).toEqual({ status: null, knownStatus: null })
  })

  it("follows the latest merchant status by timestamp, whatever the array order", () => {
    const accepted = status("accepted", { createdAt: 1_700_000_100 })
    const invoiced = status("invoiced", { createdAt: 1_700_000_200 })
    const paid = status("paid", { createdAt: 1_700_000_300 })
    const shipped = status("shipped", { createdAt: 1_700_000_400 })
    const complete = status("complete", { createdAt: 1_700_000_500 })
    const base = orderMessage()
    expect(effective([base, accepted]).status).toBe("accepted")
    expect(effective([base, invoiced, accepted]).status).toBe("invoiced")
    expect(effective([base, paid, invoiced, accepted]).status).toBe("paid")
    expect(effective([base, shipped, paid]).status).toBe("shipped")
    expect(effective([complete, base, shipped, paid, accepted]).status).toBe(
      "complete"
    )
  })

  it("money-path 36: a later 'accepted', 'invoiced' or 'pending' does not take a paid order back (was: 'accepted' replaced 'paid'); later steps still move it on", () => {
    const paid = status("paid", { createdAt: 1_700_000_100 })
    const accepted = status("accepted", { createdAt: 1_700_000_200 })
    const pending = status("pending", { createdAt: 1_700_000_300 })
    const processing = status("processing", { createdAt: 1_700_000_400 })
    expect(effective([orderMessage(), paid, accepted])).toEqual({
      status: "paid",
      knownStatus: "paid",
    })
    expect(effective([orderMessage(), paid, pending]).status).toBe("paid")
    const invoiced = status("invoiced", { createdAt: 1_700_000_350 })
    expect(effective([orderMessage(), paid, invoiced]).status).toBe("paid")
    // The same second: the event id decides the order, and paid still holds.
    const samePaid = status("paid", { createdAt: 1_700_000_500, id: hex("1") })
    const sameAccepted = status("accepted", {
      createdAt: 1_700_000_500,
      id: hex("2"),
    })
    expect(effective([orderMessage(), samePaid, sameAccepted]).status).toBe(
      "paid"
    )
    expect(effective([orderMessage(), paid, accepted, processing]).status).toBe(
      "processing"
    )
    // Before paid, accepted still follows pending as before.
    expect(effective([orderMessage(), accepted, pending]).status).toBe(
      "pending"
    )
    // A cancellation of a paid order still reopens to paid.
    const cancelled = status("cancelled", { createdAt: 1_700_000_600 })
    const reopened = status("paid", {
      createdAt: 1_700_000_700,
      reopens: cancelled.id,
    })
    expect(
      effective([orderMessage(), paid, accepted, cancelled, reopened]).status
    ).toBe("paid")
  })

  it("ignores status updates that are not from the merchant to the buyer", () => {
    const forged = parse(
      rumor({
        from: buyer,
        to: merchant,
        type: "status_update",
        tags: [["status", "paid"]],
        content: "{}",
      })
    )
    const outsider = parse(
      rumor({
        from: stranger,
        to: buyer,
        type: "status_update",
        tags: [["status", "paid"]],
        content: "{}",
      })
    )
    expect(
      effective([orderMessage(), forged, outsider], "pending").status
    ).toBe("pending")
  })

  it("terminal statuses are sticky against non-terminal ones", () => {
    const complete = status("complete", { createdAt: 1_700_000_100 })
    const accepted = status("accepted", { createdAt: 1_700_000_200 })
    expect(effective([orderMessage(), complete, accepted]).status).toBe(
      "complete"
    )
  })

  it("cancellation is sticky until a correction names that exact cancellation event", () => {
    const base = orderMessage()
    const accepted = status("accepted", { createdAt: 1_700_000_100 })
    const cancelled = status("cancelled", {
      createdAt: 1_700_000_200,
      id: hex("7"),
    })
    const later = status("paid", { createdAt: 1_700_000_300 })
    const projection = effective([base, accepted, cancelled, later])
    expect(projection).toEqual({
      status: "cancelled",
      knownStatus: "cancelled",
      cancellation: { eventId: hex("7"), resumeStatus: "accepted" },
    })
    expect(
      getMerchantOrderReopenTransition({
        status: projection.status,
        cancellation: projection.cancellation,
      })
    ).toEqual({
      tags: [
        ["status", "accepted"],
        ["reopens", hex("7")],
      ],
      payload: { status: "accepted", reopens: hex("7") },
    })

    const reopen = status("accepted", {
      createdAt: 1_700_000_400,
      reopens: hex("7"),
    })
    expect(effective([base, accepted, cancelled, reopen])).toEqual({
      status: "accepted",
      knownStatus: "accepted",
      reopenedCancellationId: hex("7"),
    })
    // A correction naming a different event does nothing.
    const wrong = status("accepted", {
      createdAt: 1_700_000_400,
      reopens: hex("6"),
    })
    expect(effective([base, accepted, cancelled, wrong]).status).toBe(
      "cancelled"
    )
  })

  it("a correction timestamped before its cancellation is still applied after it", () => {
    const base = orderMessage()
    const accepted = status("accepted", { createdAt: 1_700_000_100 })
    const cancelled = status("cancelled", {
      createdAt: 1_700_000_300,
      id: hex("7"),
    })
    const earlyReopen = status("accepted", {
      createdAt: 1_700_000_200,
      reopens: hex("7"),
    })
    expect(effective([base, accepted, cancelled, earlyReopen]).status).toBe(
      "accepted"
    )
  })

  it("a cancellation as the very first status has nothing to resume, so it cannot be reopened", () => {
    const cancelled = status("cancelled", { id: hex("7") })
    const projection = effective([cancelled])
    expect(projection.status).toBe("cancelled")
    expect(projection.cancellation).toBeUndefined()
    expect(getMerchantOrderActions({ status: "cancelled" })).toEqual([])
  })
})

describe("order status: what the summary says about payment", () => {
  const summary = (messages: ParsedOrderMessage[]) =>
    extractOrderSummary(messages, participants)
  const flags = (messages: ParsedOrderMessage[]) => {
    const s = summary(messages)
    return {
      accepted: s.accepted,
      invoiceSent: s.invoiceSent,
      paymentProofReceived: s.paymentProofReceived,
      paymentReportReceived: s.paymentReportReceived,
      paymentConfirmed: s.paymentConfirmed,
      shippingUpdateReceived: s.shippingUpdateReceived,
    }
  }
  const none = {
    accepted: false,
    invoiceSent: false,
    paymentProofReceived: false,
    paymentReportReceived: false,
    paymentConfirmed: false,
    shippingUpdateReceived: false,
  }

  it("pending: an order alone sets nothing", () => {
    expect(flags([orderMessage()])).toEqual(none)
    const s = summary([orderMessage()])
    expect(s.items).toHaveLength(1)
    expect(s.subtotal).toBe(100)
    expect(s.itemSubtotal).toBe(100)
    expect(s.currency).toBe("SATS")
    expect(s.orderNote).toBe("Ring twice")
  })

  it("accepted: a merchant 'accepted' or 'processing' status", () => {
    expect(flags([orderMessage(), status("accepted")])).toEqual({
      ...none,
      accepted: true,
    })
    expect(flags([orderMessage(), status("processing")]).accepted).toBe(true)
  })

  it("invoiced: a merchant payment request sets invoiceSent; the 'invoiced' status alone sets nothing", () => {
    const withInvoice = summary([orderMessage(), invoiceMessage()])
    expect(withInvoice.invoiceSent).toBe(true)
    expect(withInvoice.invoiceCount).toBe(1)
    expect(withInvoice.latestMerchantInvoice?.invoice).toBe("lnbc1invoice")
    expect(withInvoice.accepted).toBe(false)
    expect(flags([orderMessage(), status("invoiced")])).toEqual(none)
  })

  it("the buyer's wallet proof is 'paymentProofReceived', never 'paymentConfirmed'", () => {
    expect(flags([orderMessage(), walletProof()])).toEqual({
      ...none,
      paymentProofReceived: true,
      paymentReportReceived: true,
    })
  })

  it("the buyer's external 'I paid' report is 'paymentReportReceived' only", () => {
    const report = proof({
      invoice: "lnbc1invoice",
      action: "external_invoice",
    })
    const s = summary([orderMessage(), report])
    expect(s.paymentProofReceived).toBe(false)
    expect(s.paymentReportReceived).toBe(true)
    expect(s.externalPaymentReportReceived).toBe(true)
    expect(s.paymentConfirmed).toBe(false)
  })

  it("only the merchant's own status makes an order 'paymentConfirmed'", () => {
    expect(flags([orderMessage(), status("paid")])).toEqual({
      ...none,
      accepted: true,
      paymentConfirmed: true,
    })
  })

  it("PINNED: merchant 'paid' confirms payment with no buyer proof, no invoice and no receipt anywhere in the history", () => {
    const s = summary([orderMessage(), status("paid")])
    expect(s.paymentConfirmed).toBe(true)
    expect(s.paymentProofReceived).toBe(false)
    expect(s.invoiceSent).toBe(false)
  })

  it("triage 7: 'shipped', 'delivered' and 'complete' count as accepted, not as payment confirmed, with no 'paid' status ever sent (was PINNED: they counted as paid)", () => {
    for (const value of ["shipped", "delivered", "complete"]) {
      expect(flags([orderMessage(), status(value)])).toEqual({
        ...none,
        accepted: true,
      })
    }
  })

  it("triage 7: a shipping update is not payment, in the summary or in isMerchantOrderPaid (was PINNED: isMerchantOrderPaid treated it as paid)", () => {
    expect(flags([orderMessage(), shipping()])).toEqual({
      ...none,
      shippingUpdateReceived: true,
    })
    expect(
      isMerchantOrderPaid({ status: "accepted", shippingUpdated: true })
    ).toBe(false)
    const s = summary([orderMessage(), shipping()])
    expect(s.trackingCarrier).toBe("UPS")
    expect(s.trackingNumber).toBe("1Z999")
  })

  it("PINNED: paymentConfirmed and accepted look at any status ever sent, so they stay true after a cancellation", () => {
    const messages = [
      orderMessage(),
      status("paid", { createdAt: 1_700_000_100 }),
      status("cancelled", { createdAt: 1_700_000_200 }),
    ]
    expect(flags(messages)).toEqual({
      ...none,
      accepted: true,
      paymentConfirmed: true,
    })
    expect(getEffectiveMerchantOrderStatus(messages, participants).status).toBe(
      "cancelled"
    )
  })

  it("ignores proofs, invoices and statuses sent in the wrong direction or by a third party", () => {
    const forgedStatus = parse(
      rumor({
        from: buyer,
        to: merchant,
        type: "status_update",
        tags: [["status", "paid"]],
        content: "{}",
      })
    )
    const forgedInvoice = parse(
      rumor({
        from: stranger,
        to: buyer,
        type: "payment_request",
        content: JSON.stringify({ invoice: "lnbc1evil" }),
      })
    )
    const forgedProof = proof(
      { invoice: "lnbc1invoice", preimage: "x" },
      stranger,
      merchant
    )
    expect(
      flags([orderMessage(), forgedStatus, forgedInvoice, forgedProof])
    ).toEqual(none)
  })

  it("money-path 36: without explicit participants, roles come from the order messages only when they all agree (was: from the first order message in the array)", () => {
    const attackerOrder = parse(
      rumor({
        from: stranger,
        to: merchant,
        type: "order",
        content: JSON.stringify({ ...order, buyerPubkey: stranger }),
        createdAt: 1_600_000_000,
      })
    )
    const attackerProof = proof(
      { invoice: PAID_INVOICE, preimage: PAID_SECRET },
      stranger,
      merchant
    )
    const noRoles = extractOrderSummary([
      attackerOrder,
      orderMessage(),
      attackerProof,
    ])
    expect(noRoles.paymentProofReceived).toBe(false)
    expect(noRoles.items).toEqual([])
    expect(
      extractOrderSummary(
        [attackerOrder, orderMessage(), attackerProof],
        participants
      ).paymentProofReceived
    ).toBe(false)
    // One order, or several that agree: its author is the buyer as before.
    expect(
      extractOrderSummary([orderMessage(), walletProof()]).paymentProofReceived
    ).toBe(true)
  })

  it("money-path 36: with participants, the items come from the buyer's own order, not an earlier order message from anyone else", () => {
    const attackerOrder = parse(
      rumor({
        from: stranger,
        to: merchant,
        type: "order",
        content: JSON.stringify({
          ...order,
          buyerPubkey: stranger,
          items: [{ ...order.items[0]!, quantity: 9, title: "Forged" }],
          subtotal: 450,
        }),
        createdAt: 1_600_000_000,
      })
    )
    const s = extractOrderSummary([attackerOrder, orderMessage()], participants)
    expect(s.items.map((item) => [item.title, item.quantity])).toEqual([
      ["Widget", 2],
    ])
    expect(s.subtotal).toBe(100)
  })

  it("the latest invoice wins and its amount is decoded from the invoice, falling back to the message amount", () => {
    const s = summary([
      orderMessage(),
      invoiceMessage("lnbc1first"),
      invoiceMessage("lnbc1second"),
    ])
    expect(s.invoiceCount).toBe(2)
    expect(s.latestMerchantInvoice?.invoice).toBe("lnbc1second")
    // "lnbc1second" is not decodable, so the tagged amount is reported.
    expect(s.invoiceAmount).toBe(100)
    expect(s.invoiceCurrency).toBe("SATS")
  })

  it("known issues 5: the invoice amount is in sats only: an invoice of part of a sat in part of a sat, a message amount only when it names sats or msats (was the invoice's msats, or the message's amount in any unit)", () => {
    const invoice = (payload: Record<string, unknown>) =>
      summary([
        orderMessage(),
        parse(merchantRumor("payment_request", payload)),
      ])
    const amount = (s: ReturnType<typeof summary>) => [
      s.invoiceAmount,
      s.invoiceCurrency,
    ]
    // 21,500 msats: the invoice wins over the message's 100.
    const partSat = makeSignedBolt11Fixture({ hrp: "lnbc215n" })
    expect(amount(invoice({ invoice: partSat, amount: 100 }))).toEqual([
      21.5,
      "SATS",
    ])
    const wholeSats = makeSignedBolt11Fixture({ hrp: "lnbc1000n" })
    expect(amount(invoice({ invoice: wholeSats }))).toEqual([100, "SATS"])
    // An invoice without an amount: the message's amount, by its unit.
    const noAmount = "lnbc1second"
    expect(
      amount(invoice({ invoice: noAmount, amount: 21_000, currency: "msat" }))
    ).toEqual([21, "SATS"])
    expect(
      amount(invoice({ invoice: noAmount, amount: 21, currency: "sat" }))
    ).toEqual([21, "SATS"])
    expect(
      amount(invoice({ invoice: noAmount, amount: 10, currency: "USD" }))
    ).toEqual([null, null])
    expect(amount(invoice({ invoice: noAmount, amount: 100 }))).toEqual([
      null,
      null,
    ])
  })

  it("known issues 5: a history with no order message reports zero subtotal and no currency (was USD, which the seller's order screen showed as the total)", () => {
    const s = summary([status("paid")])
    expect(s.subtotal).toBe(0)
    expect(s.currency).toBe("")
    expect(s.items).toEqual([])
    expect(s.itemSubtotal).toBeNull()
  })
})

describe("order status: paid and accepted gates, flow, actions and timeline", () => {
  it("isMerchantOrderPaid: the paid flag or status paid; not a shipping update or status shipped/complete/delivered (triage 7; those were paid before)", () => {
    const paid = (state: Parameters<typeof isMerchantOrderPaid>[0]) =>
      isMerchantOrderPaid(state)
    expect(paid({ status: "paid" })).toBe(true)
    expect(paid({ status: "PAID" })).toBe(true)
    expect(paid({ status: "shipped" })).toBe(false)
    expect(paid({ status: "complete" })).toBe(false)
    expect(paid({ status: "delivered" })).toBe(false)
    expect(paid({ status: "shipped", paid: true })).toBe(true)
    expect(paid({ status: "pending", paid: true })).toBe(true)
    expect(paid({ status: "pending", shippingUpdated: true })).toBe(false)
    expect(paid({ status: "accepted" })).toBe(false)
    expect(paid({ status: "invoiced" })).toBe(false)
    expect(paid({ status: "processing" })).toBe(false)
    expect(paid({ status: null })).toBe(false)
    // Buyer evidence alone is never "paid".
    expect(
      paid({ status: "accepted", paymentObserved: true, paymentReported: true })
    ).toBe(false)
    // A cancelled order with an earlier confirmation still reads as paid.
    expect(paid({ status: "cancelled", paid: true })).toBe(true)
    expect(paid({ status: "cancelled" })).toBe(false)
  })

  it("isMerchantOrderAccepted: anything paid, the accepted flag, or status accepted/processing and beyond", () => {
    expect(isMerchantOrderAccepted({ status: "accepted" })).toBe(true)
    expect(isMerchantOrderAccepted({ status: "processing" })).toBe(true)
    expect(isMerchantOrderAccepted({ status: "paid" })).toBe(true)
    expect(isMerchantOrderAccepted({ status: "pending", accepted: true })).toBe(
      true
    )
    expect(isMerchantOrderAccepted({ status: "pending" })).toBe(false)
    expect(isMerchantOrderAccepted({ status: "invoiced" })).toBe(false)
    expect(isMerchantOrderAccepted({ status: null })).toBe(false)
  })

  it("flow: prepaid when payment was seen with no merchant invoice; public zap modes are prepaid for the buyer", () => {
    expect(deriveOrderFlow({ status: "pending" })).toBe("invoice")
    expect(deriveOrderFlow({ status: "pending", paymentObserved: true })).toBe(
      "prepaid"
    )
    expect(
      deriveOrderFlow({
        status: "pending",
        paymentObserved: true,
        invoiceSent: true,
      })
    ).toBe("invoice")
    expect(deriveOrderFlow("paid")).toBe("prepaid")
    expect(orderFlowFromCheckoutMode("public_zap")).toBe("prepaid")
    expect(orderFlowFromCheckoutMode("anonymous_public_zap")).toBe("prepaid")
    expect(orderFlowFromCheckoutMode("public_zap_as_shopper")).toBe("prepaid")
    expect(orderFlowFromCheckoutMode("private_checkout")).toBe("invoice")
    expect(orderFlowFromCheckoutMode("pay_later")).toBe("invoice")
    expect(orderFlowFromCheckoutMode("external_wallet")).toBe("invoice")
    expect(orderFlowFromCheckoutMode(null)).toBe("invoice")
  })

  it("merchant actions by state", () => {
    const actions = (state: Parameters<typeof getMerchantOrderActions>[0]) =>
      getMerchantOrderActions(state).map((action) => action.action)
    expect(actions("pending")).toEqual(["cancel", "accept"])
    expect(actions(null)).toEqual(["cancel", "accept"])
    expect(actions("invoiced")).toEqual(["cancel", "accept"])
    // Accepted, no invoice yet, buyer inbox not known: only cancel.
    expect(actions("accepted")).toEqual(["cancel"])
    expect(actions({ status: "accepted", buyerReplyable: "unknown" })).toEqual([
      "cancel",
    ])
    // A replyable buyer may have paid already: confirming is offered before
    // any invoice (known issues batch 22); the invoice is a separate action.
    expect(actions({ status: "accepted", buyerReplyable: true })).toEqual([
      "cancel",
      "confirm_payment",
    ])
    expect(actions({ status: "accepted", invoiceSent: true })).toEqual([
      "cancel",
      "confirm_payment",
    ])
    expect(actions({ status: "accepted", buyerReplyable: false })).toEqual([
      "cancel",
      "confirm_payment",
    ])
    // Buyer evidence offers confirmation even before acceptance.
    expect(actions({ status: "pending", paymentObserved: true })).toEqual([
      "cancel",
      "confirm_payment",
    ])
    expect(actions("paid")).toEqual(["cancel", "record_shipment"])
    expect(actions({ status: "paid", requiresShipping: false })).toEqual([
      "cancel",
      "complete",
    ])
    expect(actions({ status: "shipped", paid: true })).toEqual(["complete"])
    // Triage 7: shipped without "paid" is not paid (was ["complete"]); the
    // merchant can confirm the payment (owner ruling 2026-11-24).
    expect(actions("shipped")).toEqual(["confirm_payment"])
    expect(actions({ status: "shipped", paymentObserved: true })).toEqual([
      "cancel",
      "confirm_payment",
    ])
    expect(actions({ status: "paid", shippingUpdated: true })).toEqual([
      "complete",
    ])
    expect(actions("complete")).toEqual([])
    expect(actions("delivered")).toEqual([])
    expect(actions("refund_requested")).toEqual([])
    expect(actions("cancelled")).toEqual([])
    expect(
      actions({
        status: "cancelled",
        cancellation: { eventId: hex("7"), resumeStatus: "accepted" },
      })
    ).toEqual(["reopen"])
    expect(actions("on_hold")).toEqual([])
  })

  it("PINNED: 'confirm payment' is offered on an accepted order with an invoice sent and no buyer evidence at all", () => {
    const actions = getMerchantOrderActions({
      status: "accepted",
      invoiceSent: true,
      paymentObserved: false,
    })
    expect(actions.at(-1)).toEqual({
      action: "confirm_payment",
      status: "paid",
      label: "Confirm payment received",
      kind: "primary",
    })
  })

  it("timeline: invoice flow is placed, accepted, payment, shipped, delivered; prepaid puts payment before acceptance", () => {
    const rows = (state: Parameters<typeof buildOrderStatusTimeline>[0]) =>
      buildOrderStatusTimeline(state).map((row) => `${row.key}:${row.status}`)
    expect(rows("pending")).toEqual([
      "placed:complete",
      "accepted:in_progress",
      "payment:waiting",
      "shipped:waiting",
      "delivered:waiting",
    ])
    expect(rows({ status: "accepted", invoiceSent: true })).toEqual([
      "placed:complete",
      "accepted:complete",
      "payment:in_progress",
      "shipped:waiting",
      "delivered:waiting",
    ])
    expect(rows({ status: "pending", paymentObserved: true })).toEqual([
      "placed:complete",
      "payment:in_progress",
      "accepted:waiting",
      "shipped:waiting",
      "delivered:waiting",
    ])
    expect(rows("paid")).toEqual([
      "placed:complete",
      "payment:complete",
      "accepted:complete",
      "shipped:in_progress",
      "delivered:waiting",
    ])
    expect(rows({ status: "paid", requiresShipping: false })).toEqual([
      "placed:complete",
      "payment:complete",
      "accepted:complete",
      "delivered:in_progress",
    ])
    expect(rows({ status: "complete", paid: true })).toEqual([
      "placed:complete",
      "payment:complete",
      "accepted:complete",
      "shipped:complete",
      "delivered:complete",
    ])
    // Triage 7: complete without "paid" leaves payment open (was complete).
    expect(rows("complete")).toEqual([
      "placed:complete",
      "accepted:complete",
      "payment:in_progress",
      "shipped:complete",
      "delivered:complete",
    ])
    // Cancellation stops the timeline at the first unfinished stage.
    expect(rows("cancelled")).toEqual(["placed:complete", "accepted:failed"])
    expect(rows({ status: "cancelled", paid: true })).toEqual([
      "placed:complete",
      "payment:complete",
      "accepted:complete",
      "shipped:failed",
    ])
    expect(rows("refund_requested")).toEqual([
      "placed:complete",
      "accepted:retry_needed",
    ])
  })
})
