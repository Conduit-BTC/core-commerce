/**
 * Known issues batch 28 (owner's ruling 2026-12-01): checkout waited up to
 * about 9 s for the seller's inbox lookup inside the order publish, with
 * nothing on screen saying why. The lookup now starts when checkout opens
 * (`useSellerInboxLookup`, called by `useCheckoutOffer`), once per seller per
 * cache period; a send that still has to wait for it says so
 * (`findingSellerInbox`, shown as "Finding the seller's inbox…").
 *
 * The hook rendered with react-dom (`support/render-hook.ts`) over a lookup
 * the test answers. No relay.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createElement } from "react"
import type { InboxDeclarationResolution } from "../src/protocol/messaging/inbox-declaration-resolution"
import { useSellerInboxLookup } from "../src/react/useSellerInboxLookup"
import { getCheckoutSendStatus } from "../../../templates/shop/src/lib/checkout-steps"
import { installHookWindow, renderHook } from "./support/render-hook"

const MERCHANT = "b".repeat(64)
const BUYER = "c".repeat(64)

let restoreWindow: () => void
beforeAll(() => {
  restoreWindow = installHookWindow()
})
afterAll(() => restoreWindow())

/**
 * A seller inbox lookup that waits for the test to answer it. Its answer was
 * observed on relays `observedAgoMs` before it is given (core's lookup can
 * return a declaration it read earlier, still within its freshness).
 */
function heldLookup(observedAgoMs = 0) {
  const calls: Array<{ pubkey: string; requestingAccountPubkey: unknown }> = []
  let answer!: () => void
  const lookUp = ((
    pubkey: string,
    options: { requestingAccountPubkey?: unknown }
  ) => {
    calls.push({
      pubkey,
      requestingAccountPubkey: options.requestingAccountPubkey,
    })
    return new Promise<InboxDeclarationResolution>((resolve) => {
      answer = () =>
        resolve({
          pubkey,
          state: "declared",
          relayUrls: ["wss://inbox.example"],
          stale: false,
          fetchedAt: Date.now() - observedAgoMs,
        })
    })
  }) as unknown as NonNullable<
    Parameters<typeof useSellerInboxLookup>[0]["lookUp"]
  >
  return { calls, lookUp, answer: () => answer() }
}

async function openCheckout(
  client: QueryClient,
  lookUp: ReturnType<typeof heldLookup>["lookUp"]
) {
  return renderHook(
    () =>
      useSellerInboxLookup({
        merchantPubkey: MERCHANT,
        buyerPubkey: BUYER,
        relayScope: "scope-1",
        shouldContinue: () => true,
        lookUp,
      }),
    undefined,
    (probe) => createElement(QueryClientProvider, { client }, probe)
  )
}

describe("the seller's inbox lookup in checkout", () => {
  it("starts when checkout opens, before any send (was: only inside the publish)", async () => {
    const lookup = heldLookup()
    const client = new QueryClient()
    const view = await openCheckout(client, lookup.lookUp)

    expect(lookup.calls).toEqual([
      { pubkey: MERCHANT, requestingAccountPubkey: BUYER },
    ])
    expect(view.result.findingSellerInbox).toBe(false)
    await view.run(async () => lookup.answer())

    // Opening checkout again within the cache period looks nothing up.
    await view.unmount()
    const again = await openCheckout(client, lookup.lookUp)
    expect(lookup.calls).toHaveLength(1)
    await again.unmount()
    client.clear()
  })

  it('a send that waits for it says "Finding the seller\'s inbox…" until it answers', async () => {
    const lookup = heldLookup()
    const client = new QueryClient()
    const view = await openCheckout(client, lookup.lookUp)

    let waited = false
    let send!: Promise<void>
    await view.run(async () => {
      send = view.result.waitForSellerInbox().then(() => {
        waited = true
      })
    })
    expect(view.result.findingSellerInbox).toBe(true)
    expect(
      getCheckoutSendStatus({
        step: "sending",
        privateInboxSigning: false,
        findingSellerInbox: view.result.findingSellerInbox,
      })
    ).toBe("Finding the seller's inbox…")
    expect(waited).toBe(false)

    await view.run(async () => {
      lookup.answer()
      await send
    })
    expect(waited).toBe(true)
    expect(view.result.findingSellerInbox).toBe(false)
    // The send used the lookup started on open: one lookup in all.
    expect(lookup.calls).toHaveLength(1)

    // Answered already: a later send does not wait or say so.
    const rendered = view.history.length
    await view.run(() => view.result.waitForSellerInbox())
    expect(
      view.history.slice(rendered).some((render) => render.findingSellerInbox)
    ).toBe(false)
    await view.unmount()
    client.clear()
  })

  it("a result relays returned long ago is read again before the send, saying so, though it was cached here just now (was: aged from the caching, so the publish read it again unshown)", async () => {
    // Observed 6 minutes ago: past the 5-minute freshness core's lookup
    // applies, so the order publish would read the relays again.
    const lookup = heldLookup(6 * 60_000)
    const client = new QueryClient()
    const view = await openCheckout(client, lookup.lookUp)
    await view.run(async () => lookup.answer())
    expect(lookup.calls).toHaveLength(1)

    let send!: Promise<void>
    await view.run(async () => {
      send = view.result.waitForSellerInbox()
    })
    expect(view.result.findingSellerInbox).toBe(true)
    expect(lookup.calls).toHaveLength(2)
    await view.run(async () => {
      lookup.answer()
      await send
    })
    expect(view.result.findingSellerInbox).toBe(false)
    await view.unmount()
    client.clear()
  })

  it("the send status reads as before otherwise", () => {
    const status = (step: "signing" | "sending", privateInboxSigning = false) =>
      getCheckoutSendStatus({
        step,
        privateInboxSigning,
        findingSellerInbox: false,
      })
    expect(status("signing")).toBe(
      "Confirm the order in your signer. Checkout will continue after approval."
    )
    expect(status("sending")).toBe("Sending your order to the merchant…")
    expect(status("sending", true)).toBe(
      "Setting up private messaging so the merchant can reply to you. Approve the relay list in your signer."
    )
    expect(
      getCheckoutSendStatus({
        step: "shipping",
        privateInboxSigning: false,
        findingSellerInbox: false,
      })
    ).toBeNull()
  })
})
