/**
 * What some seller-app surfaces say (2026-11-25 paid-run findings): the
 * header's account name for a seller with no profile yet
 * (`templates/sell/src/components/MerchantHeader.tsx`), the dashboard's
 * order cards (`templates/sell/src/lib/order-phase.ts`), the Orders
 * page's "Awaiting invoice" card (`useMerchantOrders`), and why the invoice
 * panel offers no new invoice (`templates/sell/src/lib/order-action-view.ts`).
 */
import { describe, expect, it } from "bun:test"
import {
  parseOrderMessageRumorEvent,
  type ParsedOrderMessage,
} from "../packages/core/src/internal"
import { formatNpub } from "../packages/core/src/protocol/kernel/format"
import { isMerchantConversationAwaitingInvoice } from "../packages/core/src/protocol/orders/merchant-order-phase"
import { buildMerchantConversationSummaries } from "../packages/core/src/protocol/orders/order-conversation-projections"
import { getMerchantAccountName } from "../templates/sell/src/components/MerchantHeader"
import { getSentInvoiceBlockedNotice } from "../templates/sell/src/lib/order-action-view"
import { getDashboardOrderCounts } from "../templates/sell/src/lib/order-phase"

const buyer = "b".repeat(64)
const merchant = "a".repeat(64)

describe("the seller header's account name", () => {
  it("is the short npub once the profile read settled with nothing, a loader label until then, and the profile name when there is one", () => {
    // What useProfile returns for an account with no profile: a bare
    // placeholder, which stays a placeholder after the read settles.
    const noProfile = { data: { pubkey: merchant }, isPlaceholderData: true }
    expect(
      getMerchantAccountName({ ...noProfile, lookupSettled: false }, merchant)
    ).toBe("Loading profile")
    expect(
      getMerchantAccountName({ ...noProfile, lookupSettled: true }, merchant)
    ).toBe(formatNpub(merchant, 6))
    expect(
      getMerchantAccountName(
        {
          data: { pubkey: merchant, name: "Corner shop" },
          lookupSettled: true,
        },
        merchant
      )
    ).toBe("Corner shop")
  })
})

let sequence = 0
function message(
  from: string,
  to: string,
  orderId: string,
  type: string,
  content: Record<string, unknown>,
  tags: string[][] = []
): ParsedOrderMessage {
  sequence += 1
  return parseOrderMessageRumorEvent({
    id: sequence.toString(16).padStart(64, "0"),
    pubkey: from,
    created_at: 1_700_000_000 + sequence,
    content: JSON.stringify(content),
    tags: [["p", to], ["type", type], ["order", orderId], ...tags],
  } as never)
}
const placed = (orderId: string) =>
  message(buyer, merchant, orderId, "order", {
    id: orderId,
    merchantPubkey: merchant,
    buyerPubkey: buyer,
    items: [
      {
        productId: `30402:${merchant}:widget`,
        quantity: 1,
        priceAtPurchase: 100,
        currency: "SATS",
        format: "physical",
      },
    ],
    subtotal: 100,
    currency: "SATS",
    createdAt: 1,
  })
const status = (orderId: string, value: string) =>
  message(merchant, buyer, orderId, "status_update", { status: value }, [
    ["status", value],
  ])

describe("the seller dashboard's order cards", () => {
  it("with no orders: open orders is 0 and says there are no orders yet", () => {
    expect(getDashboardOrderCounts([])).toEqual({
      open: 0,
      verifyPayment: 0,
      paidFulfill: 0,
      emptyNote: "No orders yet",
    })
  })

  it("counts every order the Orders screen lists that is not closed", () => {
    const conversations = buildMerchantConversationSummaries(
      [
        placed("new"),
        placed("paid"),
        status("paid", "accepted"),
        status("paid", "paid"),
        placed("cancelled"),
        status("cancelled", "cancelled"),
      ],
      merchant
    )
    expect(conversations).toHaveLength(3)
    expect(getDashboardOrderCounts(conversations)).toEqual({
      open: 2,
      verifyPayment: 0,
      paidFulfill: 1,
      emptyNote: null,
    })
  })
})

describe("the Orders page's Awaiting invoice card", () => {
  it("counts only open, unpaid orders with no invoice, not closed or shipped ones", () => {
    const conversations = buildMerchantConversationSummaries(
      [
        placed("new"),
        placed("accepted"),
        status("accepted", "accepted"),
        placed("cancelled"),
        status("cancelled", "cancelled"),
        placed("complete"),
        status("complete", "complete"),
        placed("delivered"),
        status("delivered", "delivered"),
        placed("shipped"),
        status("shipped", "shipped"),
      ],
      merchant
    )
    expect(conversations).toHaveLength(6)
    expect(
      conversations
        .filter(isMerchantConversationAwaitingInvoice)
        .map((conversation) => conversation.orderId)
        .sort()
    ).toEqual(["accepted", "new"])
  })
})

// Owner decision D1 (2026-12-02): the seller is told why no new invoice can
// be made and when one can.
describe("the Orders invoice panel while a sent invoice can still be paid", () => {
  it("says until when, and to resend it here or from the device that made it, or to wait", () => {
    const until = Date.UTC(2026, 11, 2, 14, 5)
    const at = (ms: number) => new Date(ms).toISOString()
    expect(getSentInvoiceBlockedNotice(until, true, at)).toBe(
      `An invoice was sent and can still be paid until ${at(until)}. Resend it, or wait until it expires to make a new one.`
    )
    expect(getSentInvoiceBlockedNotice(until, false, at)).toBe(
      `An invoice was sent and can still be paid until ${at(until)}. Resend it from the device that made it, or wait until it expires to make a new one.`
    )
    // The default names the time, and the day too when it is not today.
    expect(getSentInvoiceBlockedNotice(Date.now() + 60_000, true)).toContain(
      "can still be paid until "
    )
  })
})
