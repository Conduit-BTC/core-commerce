/**
 * Known issues batch 4 (item 2): the seller's Orders page had no first-read
 * hold. Batch 1 gave the buyer's Orders page one: while the session's first
 * inbox read runs, or the inbox opens messages it just received, nothing is
 * missing yet, so no notice. The seller page derived its state without it, so
 * during the first read it said "Showing saved orders. Some recent order
 * updates may be missing.", or with no orders yet "Order updates couldn't be
 * loaded".
 *
 * Both pages now take their state from one hook, `useInboxOrdersReadState`.
 * It is rendered here on the server (no DOM in bun test), first render only,
 * with the seller's view of the inbox.
 */
import { describe, expect, it } from "bun:test"
import { createElement } from "react"
import { renderToString } from "react-dom/server"
import { parseOrderMessageRumorEvent } from "../src/internal"
import type { CommerceInboxSnapshot } from "../src/engine/messaging/commerce-inbox"
import { projectCommerceInbox } from "../src/engine/catalog/commerce"
import { deriveProtectedReadPresentationState } from "../src/engine/runtime/protected-read-state"
import { useInboxOrdersReadState } from "../src/react/useCommerceInbox"

const BUYER = "a".repeat(64)
const MERCHANT = "b".repeat(64)

/** The seller's inbox holding one order, or none. */
function sellerInbox(
  orders: number,
  diagnostics: Partial<CommerceInboxSnapshot["diagnostics"]>,
  pending = false
): CommerceInboxSnapshot {
  const orderId = crypto.randomUUID()
  const order = parseOrderMessageRumorEvent({
    id: "1".padStart(64, "0"),
    pubkey: BUYER,
    created_at: 1_700_000_000,
    content: JSON.stringify({
      id: orderId,
      merchantPubkey: MERCHANT,
      buyerPubkey: BUYER,
      items: [
        {
          productId: `30402:${MERCHANT}:mug`,
          quantity: 1,
          priceAtPurchase: 100,
          currency: "SATS",
          format: "digital",
        },
      ],
      subtotal: 100,
      currency: "SATS",
      createdAt: 1,
    }),
    tags: [
      ["p", MERCHANT],
      ["type", "order"],
      ["order", orderId],
    ],
  } as never)
  return {
    sourceRelays: [],
    decryptFailures: [],
    legacyDecryptFailures: [],
    directMessages: [],
    orderMessages: orders ? [order] : [],
    externalRecords: [],
    unreadIds: new Set(),
    pending,
    diagnostics: {
      states: {},
      transportStates: { nip17: {}, nip04: {} },
      sources: [],
      historyRanges: [],
      received: orders,
      observedAt: null,
      coverage: "unavailable",
      authentication: null,
      historyUnresolved: 0,
      outgoingPending: 0,
      legacyReceived: 0,
      clientSealMetadataAccepted: 0,
      storageUnavailable: false,
      ...diagnostics,
    },
  }
}

/** The seller Orders page's state for this inbox: before the fix, and now. */
function sellerOrdersState(snapshot: CommerceInboxSnapshot, error?: unknown) {
  const { data, meta } = projectCommerceInbox(snapshot, MERCHANT).merchant
  const input = {
    visibleCount: data.length,
    isPending: false,
    error: error ?? null,
    meta,
  }
  const Probe = () =>
    createElement(
      "output",
      null,
      useInboxOrdersReadState({
        ...input,
        principal: MERCHANT,
        signerConnected: true,
        snapshot,
      })
    )
  return {
    before: deriveProtectedReadPresentationState({ ...input, pending: false }),
    now: renderToString(createElement(Probe)).replace(/<\/?output>/g, ""),
  }
}

describe("the seller's Orders page while the inbox's first read runs", () => {
  it("no notice while the first read runs, with orders saved or none yet", () => {
    expect(sellerOrdersState(sellerInbox(1, {}))).toEqual({
      before: "cached",
      now: "pending",
    })
    expect(sellerOrdersState(sellerInbox(0, {}))).toEqual({
      before: "unavailable",
      now: "pending",
    })
  })

  it("a failed read still shows its notice; a finished read shows its result", () => {
    expect(
      sellerOrdersState(sellerInbox(1, {}), new Error("relay read failed")).now
    ).toBe("cached")
    const read = { observedAt: Date.now() }
    expect(
      sellerOrdersState(sellerInbox(1, { ...read, coverage: "complete" })).now
    ).toBe("complete")
    // A partial read shows the "may be missing" notice, as on the buyer page.
    expect(
      sellerOrdersState(sellerInbox(1, { ...read, coverage: "partial" })).now
    ).toBe("cached")
  })

  it("opening a message it just received, with no state settled yet: pending", () => {
    const opening = sellerInbox(
      1,
      {
        observedAt: Date.now(),
        coverage: "complete",
        states: { opened: 1, opening: 1 },
      },
      true
    )
    expect(sellerOrdersState(opening).now).toBe("pending")
  })
})
