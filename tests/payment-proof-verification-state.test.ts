/**
 * Triage 6: a buyer's payment proof is evidence only under a verification
 * state that means evidence ("buyer_evidence_received", "verified", or none,
 * which the schema reads as "buyer_evidence_received"). Any other state,
 * including one this client does not know, is not evidence.
 */
import { describe, expect, it } from "bun:test"
import {
  extractOrderSummary,
  getMerchantConversationState,
  hasPaymentProofEvidence,
  parseOrderMessageRumorEvent,
  type MerchantConversationSummary,
  type ParsedOrderMessage,
} from "../packages/core/src/internal"
import { invoiceFixture, realPreimages } from "./support/order-payment-fixture"

const buyer = "a".repeat(64)
const merchant = "b".repeat(64)
const invoice = invoiceFixture(61)
const preimage = realPreimages.get(invoice)!

let sequence = 0
function proof(body: Record<string, unknown>): ParsedOrderMessage {
  sequence += 1
  return parseOrderMessageRumorEvent({
    id: sequence.toString(16).padStart(64, "0"),
    pubkey: buyer,
    created_at: 1_700_000_000 + sequence,
    kind: 16,
    tags: [
      ["p", merchant],
      ["type", "payment_proof"],
      ["order", "order-1"],
    ],
    content: JSON.stringify({ amount: 100, currency: "SATS", ...body }),
  } as never)
}

const withPreimage = (state?: string) =>
  proof({ invoice, preimage, ...(state ? { verification: { state } } : {}) })
const withZapReceipt = (state?: string) =>
  proof({
    zapRequestId: "e".repeat(64),
    zapReceiptId: "f".repeat(64),
    ...(state ? { verification: { state } } : {}),
  })

function evidence(message: ParsedOrderMessage): boolean {
  if (message.type !== "payment_proof") throw new Error("not a proof")
  return hasPaymentProofEvidence(message.payload)
}

describe("the verification state of a payment proof", () => {
  it("an unknown state is not evidence, whatever the proof carries", () => {
    for (const state of ["wallet_seen", "VERIFIED", "settled"]) {
      expect(evidence(withPreimage(state))).toBe(false)
      expect(evidence(withZapReceipt(state))).toBe(false)
    }
  })

  it("'needs_merchant_verification' is a report for the merchant to check, not evidence", () => {
    expect(evidence(withPreimage("needs_merchant_verification"))).toBe(false)
    expect(evidence(withZapReceipt("needs_merchant_verification"))).toBe(false)
  })

  it("the states that mean evidence, and no state at all, still count", () => {
    for (const state of [undefined, "buyer_evidence_received", "verified"]) {
      expect(evidence(withPreimage(state))).toBe(true)
      expect(evidence(withZapReceipt(state))).toBe(true)
    }
  })

  it("an unknown state reaches neither the summary nor the merchant's queue as payment", () => {
    const order = parseOrderMessageRumorEvent({
      id: "0".repeat(63) + "1",
      pubkey: buyer,
      created_at: 1_700_000_000,
      kind: 16,
      tags: [
        ["p", merchant],
        ["type", "order"],
        ["order", "order-1"],
      ],
      content: JSON.stringify({
        id: "order-1",
        merchantPubkey: merchant,
        buyerPubkey: buyer,
        items: [
          {
            productId: `30402:${merchant}:widget`,
            quantity: 1,
            priceAtPurchase: 100,
            currency: "SATS",
          },
        ],
        subtotal: 100,
        currency: "SATS",
        createdAt: 1,
      }),
    } as never)
    const messages = [order, withPreimage("wallet_seen")]
    const summary = extractOrderSummary(messages, {
      buyerPubkey: buyer,
      merchantPubkey: merchant,
    })
    expect(summary.paymentProofReceived).toBe(false)
    expect(summary.paymentReportReceived).toBe(false)
    const state = getMerchantConversationState({
      orderId: "order-1",
      buyerPubkey: buyer,
      merchantPubkey: merchant,
      messages,
      status: null,
    } as unknown as MerchantConversationSummary)
    expect(state.paymentObserved).toBe(false)
  })
})
