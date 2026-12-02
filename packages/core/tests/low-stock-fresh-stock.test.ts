import { describe, expect, it } from "bun:test"
import { deriveMerchantCheckoutCapability } from "../src/protocol/cart/cart-readiness"
import { getCartItemStockForAvailability } from "../src/protocol/cart/cart-model"

// Devin's review of #92: the low-stock buffer must use the freshest stock
// checkout has read (a restock counts), and the cart HUD must not offer Zap
// out for a purchase the buffer sends to order first.
const item = {
  merchantPubkey: "a".repeat(64),
  productId: "mug",
  quantity: 2,
  stock: 3, // the cart's saved count: 3 - 2 = 1 left, under a buffer of 2
}
const ready = {
  readiness: "ready" as const,
  blockingMessage: null,
  listingTermsCurrent: true,
  shopperPresetReady: true,
  walletReady: true,
  itemPricesAvailable: true,
  shippingReady: true,
  lnurl: {
    status: "ready" as const,
    metadata: {
      payRequestUrl: "https://wallet.example/.well-known/lnurlp/shop",
      lnurl: "lnurl1example",
      callback: "https://wallet.example/callback",
      minSendable: 1_000,
      maxSendable: 1_000_000_000,
      tag: "payRequest",
      allowsNostr: true,
      metadata: '[["text/plain","Shop"]]',
    },
  },
  totalMsats: 100_000,
}

describe("the low-stock buffer and the cart HUD", () => {
  it("a purchase the buffer sends to order first is not a Zap out candidate", () => {
    const capability = deriveMerchantCheckoutCapability({
      ...ready,
      lowStock: { items: [item], buffer: 2 },
    })
    expect(capability.outcome).toBe("checkout_required")
    expect(capability.blockers).toContain("low_stock_order_first")
  })

  it("a restock read since the item was added counts: Zap out is offered again", () => {
    const fresh = {
      ...item,
      stock: getCartItemStockForAvailability(item, {
        stock: 10,
        refreshed: true,
      }),
    }
    const capability = deriveMerchantCheckoutCapability({
      ...ready,
      lowStock: { items: [fresh], buffer: 2 },
    })
    expect(capability.outcome).toBe("zap_candidate")
  })

  it("no buffer (or order first not offered) changes nothing", () => {
    expect(
      deriveMerchantCheckoutCapability({
        ...ready,
        lowStock: { items: [item], buffer: 0 },
      }).outcome
    ).toBe("zap_candidate")
  })
})
