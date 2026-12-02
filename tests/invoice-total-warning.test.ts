/**
 * Known issues batch 33 (owner decision C, display only): the seller's
 * invoice form warns when the amount differs from the order total, and the
 * seller may still send it. The warning says the buyer's app will refuse
 * such an invoice; the buyer's app checks every merchant invoice against the
 * saved order's `totalMsats` (`deriveMerchantInvoiceAction`, the invoice
 * binding and payment), which checkout saves as the order's sats total.
 */
import { describe, expect, it } from "bun:test"
import { getInvoiceTotalMismatchWarning } from "../packages/core/src/protocol/orders/order-price-binding"
import { validateLightningInvoiceForPaymentOnNetwork } from "../packages/core/src/protocol/checkout/lightning-invoice"
import { makeSignedBolt11Fixture } from "./support/signed-bolt11-fixture"

const order = { subtotal: 4_300, currency: "SATS" }

describe("the seller's invoice amount against the order total", () => {
  it("warns when the amount differs, naming the total", () => {
    expect(getInvoiceTotalMismatchWarning(order, 4_500)).toBe(
      "This differs from the order total (4,300 sats). The buyer's app will refuse an invoice for a different amount."
    )
  })

  it("says nothing for the exact total, no amount, or an order not in sats", () => {
    expect(getInvoiceTotalMismatchWarning(order, 4_300)).toBeNull()
    expect(getInvoiceTotalMismatchWarning(order, null)).toBeNull()
    expect(
      getInvoiceTotalMismatchWarning({ subtotal: 43, currency: "USD" }, 4_500)
    ).toBeNull()
  })

  it("is true: the buyer's check refuses an invoice for another amount and takes the exact one", () => {
    const createdAt = 1_800_000_000
    const check = (hrp: string) =>
      validateLightningInvoiceForPaymentOnNetwork({
        invoice: makeSignedBolt11Fixture({ hrp, createdAt }),
        expectedAmountMsats: order.subtotal * 1_000,
        lightningNetwork: "mainnet",
        nowSeconds: createdAt,
      })
    expect(check("lnbc45u")).toMatchObject({
      ok: false,
      reason: "The invoice amount does not match this order total.",
    })
    expect(check("lnbc43u").ok).toBe(true)
  })
})
