/**
 * Owner ruling 2026-11-24: accept coinos's lookup_invoice reply, which sends
 * no usable amount. Seen live with a 21-sat merchant invoice paid from coinos.
 */
import { describe, expect, it } from "bun:test"
import { parseLookupInvoiceResult } from "../packages/core/src/wallets/nwc/nwc"

const INVOICE =
  "lnbc210n1p4s2s9ysp5vrdguqua8cam3r4pvhah3fdjcs7esaagwt4trej7an895w6rrkyqpp5h4dlzcp956q2se4rgkqqqj4r3lm630kh7uqn6dx9mv9qd37szjjqhp5cexf26tmtyc6l76a4rehy7njns902cgut9zw26s4l0typy4vqcjsxq9z0rgqcqpnrzjqw22kc09xj0dm65ew5h5r003vtn72eyzchdgjag66l0yhwdudfmuzr4335qq0fcqqgqqqqqqqqqqqeqq2q9qxpqysgqvyyp6tzuxl9de98e5k0e5nj4tl04k2g8vafyp2nnt9yw0cum34gqjdx3wcrlkrvwcff3xxe6jmpvpuw4az0smg77028lw42xwdh7lgcpac4e8n"

function reply(overrides: Record<string, unknown>) {
  return {
    type: "incoming",
    state: "settled",
    invoice: INVOICE,
    payment_hash: "ab".repeat(32),
    settled_at: 1_795_505_337,
    ...overrides,
  } as never
}

describe("NWC lookup_invoice replies from coinos", () => {
  it("a settled invoice with no amount takes the amount the invoice encodes", () => {
    expect(parseLookupInvoiceResult(reply({})).amountMsats).toBe(21_000)
  })

  it("an amount sent as text is read as a number", () => {
    expect(
      parseLookupInvoiceResult(reply({ amount: "21000" })).amountMsats
    ).toBe(21_000)
  })

  it("an unsettled invoice with no amount is still refused", () => {
    expect(() => parseLookupInvoiceResult(reply({ state: "pending" }))).toThrow(
      "missing amount"
    )
  })

  it("a numeric amount is used as sent", () => {
    expect(
      parseLookupInvoiceResult(reply({ amount: 20_000 })).amountMsats
    ).toBe(20_000)
  })
})
