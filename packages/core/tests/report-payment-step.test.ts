/**
 * Known issues batch 22: in the paid run the owner nearly missed "Report
 * payment to merchant", an outline button under a full-width green Cash App
 * button and the other wallet buttons. The panel now reads as two steps when
 * the report is offered, the report step drawn in the theme's warning colour
 * with a "Not done yet" badge, and the payment options are compact.
 *
 * The shop's external-wallet panel is rendered on the server (no DOM in bun
 * test) with an unexpired manual invoice.
 */
import { describe, expect, it } from "bun:test"
import { createElement } from "react"
import { renderToString } from "react-dom/server"
import type { OrderViewModel } from "../src/internal"
import { ExternalWalletPanel } from "../../../templates/shop/src/components/ExternalWalletPanel"
import {
  BrandProvider,
  NEUTRAL_UI_BRAND,
  type UiBrand,
} from "../../ui/src/brand"
import { makeSignedBolt11Fixture } from "../../../tests/support/signed-bolt11-fixture"

const invoice = makeSignedBolt11Fixture({
  hrp: "lnbc1000n",
  createdAt: Math.floor(Date.now() / 1_000),
})

// A store whose brand offers the Cash App link, as Conduit's does (the
// neutral brand offers none).
const cashAppBrand: UiBrand = {
  ...NEUTRAL_UI_BRAND,
  externalWalletLinks: ["cash-app"],
}

function renderPanel(onMarkPaid?: () => void): string {
  const panel = createElement(ExternalWalletPanel, {
    vm: {
      invoice,
      totalSats: 100,
      checkoutMode: "private_checkout",
      paymentStatus: "manual_required",
      merchantInvoiceAction: null,
      publicZapSigner: null,
    } as unknown as OrderViewModel,
    onMarkPaid,
    onBeforeInvoiceUse: () => true,
    onPrepareMerchantInvoice: async () => {},
    preparationScope: "order-1",
    merchantInvoicePrepared: true,
    boundMerchantInvoiceExpiresAt: null,
    busy: false,
    guestSession: false,
    autoDetectReceipt: false,
    pricing: {
      preference: { currency: "BITCOIN", bitcoinUnit: "sats" },
      quote: null,
    },
  })
  return renderToString(
    createElement(BrandProvider, { brand: cashAppBrand, children: panel })
  )
}

/** The class list of the button whose text is exactly `label`. */
function buttonClass(html: string, label: string): string | null {
  const match = new RegExp(
    `<button[^>]*class="([^"]*)"[^>]*>${label}</button>`
  ).exec(html)
  return match ? match[1]! : null
}

describe("the buyer's report-payment step", () => {
  it("is step 2, in the warning colour with a 'Not done yet' badge, when the report is offered", () => {
    const html = renderPanel(() => {})
    expect(html).toContain("1. Pay the invoice")
    expect(html).toContain("2. Tell the merchant you paid")
    expect(html).toContain("Not done yet")
    expect(html).toContain("The merchant still verifies settlement.")
    const report = buttonClass(html, "Report payment to merchant")
    expect(report).not.toBeNull()
    expect(report!.split(" ")).toEqual(
      expect.arrayContaining(["bg-warning", "text-[var(--brand-ink)]"])
    )
    // The badge's pulse stops when the viewer asks for reduced motion.
    expect(html).toMatch(/animate-ping[^"]*motion-reduce:animate-none/)
  })

  it("is absent, and the panel keeps its single heading, when no report is offered", () => {
    const html = renderPanel()
    expect(html).toContain("Pay with an external wallet")
    expect(html).not.toContain("Tell the merchant you paid")
    expect(html).not.toContain("Not done yet")
    expect(html).not.toContain("Report payment to merchant")
    expect(html).not.toContain("bg-warning")
  })

  it("shows the payment options as compact outline buttons, Cash App no longer filled green", () => {
    const html = renderPanel(() => {})
    expect(html).toContain("Pay with Cash App")
    expect(html).not.toContain("bg-[var(--cash-app-green)]")
    expect(html).not.toContain("h-12")
    const cashApp = /<a [^>]*href="[^"]*cash\.app[^>]*>/.exec(html)?.[0]
    expect(cashApp).toBeDefined()
    expect(cashApp).toContain("sm:min-h-8")
    expect(cashApp).toContain("border-[var(--border)]")
  })
})
