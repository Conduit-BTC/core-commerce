/**
 * Money-path batch 37 (area 1): the seller's order message as the app builds
 * it. The builder (`buildMerchantOrderRumor` in
 * engine/merchant/merchant-order-publish.ts) is private; the seller scenario
 * tests rebuild its rumor instead of calling it. Here the real publisher runs
 * it, and each message is read from the gift wrap the buyer receives on the
 * in-process relay network (`support/order-publish-world.ts`), opened with
 * the buyer's key.
 *
 * Where the app has an exported input builder, it is used: the invoice
 * module (`createMerchantInvoiceModule`, its `toPublishInput`), paid by hand
 * (`publishMerchantPaymentConfirmation`) and paid from the wallet check
 * (`publishMerchantWalletPaymentConfirmation`). Accepted, shipped, cancelled
 * and the shipping update are assembled inside the order actions
 * (engine/merchant/fulfilment/order-actions.ts, `advanceMerchantOrderStatus`
 * and `sendMerchantShippingUpdate`); their inputs are copied from there.
 *
 * The seller app's NIP-89 identity is configured for this file, so the
 * `client` label is present as in a deployed app.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { getEventHash } from "nostr-tools"
import { config } from "../packages/core/src/config"
import {
  createMerchantInvoiceModule,
  parseOrderMessageRumorEvent,
  type PublishMerchantOrderMessageInput,
} from "../packages/core/src/internal"
import { publishMerchantOrderMessage } from "../packages/core/src/engine/merchant/merchant-order-publish"
import { publishMerchantPaymentConfirmation } from "../packages/core/src/engine/merchant/order-payment-release"
import { publishMerchantWalletPaymentConfirmation } from "../packages/core/src/engine/merchant/merchant-payment-verification"
import { buildConduitClientTag } from "../packages/core/src/engine/runtime/nip89-app-identity"
import { MemoryStore } from "./support/merchant-invoice-fixture"
import { invoiceFixture } from "./support/order-payment-fixture"
import {
  buyer,
  installOrderPublishWorld,
  merchant,
  openGiftWrap,
  signIn,
} from "./support/order-publish-world"

const world = installOrderPublishWorld()

const nip89 = {
  nip89MerchantPubkey: config.nip89MerchantPubkey,
  nip89MerchantDTag: config.nip89MerchantDTag,
  nip89RelayHint: config.nip89RelayHint,
}
let CLIENT: string[]
beforeAll(() => {
  Object.assign(config, {
    nip89MerchantPubkey: "d".repeat(64),
    nip89MerchantDTag: "seller-app-fixture",
    nip89RelayHint: "wss://hint.seller-fixture.net",
  })
  CLIENT = buildConduitClientTag("merchant")!
})
afterAll(() => {
  Object.assign(config, nip89)
})

/** What the app passes for every order action from the Orders screen. */
const fromScreen = {
  merchantPubkey: merchant.pubkey,
  buyerPubkey: buyer.pubkey,
  delivery: "buyer_and_self" as const,
  signerInteraction: "external" as const,
  authenticatedPubkey: merchant.pubkey,
  shouldContinue: () => true,
}

/** The one rumor the buyer received, opened from its gift wrap. */
function received() {
  const wraps = world
    .net()
    .writes.filter(
      (write) =>
        write.event.kind === 1059 &&
        write.event.tags.some(
          (tag) => tag[0] === "p" && tag[1] === buyer.pubkey
        )
    )
  const ids = new Set(wraps.map((write) => write.event.id))
  expect(ids.size).toBe(1)
  return openGiftWrap(wraps[0]!.event, buyer).rumor
}

/** The message's content, with the builder's own `createdAt` checked and removed. */
function contentOf(rumor: ReturnType<typeof received>) {
  const content = JSON.parse(rumor.content) as Record<string, unknown>
  expect(Number.isSafeInteger(content.createdAt)).toBe(true)
  expect(rumor.created_at).toBe(
    Math.floor((content.createdAt as number) / 1000)
  )
  delete content.createdAt
  return content
}

function expectWellFormed(rumor: ReturnType<typeof received>) {
  expect(rumor.kind).toBe(16)
  expect(rumor.pubkey).toBe(merchant.pubkey)
  expect(rumor.sig).toBeUndefined()
  expect(rumor.id).toBe(getEventHash(rumor))
}

describe("the seller's order message as the app builds it", () => {
  it("accepted: status tag, client label, and the acceptance time as its timestamp", async () => {
    signIn(merchant)
    const acceptedAt = Date.now() - 5_000
    // order-actions.ts advanceMerchantOrderStatus, nextStatus "accepted".
    await publishMerchantOrderMessage({
      ...fromScreen,
      orderId: "order-accepted",
      type: "status_update",
      tags: [["status", "accepted"]],
      payload: { status: "accepted" },
      inventoryAcceptanceAt: acceptedAt,
    })
    const rumor = received()
    expectWellFormed(rumor)
    expect(rumor.tags).toEqual([
      ["p", buyer.pubkey],
      ["type", "status_update"],
      ["order", "order-accepted"],
      ["status", "accepted"],
      CLIENT,
    ])
    expect(JSON.parse(rumor.content)).toEqual({
      status: "accepted",
      orderId: "order-accepted",
      merchantPubkey: merchant.pubkey,
      buyerPubkey: buyer.pubkey,
      createdAt: acceptedAt,
    })
    expect(rumor.created_at).toBe(Math.floor(acceptedAt / 1000))
    expect(parseOrderMessageRumorEvent(rumor as never).payload).toMatchObject({
      status: "accepted",
    })
  })

  it("an acceptance time on anything but an accepted status is refused before signing", async () => {
    signIn(merchant)
    const error = await publishMerchantOrderMessage({
      ...fromScreen,
      orderId: "order-not-accepted",
      type: "status_update",
      tags: [["status", "shipped"]],
      payload: { status: "shipped" },
      inventoryAcceptanceAt: Date.now(),
    }).then(
      () => "published",
      (cause: Error) => cause.message
    )
    expect(error).toBe("Invalid inventory acceptance notification")
    expect(world.net().writes).toEqual([])
  })

  it("invoice: the invoice module's payment request, with amount, currency and method tags", async () => {
    signIn(merchant)
    const invoice = invoiceFixture(91)
    const module = createMerchantInvoiceModule({
      store: new MemoryStore(),
      getProfileLud16: async () => null,
      fetchLnurlPayMetadata: async () => {
        throw new Error("Unexpected LNURL read")
      },
      fetchLnurlInvoice: async () => {
        throw new Error("Unexpected LNURL read")
      },
      makeWeblnInvoice: async () => {
        throw new Error("Unexpected WebLN")
      },
      getNwcInfo: async () => {
        throw new Error("Unexpected NWC")
      },
      makeNwcInvoice: async () => {
        throw new Error("Unexpected NWC")
      },
      makeMockInvoice: () => {
        throw new Error("Unexpected mock invoice")
      },
      isMockPayments: () => false,
      publish: publishMerchantOrderMessage,
      now: Date.now,
      lockManager: null,
    })
    await module.createAndDeliver({
      merchantPubkey: merchant.pubkey,
      buyerPubkey: buyer.pubkey,
      orderId: "order-invoice",
      amountSats: 100,
      note: "Thanks",
      delivery: "buyer_and_self",
      source: { type: "manual", invoice },
      authenticatedPubkey: merchant.pubkey,
    })
    const rumor = received()
    expectWellFormed(rumor)
    expect(rumor.tags).toEqual([
      ["p", buyer.pubkey],
      ["type", "payment_request"],
      ["order", "order-invoice"],
      ["amount", "100"],
      ["currency", "SATS"],
      ["payment_method", "lightning"],
      CLIENT,
    ])
    expect(contentOf(rumor)).toEqual({
      invoice,
      amount: 100,
      currency: "SATS",
      note: "Thanks",
      orderId: "order-invoice",
      merchantPubkey: merchant.pubkey,
      buyerPubkey: buyer.pubkey,
    })
    expect(parseOrderMessageRumorEvent(rumor as never)).toMatchObject({
      type: "payment_request",
      orderId: "order-invoice",
      payload: { invoice, amount: 100, currency: "SATS" },
    })
  })

  it("paid by hand: evidence merchant_confirmation", async () => {
    signIn(merchant)
    await publishMerchantPaymentConfirmation({
      merchantPubkey: merchant.pubkey,
      buyerPubkey: buyer.pubkey,
      orderId: "order-paid-hand",
      delivery: "buyer_and_self",
      order: null,
      authenticatedPubkey: merchant.pubkey,
      shouldContinue: () => true,
    })
    const rumor = received()
    expectWellFormed(rumor)
    expect(rumor.tags).toEqual([
      ["p", buyer.pubkey],
      ["type", "status_update"],
      ["order", "order-paid-hand"],
      ["status", "paid"],
      CLIENT,
    ])
    expect(contentOf(rumor)).toEqual({
      status: "paid",
      evidence: "merchant_confirmation",
      orderId: "order-paid-hand",
      merchantPubkey: merchant.pubkey,
      buyerPubkey: buyer.pubkey,
    })
  })

  it("paid from the wallet check: evidence merchant_wallet, and the same message when asked again", async () => {
    signIn(merchant)
    const invoice = invoiceFixture(92)
    const candidate = {
      orderId: "order-paid-wallet",
      buyerPubkey: buyer.pubkey,
      evidenceMessageId: "e".repeat(64),
      invoice,
      expectedAmountMsats: 100_000,
      orderCreatedAt: Date.now() - 60_000,
      delivery: "buyer_and_self" as const,
      order: null as never,
      accepted: true,
    }
    const confirm = () =>
      publishMerchantWalletPaymentConfirmation({
        merchantPubkey: merchant.pubkey,
        candidate,
        authenticatedPubkey: merchant.pubkey,
        shouldContinue: () => true,
      })
    await confirm()
    const rumor = received()
    expectWellFormed(rumor)
    expect(rumor.tags).toEqual([
      ["p", buyer.pubkey],
      ["type", "status_update"],
      ["order", "order-paid-wallet"],
      ["status", "paid"],
      CLIENT,
    ])
    expect(contentOf(rumor)).toEqual({
      status: "paid",
      evidence: "merchant_wallet",
      orderId: "order-paid-wallet",
      merchantPubkey: merchant.pubkey,
      buyerPubkey: buyer.pubkey,
    })

    // Asked again (another pass, a reload): the saved message, not a new one.
    await confirm()
    const rumors = world
      .net()
      .writes.filter(
        (write) =>
          write.event.kind === 1059 &&
          write.event.tags.some((tag) => tag[1] === buyer.pubkey)
      )
      .map((write) => openGiftWrap(write.event, buyer).rumor)
    expect(new Set(rumors.map((sent) => sent.id))).toEqual(new Set([rumor.id]))
  })

  for (const status of ["shipped", "cancelled"] as const)
    it(`${status}: the status the Orders screen's action names`, async () => {
      signIn(merchant)
      // order-actions.ts advanceMerchantOrderStatus.
      await publishMerchantOrderMessage({
        ...fromScreen,
        orderId: `order-${status}`,
        type: "status_update",
        tags: [["status", status]],
        payload: { status },
      })
      const rumor = received()
      expectWellFormed(rumor)
      expect(rumor.tags).toEqual([
        ["p", buyer.pubkey],
        ["type", "status_update"],
        ["order", `order-${status}`],
        ["status", status],
        CLIENT,
      ])
      expect(contentOf(rumor)).toEqual({
        status,
        orderId: `order-${status}`,
        merchantPubkey: merchant.pubkey,
        buyerPubkey: buyer.pubkey,
      })
      expect(parseOrderMessageRumorEvent(rumor as never).payload).toEqual({
        status,
      })
    })

  it("shipping update: tracking and carrier tags, the tracking details in the content", async () => {
    signIn(merchant)
    // order-actions.ts sendMerchantShippingUpdate, after prepareShippingUpdate.
    const input: PublishMerchantOrderMessageInput = {
      ...fromScreen,
      orderId: "order-shipping",
      type: "shipping_update",
      tags: [
        ["tracking", "1Z999"],
        ["carrier", "UPS"],
      ],
      payload: {
        carrier: "UPS",
        trackingNumber: "1Z999",
        trackingUrl: "https://tracking.example/1Z999",
        note: "Left the warehouse",
      },
    }
    await publishMerchantOrderMessage(input)
    const rumor = received()
    expectWellFormed(rumor)
    expect(rumor.tags).toEqual([
      ["p", buyer.pubkey],
      ["type", "shipping_update"],
      ["order", "order-shipping"],
      ["tracking", "1Z999"],
      ["carrier", "UPS"],
      CLIENT,
    ])
    expect(contentOf(rumor)).toEqual({
      carrier: "UPS",
      trackingNumber: "1Z999",
      trackingUrl: "https://tracking.example/1Z999",
      note: "Left the warehouse",
      orderId: "order-shipping",
      merchantPubkey: merchant.pubkey,
      buyerPubkey: buyer.pubkey,
    })
  })

  it("a client label the caller passes is replaced by the app's own, never doubled", async () => {
    signIn(merchant)
    await publishMerchantOrderMessage({
      ...fromScreen,
      orderId: "order-client",
      type: "status_update",
      tags: [
        ["status", "complete"],
        [
          "client",
          CLIENT[1]!,
          "31990:" + "0".repeat(64) + ":seller-app-fixture",
        ],
      ],
      payload: { status: "complete" },
    })
    const rumor = received()
    expect(rumor.tags.filter((tag) => tag[0] === "client")).toEqual([CLIENT])
  })
})
