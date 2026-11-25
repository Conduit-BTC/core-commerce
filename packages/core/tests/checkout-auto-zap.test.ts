/**
 * Known issues batch 14: the zap out armed in the cart HUD, as the checkout
 * hook `useCheckoutActions` takes it from `?intent=zap` and starts pay now.
 *
 * The hook is rendered with react-dom (`support/render-hook.ts`) over a
 * stand-in of the session and the offer it reads: a signed-in buyer, one
 * digital line, everything resolved and eligible. The router is the test:
 * `navigate` is recorded and the next render gets the search it asked for.
 * Pay now is recorded, never run.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { useRef, useState } from "react"
import {
  armHudZapIntent,
  getCartCommerceFingerprint,
  type CartItem,
  type HudZapAuthorization,
} from "../src/internal"
import { useCheckoutActions } from "../src/react/useCheckoutActions"
import type { CheckoutOffer } from "../src/react/useCheckoutOffer"
import type { CheckoutSession } from "../src/react/useCheckoutSession"
import { installHookWindow, renderHook } from "./support/render-hook"

const BUYER = "b".repeat(64)
const MERCHANT = "a".repeat(64)
const PURCHASE = JSON.stringify([MERCHANT, "delivery"])
const ITEMS: CartItem[] = [
  {
    productId: `30402:${MERCHANT}:ebook`,
    merchantPubkey: MERCHANT,
    title: "Ebook",
    price: 100,
    currency: "SATS",
    quantity: 1,
    format: "digital",
  } as CartItem,
]
const TOTAL_MSATS = 100_000
const SIGNER_LOST =
  "Signer recovery interrupted zap out. Review checkout and hold again after reconnecting."

let restoreWindow: () => void
beforeAll(() => {
  restoreWindow = installHookWindow()
})
afterAll(() => restoreWindow())

function arm(): HudZapAuthorization {
  const authorization = {
    merchantPubkey: MERCHANT,
    purchaseId: PURCHASE,
    buyerPubkey: BUYER,
    cartFingerprint: getCartCommerceFingerprint(ITEMS),
    totalMsats: TOTAL_MSATS,
    createdAt: Date.now(),
  }
  armHudZapIntent(authorization)
  return authorization
}

type Search = { merchant?: string; purchase?: string; intent?: "zap" }
type Props = {
  search: Search
  signerConnected?: boolean
  resolving?: boolean
}

/** The checkout screen's three hooks, with the session and offer stood in. */
function checkout() {
  const payments: Array<HudZapAuthorization | null | undefined> = []
  const navigations: Search[] = []
  const navigate = async (options: { search: Search }) => {
    navigations.push(options.search)
  }
  function useCheckout(props: Props) {
    const signerConnected = props.signerConnected ?? true
    const [autoZapAuthorization, setAutoZapAuthorization] =
      useState<HudZapAuthorization | null>(null)
    const [error, setError] = useState<string | null>(null)
    const session = {
      search: props.search,
      navigate,
      authGeneration: 1,
      authPending: props.resolving ?? false,
      signerConnected,
      signedBuyerPubkey: signerConnected ? BUYER : null,
      selectedMerchant: MERCHANT,
      selectedPurchase: {
        id: PURCHASE,
        merchantPubkey: MERCHANT,
        items: ITEMS,
      },
      wallets: { loading: false },
      wallet: { status: "pay-capable" },
      isGuestCheckout: false,
      orderFirstOffered: true,
      payNowOffered: true,
      error,
      setError,
      setStep: () => {},
      shippingErrors: [],
      autoZapAuthorization,
      setAutoZapAuthorization,
      autoZapStartedRef: useRef(false),
      autoZapAuthorizationGenerationRef: useRef<number | null>(null),
      paymentInFlightRef: useRef(false),
      // The hook writes its payNow here each render; the gate reads it.
      payNowRef: {
        get current() {
          return async (authorization?: HudZapAuthorization | null) => {
            payments.push(authorization)
          }
        },
        set current(_payNow) {},
      },
    }
    const offer = {
      checkoutItems: ITEMS,
      rawCheckoutItems: ITEMS,
      checkoutAvailability: { isChecking: false },
      merchantTrust: { profileEvidenceState: "available" },
      lnurlProbing: false,
      lnurlPayAvailable: true,
      lnurlAllowsNostr: true,
      selectedZapMode: "private_checkout",
      shippingOptionsIsFetching: false,
      shippingCheckoutState: "not_required",
      pricingRefreshState: "ready",
      pricingPreview: { status: "ok", totalMsats: TOTAL_MSATS },
      hasUnavailableCheckoutItems: false,
      fastEligible: true,
      directCheckoutEligible: true,
      firstFastUnavailableReason: null,
      pricingOnlyFastCheckoutBlocker: null,
    }
    useCheckoutActions(
      session as unknown as CheckoutSession,
      offer as unknown as CheckoutOffer
    )
    return { autoZapAuthorization, error }
  }
  return { useCheckout, payments, navigations }
}

describe("known issues 14: a zap out armed again on the same checkout", () => {
  it("each new ?intent=zap starts its own pay now once and leaves the URL (was: the second was ignored and stayed in the URL)", async () => {
    const { useCheckout, payments, navigations } = checkout()
    const first = arm()
    const view = await renderHook(useCheckout, {
      search: { merchant: MERCHANT, purchase: PURCHASE, intent: "zap" },
    })
    expect(payments).toEqual([first])
    expect(navigations).toEqual([{ merchant: MERCHANT, purchase: PURCHASE }])
    await view.rerender({ search: navigations[0]! })

    const second = arm()
    await view.rerender({
      search: { merchant: MERCHANT, purchase: PURCHASE, intent: "zap" },
    })
    expect(payments).toEqual([first, second])
    expect(navigations).toHaveLength(2)

    // The same intent again, with nothing newly armed: no second start.
    await view.rerender({
      search: { merchant: MERCHANT, purchase: PURCHASE, intent: "zap" },
    })
    await view.rerender({ search: navigations[0]! })
    expect(payments).toEqual([first, second])
    expect(view.result.autoZapAuthorization).toBeNull()
    await view.unmount()
  })

  it("a lost signer drops an armed zap out at once, even while checkout is still resolving (one check, in the gate)", async () => {
    const { useCheckout, payments } = checkout()
    arm()
    const search: Search = {
      merchant: MERCHANT,
      purchase: PURCHASE,
      intent: "zap",
    }
    const view = await renderHook(useCheckout, { search, resolving: true })
    expect(view.result.autoZapAuthorization).not.toBeNull()

    await view.rerender({ search, resolving: true, signerConnected: false })
    expect(view.result.autoZapAuthorization).toBeNull()
    expect(view.result.error).toBe(SIGNER_LOST)

    await view.rerender({ search })
    expect(payments).toEqual([])
    await view.unmount()
  })
})
