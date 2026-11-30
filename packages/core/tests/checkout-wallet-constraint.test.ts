/**
 * Known issues batch 22 (item 4): in the paid run the buyer picked a
 * connected wallet with 0 sats. Checkout offered only "Send order", with no
 * zap out and no word why. The wallet's constraint hides the pay-now
 * surface, and the notice explaining it ("Automatic wallet payment will be
 * skipped ... We'll send the order and show a Lightning invoice") lived on
 * that surface, so it could never show; nor did its promised fallback happen.
 *
 * Now the checkout's eligibility names the selected wallet's constraint
 * apart from that surface, the screen shows it beside the payment target
 * with an accurate sentence, and a button switches the target to the manual
 * invoice (nothing is sent). Guest checkout has no saved wallet: unchanged.
 */
import { describe, expect, it } from "bun:test"
import {
  createElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react"
import { renderToString } from "react-dom/server"
import {
  DEFAULT_CHECKOUT_SHIPPING,
  deriveCheckoutEligibility,
  getCheckoutZapVisibility,
  getKnownWalletPaymentConstraint,
  type CheckoutPaymentTarget,
} from "../src/internal"
import type { WalletPaymentConstraint } from "../src/protocol/checkout/wallet-readiness"
import { resolveCheckoutPaymentTarget } from "../src/engine/shop/checkout-payment-target"
import type { WalletDescriptor } from "../src/engine/wallet/index"
import { CheckoutWalletReadiness } from "../../../templates/shop/src/components/CheckoutWalletReadiness"

const WALLET = {
  id: "wallet-1",
  kind: "nwc",
  providerId: "nwc",
  label: "coinos",
  network: "mainnet",
  capabilities: ["pay_invoice"],
  status: "ready",
  defaultIntents: ["pay_invoice"],
  createdAt: 1,
  updatedAt: 1,
} as unknown as WalletDescriptor
const WALLET_TARGET: CheckoutPaymentTarget = {
  type: "wallet",
  walletId: WALLET.id,
  providerId: "nwc",
}
const MANUAL: CheckoutPaymentTarget = { type: "manual" }
const EMPTY_BALANCE = {
  status: "available",
  balanceMsats: 0,
  fetchedAt: 1,
  error: null,
} as const
const NO_BUDGET = {
  status: "unavailable",
  usedMsats: null,
  totalMsats: null,
  remainingMsats: null,
  renewsAt: null,
  renewalPeriod: null,
  fetchedAt: null,
  error: null,
} as const

/** A 21 sat digital order whose merchant can take a Lightning payment. */
function eligibility({
  target = WALLET_TARGET,
  guest = false,
}: { target?: CheckoutPaymentTarget; guest?: boolean } = {}) {
  const constraint = getKnownWalletPaymentConstraint({
    amountMsats: 21_000,
    balance: EMPTY_BALANCE,
    budget: NO_BUDGET,
    methods: ["pay_invoice", "get_balance"],
  })
  return deriveCheckoutEligibility({
    form: {
      shipping: DEFAULT_CHECKOUT_SHIPPING,
      note: "",
      isGuestCheckout: guest,
      isShippingCheckout: false,
      isAllDigital: true,
      guestContactRequirements: { requirePhone: false },
    },
    checkoutItems: [],
    shippingOptionsIsFetching: false,
    physicalItemsMissingShippingZone: false,
    shippingOptionsAvailable: true,
    paymentPathEnabled: true,
    selectedWallet: target.type === "wallet" && !guest ? WALLET : null,
    wallet: { connection: {}, status: "pay-capable" },
    walletPaymentConstraint: constraint,
    wallets: { loading: false },
    selectedPaymentTarget: target,
    selectedPaymentTargetIsStale: false,
    weblnAvailable: false,
    selectedZapMode: "private_checkout",
    zapVisibility: getCheckoutZapVisibility("private_checkout"),
    lnurlPayAvailable: true,
    lnurlAllowsNostr: false,
    lnurlPayMetadata: {
      minSendable: 1_000,
      maxSendable: 1_000_000,
    } as never,
    publicZapPolicy: { publicZapsAllowed: true } as never,
    pricingPreview: { status: "ok", totalMsats: 21_000 } as never,
    pricingPreviewIsStale: false,
    merchantLud16: "merchant@wallet.example",
    merchantTrust: { profileEvidenceState: "available" },
    checkoutShippingCost: { status: "not_required" } as never,
    payNowOffered: true,
  })
}

/** Every element in a rendered tree, depth first. */
function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Record<string, unknown>>(node)) return []
  return [node, ...elements(node.props.children as ReactNode)]
}

describe("a selected wallet that cannot pay the order", () => {
  it("hides pay now, and the checkout still names its constraint, with the manual invoice available", () => {
    const view = eligibility()
    expect(view.showFastCheckoutSurface).toBe(false)
    expect(view.selectedWalletConstraint?.code).toBe("insufficient_balance")
    expect(view.manualInvoiceAvailable).toBe(true)
  })

  it("is not named for a guest or another target", () => {
    expect(eligibility({ guest: true }).selectedWalletConstraint).toBeNull()
    expect(eligibility({ target: MANUAL }).selectedWalletConstraint).toBeNull()
  })

  it("renders the reason with the manual invoice switch, and no promise of a fallback", () => {
    const view = eligibility()
    const html = renderToString(
      createElement(CheckoutWalletReadiness, {
        balance: EMPTY_BALANCE,
        budget: NO_BUDGET,
        formatSats: (sats) => `${sats} sats`,
        constraint: view.selectedWalletConstraint,
        instead: "manual_invoice",
        onChooseTarget: () => {},
      })
    )
    expect(html).toContain("This wallet can&#x27;t pay this order")
    expect(html).toContain("0 sats available for a 21 sats order.")
    expect(html).toContain(
      "Top up the wallet, or pay the invoice from another wallet:"
    )
    expect(html).toContain("Show invoice for manual payment")
    expect(html).not.toContain("send the order and show")
  })

  it("says Send order is still available when order first is all that remains", () => {
    const html = renderToString(
      createElement(CheckoutWalletReadiness, {
        balance: EMPTY_BALANCE,
        budget: NO_BUDGET,
        formatSats: (sats) => `${sats} sats`,
        constraint: eligibility().selectedWalletConstraint,
        instead: "order_first",
        onChooseTarget: () => {},
      })
    )
    expect(html).toContain(
      "Top up the wallet to pay now. Send order is still available."
    )
    expect(html).not.toContain("Show invoice for manual payment")
  })

  it("its switch sets the manual invoice target, which checkout then offers to pay; nothing is sent", () => {
    const chosen: CheckoutPaymentTarget[] = []
    const tree = CheckoutWalletReadiness({
      balance: EMPTY_BALANCE,
      budget: NO_BUDGET,
      formatSats: (sats) => `${sats} sats`,
      constraint: eligibility()
        .selectedWalletConstraint as WalletPaymentConstraint,
      instead: "manual_invoice",
      onChooseTarget: (target) => chosen.push(target),
    })
    const button = elements(tree).find(
      (element) => element.props.children === "Show invoice for manual payment"
    )
    ;(button!.props.onClick as () => void)()
    expect(chosen).toEqual([MANUAL])

    // The screen keeps a chosen target over the ready wallet.
    expect(
      resolveCheckoutPaymentTarget({
        selection: chosen[0]!,
        eligibleWallets: [WALLET],
        readyWalletIds: new Set([WALLET.id]),
        weblnAvailable: false,
      })
    ).toEqual(MANUAL)
    const afterSwitch = eligibility({ target: MANUAL })
    expect(afterSwitch.manualInvoiceEligible).toBe(true)
    expect(afterSwitch.showFastCheckoutSurface).toBe(true)
  })
})
