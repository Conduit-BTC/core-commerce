/**
 * Known issues batch 14: checkout's saved-order recovery lookup
 * (`useCheckoutOrderRecovery`, called by `useCheckoutSession`) ran again on
 * every cart change, scanning every saved order of a signed-in buyer, and
 * held sending ("checks saved order recovery") each time. It now runs when
 * something it reads changes: the buyer, the purchase, or the purchase's
 * lines.
 *
 * Rendered with react-dom (`support/render-hook.ts`). The lookup is the real
 * one over in-memory IndexedDB and Web Storage; each lookup reads the
 * remembered checkout attempts once, which is what the test counts.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import type {
  CartItem,
  CartPurchaseGroup,
} from "../src/protocol/cart/cart-model"
import { useCheckoutOrderRecovery } from "../src/react/useCheckoutOrderRecovery"
import {
  fixture,
  installOrderPaymentTestDb,
} from "../../../tests/support/order-payment-fixture"
import { installHookWindow, renderHook } from "./support/render-hook"

installOrderPaymentTestDb()

const BUYER = "c".repeat(64)
const MERCHANT = "a".repeat(64)
const PURCHASE = JSON.stringify([MERCHANT, "delivery"])
const PRODUCT = `30402:${MERCHANT}:ebook`
const ATTEMPTS_KEY = "conduit:checkout-order-attempts:v1"

let attemptReads = 0
function memoryStorage(): Storage {
  const values = new Map<string, string>()
  return {
    get length() {
      return values.size
    },
    clear: () => values.clear(),
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => {
      if (key === ATTEMPTS_KEY) attemptReads += 1
      return values.get(key) ?? null
    },
    removeItem: (key) => void values.delete(key),
    setItem: (key, value) => void values.set(key, String(value)),
  }
}

let restoreWindow: () => void
beforeAll(() => {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: { localStorage: memoryStorage(), sessionStorage: memoryStorage() },
  })
  const restoreHookWindow = installHookWindow()
  restoreWindow = () => {
    restoreHookWindow()
    Reflect.deleteProperty(globalThis, "window")
  }
})
afterAll(() => restoreWindow())

/** The purchase as the cart groups it; every call builds new objects. */
function purchase(quantity: number, title = "Ebook"): CartPurchaseGroup {
  const line = {
    productId: PRODUCT,
    merchantPubkey: MERCHANT,
    title,
    price: 100,
    currency: "SATS",
    quantity,
    format: "digital",
  } as CartItem
  return {
    id: PURCHASE,
    merchantPubkey: MERCHANT,
    items: [line],
    totalItems: quantity,
    merchantAddedAt: 0,
  } as CartPurchaseGroup
}

function checkout() {
  const navigations: unknown[] = []
  const errors: Array<string | null> = []
  const authGenerationRef = { current: 1 }
  const paymentInFlightRef = { current: false }
  const navigate = async (options: unknown) => {
    navigations.push(options)
  }
  const setError = (message: string | null) => {
    errors.push(message)
  }
  const useRecovery = (selectedPurchase: CartPurchaseGroup) =>
    useCheckoutOrderRecovery({
      cartHydrated: true,
      authPending: false,
      accountPubkey: BUYER,
      isGuestCheckout: false,
      authGeneration: 1,
      authGenerationRef,
      paymentInFlightRef,
      search: { merchant: MERCHANT, purchase: PURCHASE },
      selectedPurchase,
      navigate,
      setError,
    })
  return { useRecovery, navigations, errors }
}

/** Lets the lookup finish: IndexedDB answers on later turns. */
async function settle(view: {
  run(work: () => Promise<unknown>): Promise<void>
}) {
  for (let turn = 0; turn < 10; turn += 1) {
    await view.run(() => new Promise((resolve) => setTimeout(resolve, 5)))
  }
}

describe("known issues 14: the saved-order recovery lookup", () => {
  it("a cart change that leaves the purchase's lines as they were neither looks again nor holds sending (was: every cart change did both)", async () => {
    const { useRecovery, navigations } = checkout()
    const view = await renderHook(useRecovery, purchase(1))
    await settle(view)
    expect(view.result).toEqual({
      checkoutRecoveryIsChecking: false,
      checkoutRecoveryBlockingMessage: null,
    })
    const readsBefore = attemptReads
    const rendersBefore = view.history.length

    // Another line's change, or a new price: new cart objects, same lines.
    await view.rerender(purchase(1, "Ebook, second edition"))
    await settle(view)

    expect(attemptReads).toBe(readsBefore)
    expect(
      view.history
        .slice(rendersBefore)
        .every((render) => !render.checkoutRecoveryIsChecking)
    ).toBe(true)
    expect(navigations).toEqual([])
    await view.unmount()
  })

  it("a change to the purchase's lines looks again and finds the saved order for them", async () => {
    await fixture({
      lifecycle: {
        buyerPubkey: BUYER,
        merchantPubkey: MERCHANT,
        items: [
          {
            productId: PRODUCT,
            quantity: 2,
            priceAtPurchase: 100,
            currency: "SATS",
          },
        ],
        checkoutRecoveryPending: true,
        orderRelayDelivery: {
          expiresAt: Date.now() + 60_000,
        } as never,
      },
    })
    const { useRecovery, navigations } = checkout()
    const view = await renderHook(useRecovery, purchase(1))
    await settle(view)
    expect(view.result.checkoutRecoveryBlockingMessage).toBeNull()
    const readsBefore = attemptReads

    await view.rerender(purchase(2))
    expect(view.result.checkoutRecoveryIsChecking).toBe(true)
    await settle(view)

    expect(attemptReads).toBe(readsBefore + 1)
    expect(view.result).toEqual({
      checkoutRecoveryIsChecking: false,
      checkoutRecoveryBlockingMessage:
        "A saved order must be continued in Orders before creating another order.",
    })
    expect(navigations).toHaveLength(1)
    await view.unmount()
  })
})
