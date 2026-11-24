import { describe, expect, it } from "bun:test"
import {
  extractOrderSummary,
  isExternalPaymentReportMessage,
  parseOrderMessageRumorEvent,
} from "../packages/core/src/internal"

/**
 * A wallet can report success without returning a usable preimage. The buyer
 * app then sends the invoice with no preimage and asks the merchant to verify.
 * The merchant side must treat that as a reported payment, or the merchant is
 * shown "send an invoice" for an order that is already paid.
 */
const buyer = "a".repeat(64)
const merchant = "b".repeat(64)

function proof(body: Record<string, unknown>) {
  return parseOrderMessageRumorEvent({
    id: "c".repeat(64),
    pubkey: buyer,
    created_at: 1_700_000_100,
    kind: 16,
    tags: [
      ["p", merchant],
      ["type", "payment_proof"],
      ["order", "order-1"],
      ["amount", "21"],
      ["currency", "SATS"],
      ["rail", "lightning"],
    ],
    content: JSON.stringify({
      version: 1,
      orderId: "order-1",
      rail: "lightning",
      action: "private_checkout",
      amount: 21,
      amountMsats: 21_000,
      currency: "SATS",
      invoice: "lnbc210n1example",
      source: "wallet",
      proofDeliveryStatus: "pending",
      note: "Payment for order order-1",
      ...body,
    }),
  })
}

describe("payment proof without a preimage", () => {
  it("counts as a reported payment when the buyer app asks the merchant to verify", () => {
    const message = proof({
      verification: { state: "needs_merchant_verification", checks: [] },
    })
    expect(isExternalPaymentReportMessage(message)).toBe(true)
    const summary = extractOrderSummary([message], {
      buyerPubkey: buyer,
      merchantPubkey: merchant,
    })
    expect(summary.paymentReportReceived).toBe(true)
    expect(summary.externalPaymentReportReceived).toBe(true)
    expect(summary.paymentProofReceived).toBe(false)
    expect(summary.paymentConfirmed).toBe(false)
  })

  it("does not count when verification failed or is disputed, or with no claim state", () => {
    for (const state of ["verification_failed", "disputed"]) {
      expect(
        isExternalPaymentReportMessage(
          proof({ verification: { state, checks: [] } })
        )
      ).toBe(false)
    }
    expect(
      isExternalPaymentReportMessage(
        proof({
          verification: { state: "buyer_evidence_received", checks: [] },
        })
      )
    ).toBe(false)
  })
})
