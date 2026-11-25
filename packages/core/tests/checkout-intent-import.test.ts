/**
 * Known issues batch 18 (item 3): the checkout link import
 * (`useCheckoutIntentImport`) had no test. These cover its main paths: a
 * valid link imports once and opens checkout; an invalid, tampered or
 * unknown-version link is refused with its error and nothing is read or
 * installed; the same link opened again leaves the cart as it was.
 *
 * Rendered with react-dom (`support/render-hook.ts`). The link is captured
 * from the URL as the app does, the cart is the real repository on
 * in-memory IndexedDB (a fresh copy per page load), and the products are
 * the real preparation over a stand-in relay read of signed listings. The
 * router is the test: navigations are recorded.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test"
import { encodeProductNaddr } from "../src/engine/catalog/product-reference"
import { prepareCheckoutIntent } from "../src/engine/shop/checkout-intent-import"
import { captureCheckoutIntentFragment } from "../src/engine/shop/checkout-intent-stage"
import { getStagedCheckoutIntent } from "../src/platform-web/storage/checkout-intent-stage-store"
import { groupCartPurchases } from "../src/protocol/cart/cart-model"
import { pubkeyToNpub } from "../src/protocol/kernel/format"
import { useCheckoutIntentImportWith } from "../src/react/useCheckoutIntentImport"
import { cartRepositoryFixture } from "../../../tests/support/cart-repository-fixture"
import {
  merchant,
  signedListing,
  type SignedListing,
} from "../../../tests/support/signed-listing-fixture"
import { installHookWindow, renderHook } from "./support/render-hook"

const BUYER = "b".repeat(64)
const fixture = cartRepositoryFixture()
let restoreHookWindow: () => void
let mug: SignedListing

beforeAll(async () => {
  await fixture.install()
  restoreHookWindow = installHookWindow()
  mug = await signedListing({
    dTag: "mug",
    title: "Mug",
    price: 100,
    format: "digital",
    stock: 5,
  })
})
afterAll(async () => {
  restoreHookWindow()
  await fixture.uninstall()
})
beforeEach(() => fixture.seed([]))

/** A checkout link opened in the browser, captured as the app does. */
function openLink(fragment: string): void {
  Object.assign((globalThis as { window: object }).window, {
    location: { pathname: "/checkout", hash: fragment },
    history: { state: null, replaceState: () => {} },
  })
  captureCheckoutIntentFragment()
}

const buyLink = (quantity: number) =>
  `#buy=${encodeProductNaddr(mug.product.id)}&qty=${quantity}`

type Props = { authPending: boolean }

/** A page load: a fresh cart copy and the import, as the checkout route has it. */
async function loadCheckout(props: Props = { authPending: false }) {
  const cart = await fixture.openTab()
  const navigations: unknown[] = []
  let reads = 0
  let readGate: Promise<void> = Promise.resolve()
  const read: Parameters<typeof prepareCheckoutIntent>[2] = async (ids) => {
    reads += 1
    await readGate
    return {
      data: [mug].map((listing) => ({
        product: listing.product,
        eventId: listing.event.id,
        addressId: listing.product.id,
        dTag: "mug",
        eventCreatedAt: listing.event.created_at,
      })),
      diagnostics: ids.map((productId) => ({
        productId,
        addressId: mug.product.id,
        issue: null,
        coverage: { listing: "complete", deletion: "complete" },
      })),
      meta: { source: "commerce" },
    } as unknown as Awaited<ReturnType<NonNullable<typeof read>>>
  }
  const prepare: typeof prepareCheckoutIntent = (intent, options) =>
    prepareCheckoutIntent(intent, options, read)
  const hook = await renderHook(
    (current: Props) =>
      useCheckoutIntentImportWith({
        navigate: async (options) => {
          navigations.push(options)
        },
        cart: {
          hydrated: true,
          installCheckoutIntentPurchase: cart.installCheckoutIntentPurchase,
          latestCartRevision: () => cart.getCartRepositorySnapshot().revision,
        },
        session: { mode: "signed_in", pubkey: BUYER },
        authGeneration: 1,
        authPending: current.authPending,
        prepare,
      }),
    props
  )
  /** Lets the import run until it leaves "loading". */
  const settle = async () => {
    for (let turn = 0; turn < 200; turn += 1) {
      if (hook.result.state.status !== "loading") return
      await hook.run(() => new Promise((resolve) => setTimeout(resolve, 1)))
    }
    throw new Error("The import never settled")
  }
  return {
    hook,
    settle,
    navigations,
    reads: () => reads,
    holdReads(gate: Promise<void>) {
      readGate = gate
    },
    lines: () =>
      cart.getCartRepositorySnapshot().items.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
      })),
    purchaseId: () =>
      groupCartPurchases(cart.getCartRepositorySnapshot().items)[0]?.id,
  }
}

describe("the checkout link import", () => {
  it("a valid link imports once: the purchase is in the cart, checkout opens on it, and the link is used up", async () => {
    openLink(buyLink(2))
    const page = await loadCheckout()
    await page.settle()

    expect(page.hook.result.state).toEqual({ status: "idle" })
    expect(page.reads()).toBe(1)
    expect(page.lines()).toEqual([{ productId: mug.product.id, quantity: 2 }])
    expect(page.navigations).toEqual([
      {
        to: "/checkout",
        search: {
          merchant: pubkeyToNpub(merchant),
          purchase: page.purchaseId(),
        },
        replace: true,
      },
    ])
    expect(getStagedCheckoutIntent()).toBeNull()

    // A reload finds nothing left to import.
    await page.hook.unmount()
    const reload = await loadCheckout()
    expect(reload.hook.result.state).toEqual({ status: "idle" })
    expect(reload.reads()).toBe(0)
    expect(reload.navigations).toEqual([])
    await reload.hook.unmount()
  })

  it("starts once while the session settles, and not again when it changes during the import", async () => {
    openLink(buyLink(1))
    const page = await loadCheckout({ authPending: true })
    expect(page.hook.result.state).toEqual({ status: "loading" })
    expect(page.reads()).toBe(0)

    let releaseRead!: () => void
    page.holdReads(new Promise((resolve) => (releaseRead = resolve)))
    await page.hook.rerender({ authPending: false })
    expect(page.reads()).toBe(1)
    // The signer settles again while the products are being read.
    await page.hook.rerender({ authPending: true })
    await page.hook.rerender({ authPending: false })
    releaseRead()
    await page.settle()

    expect(page.hook.result.state).toEqual({ status: "idle" })
    expect(page.reads()).toBe(1)
    expect(page.navigations).toHaveLength(1)
    expect(page.lines()).toEqual([{ productId: mug.product.id, quantity: 1 }])
    await page.hook.unmount()
  })

  it("the same link opened again leaves the cart as it is and opens checkout on the same purchase", async () => {
    openLink(buyLink(2))
    const first = await loadCheckout()
    await first.settle()
    await first.hook.unmount()

    openLink(buyLink(2))
    const again = await loadCheckout()
    await again.settle()

    expect(again.hook.result.state).toEqual({ status: "idle" })
    expect(again.lines()).toEqual([{ productId: mug.product.id, quantity: 2 }])
    expect(again.navigations).toEqual(first.navigations)
    expect((await fixture.stored())?.revision).toBe(2)
    await again.hook.unmount()
  })

  it("a link that cannot be read is refused with its error; nothing is read, installed or opened", async () => {
    const valid = encodeProductNaddr(mug.product.id)
    // One character of the product reference changed: its checksum fails.
    const tampered = `${valid.slice(0, -1)}${valid.endsWith("q") ? "p" : "q"}`
    const newerVersion = `#cart=${encodeURIComponent(
      JSON.stringify({ v: 2, items: [{ product: valid, quantity: 1 }] })
    )}`
    for (const [fragment, error] of [
      [`#buy=${tampered}`, "invalid_intent"],
      ["#buy=not-a-product", "invalid_intent"],
      [newerVersion, "unsupported_version"],
    ] as const) {
      openLink(fragment)
      const page = await loadCheckout()
      await page.settle()
      expect(page.hook.result.state).toEqual({ status: "error", error })
      expect(page.reads()).toBe(0)
      expect(page.lines()).toEqual([])
      expect(page.navigations).toEqual([])
      await page.hook.unmount()
    }
  })

  it("a link asking for more than the listing has in stock is refused after the read; the cart is untouched", async () => {
    openLink(buyLink(9))
    const page = await loadCheckout()
    await page.settle()

    expect(page.hook.result.state).toEqual({
      status: "error",
      error: "product_unavailable",
    })
    expect(page.reads()).toBe(1)
    expect(page.lines()).toEqual([])
    expect(page.navigations).toEqual([])
    await page.hook.unmount()
  })
})
