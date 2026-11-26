/**
 * Known issues batch 19 (item 2): on a failed submit, checkout focuses the
 * first invalid delivery field by its input id, and those ids were written
 * in core (`useCheckoutActions`). A screen that renamed an input lost the
 * focus with no error. The screen now passes its ids; core keeps the field
 * order and today's ids for a field the screen leaves out.
 *
 * `useCheckoutActions` is rendered with react-dom (`support/render-hook.ts`)
 * over a stand-in session and offer whose delivery form has two invalid
 * fields, street before city. Send order stops at the field check, so
 * nothing is sent.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import type { CartItem } from "../src/internal"
import type { ShippingFieldKey } from "../src/protocol/checkout/checkout-validation"
import { useCheckoutActions } from "../src/react/useCheckoutActions"
import type { CheckoutOffer } from "../src/react/useCheckoutOffer"
import type { CheckoutSession } from "../src/react/useCheckoutSession"
import { installHookWindow, renderHook } from "./support/render-hook"

const MERCHANT = "a".repeat(64)
const ITEMS = [
  {
    productId: `30402:${MERCHANT}:mug`,
    merchantPubkey: MERCHANT,
    title: "Mug",
    price: 100,
    currency: "SATS",
    quantity: 1,
    format: "physical",
  } as CartItem,
]

const focused: string[] = []
const globals = globalThis as unknown as {
  window: Record<string, unknown>
  document?: unknown
}
const hadDocument = "document" in globalThis
let restoreWindow: () => void
beforeAll(() => {
  restoreWindow = installHookWindow()
  globals.window.requestAnimationFrame = (frame: () => void) => frame()
  globals.document = {
    getElementById: (id: string) => ({ focus: () => focused.push(id) }),
  }
})
afterAll(() => {
  restoreWindow()
  if (!hadDocument) delete globals.document
})

/** Presses Send order on a checkout whose street and city are invalid. */
async function sendWithInvalidFields(
  shippingFieldIds?: Partial<Record<ShippingFieldKey, string>>
) {
  focused.length = 0
  const errors: Array<string | null> = []
  const session = {
    search: {},
    navigate: async () => {},
    orderFirstOffered: true,
    selectedMerchant: MERCHANT,
    selectedPurchase: {
      id: "purchase",
      merchantPubkey: MERCHANT,
      items: ITEMS,
    },
    setError: (message: string | null) => errors.push(message),
    setShippingAttempted: () => {},
    setTouchedShippingFields: () => {},
    setShippingErrors: () => {},
    shippingErrors: [],
    paymentInFlightRef: { current: false },
    payNowRef: { current: null },
    wallets: { loading: false },
    wallet: { status: "pay-capable" },
  }
  const offer = {
    checkoutItems: ITEMS,
    rawCheckoutItems: ITEMS,
    checkoutAvailability: { isChecking: false },
    merchantTrust: { profileEvidenceState: "available" },
    requiresCheckoutDetailsStep: true,
    checkoutAvailabilityMessage: null,
    hasUnpricedCheckoutItems: false,
    liveShippingErrors: [
      { field: "street", message: "Enter a street address." },
      { field: "city", message: "Enter a city." },
    ],
    pricingPreview: { status: "pending" },
  }
  const view = await renderHook(
    () =>
      useCheckoutActions(
        session as unknown as CheckoutSession,
        offer as unknown as CheckoutOffer,
        shippingFieldIds ? { shippingFieldIds } : undefined
      ),
    undefined
  )
  await view.run(() => view.result.placeOrder())
  await view.unmount()
  return { focused: [...focused], errors }
}

describe("known issues 19: the first invalid delivery field gets focus", () => {
  it("by the screen's own input id (was: core's id, so a renamed input got no focus)", async () => {
    expect(
      await sendWithInvalidFields({
        street: "delivery-street",
        city: "delivery-city",
      })
    ).toEqual({
      focused: ["delivery-street"],
      errors: ["Fix the highlighted fields to continue."],
    })
  })

  it("a screen that passes no ids, or not that field's, gets today's id", async () => {
    expect((await sendWithInvalidFields()).focused).toEqual(["ship-street"])
    expect(
      (await sendWithInvalidFields({ city: "delivery-city" })).focused
    ).toEqual(["ship-street"])
  })
})
