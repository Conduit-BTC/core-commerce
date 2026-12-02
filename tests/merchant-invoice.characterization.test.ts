/**
 * Characterisation tests: the merchant's invoice module
 * (`templates/sell/src/lib/merchant-invoice.ts`).
 *
 * These pin what the code does today, ahead of the restructure (map step 0d).
 * They describe current behaviour; they do not judge it. Tests whose name
 * starts with "PINNED" record behaviour that looks surprising or risky.
 *
 * The module takes all of its I/O as dependencies, so the real logic runs
 * here against an in-memory store, a simulated invoice source and a recorded
 * publish call. Invoices are real signed BOLT11 strings. No browser.
 */
import { describe, expect, it, spyOn } from "bun:test"
import {
  RelayPublishDiagnosticsError,
  type PublishMerchantOrderMessageInput,
  loadMerchantInvoiceReceivingAuthority,
  type CreateMerchantInvoiceInput,
} from "../packages/core/src/internal"
import { config, configure } from "../packages/core/src/config"
import { createDefaultMerchantInvoiceModule } from "../packages/core/src/engine/merchant/merchant-invoice"
import { canMockInvoice } from "../packages/core/src/engine/wallet/mock-invoice"
import * as inbox from "../packages/core/src/engine/messaging/commerce-inbox"
import {
  MemoryStore,
  NOW,
  accepted,
  harness,
} from "./support/merchant-invoice-fixture"
import {
  bolt11PaymentHashField,
  bolt11PlainDescriptionField,
} from "./support/bolt11-fixture"
import {
  bolt11PaymentSecretField,
  makeSignedBolt11Fixture,
} from "./support/signed-bolt11-fixture"

const merchant = "a".repeat(64)
const buyer = "b".repeat(64)
const NOW_SECONDS = NOW / 1_000
/** A fixture invoice's expiry: BOLT11's default hour after `NOW`. */
const EXPIRES_AT = NOW_SECONDS + 3_600

/** A signed invoice. `hrp` sets the amount: lnbc1000n is 100 sats. */
function invoiceFixture(
  options: { hrp?: string; createdAt?: number; fill?: number } = {}
) {
  return makeSignedBolt11Fixture({
    hrp: options.hrp ?? "lnbc1000n",
    createdAt: options.createdAt ?? NOW_SECONDS,
    fields: [
      bolt11PaymentHashField(new Uint8Array(32).fill(options.fill ?? 7)),
      bolt11PaymentSecretField(),
      bolt11PlainDescriptionField(),
    ],
  })
}

let orderSequence = 0
function request(
  overrides: Partial<CreateMerchantInvoiceInput> = {}
): CreateMerchantInvoiceInput {
  orderSequence += 1
  return {
    merchantPubkey: merchant,
    buyerPubkey: buyer,
    orderId: `order-${orderSequence}`,
    amountSats: 100,
    delivery: "buyer_and_self",
    source: { type: "manual", invoice: invoiceFixture() },
    authenticatedPubkey: merchant,
    ...overrides,
  }
}

describe("creating and delivering a merchant invoice", () => {
  it("saves the exact invoice before publishing, fences the delivery, then marks it sent", async () => {
    const h = harness()
    const input = request({ note: "  Thanks  " })
    const invoice = (input.source as { invoice: string }).invoice
    const result = await h.module.createAndDeliver(input)

    expect(result).toBe(accepted)
    expect(
      h.store.history.map((row) => [row.deliveryState, row.deliveryAttempted])
    ).toEqual([
      ["pending", false],
      ["pending", true],
      ["sent", true],
    ])
    expect(await h.store.get(merchant, input.orderId)).toEqual({
      id: `${merchant}:${input.orderId}`,
      merchantPubkey: merchant,
      buyerPubkey: buyer,
      orderId: input.orderId,
      invoice,
      invoiceExpiresAt: NOW_SECONDS + 3600,
      amountMsats: 100_000,
      note: "Thanks",
      delivery: "buyer_and_self",
      source: "manual",
      deliveryState: "sent",
      deliveryAttempted: true,
      updatedAt: NOW,
    })
    expect(
      await h.module.getStatus({
        merchantPubkey: merchant,
        buyerPubkey: buyer,
        orderId: input.orderId,
      })
    ).toEqual({ state: "sent", expiresAt: EXPIRES_AT })
  })

  it("publishes a payment_request with amount, currency and payment_method tags and an invoice body", async () => {
    const h = harness()
    const input = request({ note: "Thanks" })
    await h.module.createAndDeliver(input)

    expect(h.published).toHaveLength(1)
    const { onRecipientDeliveryStarting, shouldContinue, ...sent } =
      h.published[0]!
    expect(typeof onRecipientDeliveryStarting).toBe("function")
    expect(shouldContinue).toBeUndefined()
    expect(sent).toEqual({
      merchantPubkey: merchant,
      buyerPubkey: buyer,
      orderId: input.orderId,
      type: "payment_request",
      tags: [
        ["amount", "100"],
        ["currency", "SATS"],
        ["payment_method", "lightning"],
      ],
      payload: {
        invoice: (input.source as { invoice: string }).invoice,
        amount: 100,
        currency: "SATS",
        note: "Thanks",
      },
      delivery: "buyer_and_self",
      signerInteraction: "external",
      authenticatedPubkey: merchant,
    })
  })

  it("a second invoice for the same order is refused once one was sent", async () => {
    const h = harness()
    const input = request()
    await h.module.createAndDeliver(input)
    await expect(
      h.module.createAndDeliver({
        ...input,
        source: { type: "manual", invoice: invoiceFixture({ fill: 8 }) },
      })
    ).rejects.toThrow("An invoice was already sent for this order.")
    expect(h.published).toHaveLength(1)
  })

  it("after the saved invoice expires, a new one may be created and replaces it", async () => {
    const h = harness()
    const input = request()
    await h.module.createAndDeliver(input)
    h.clock.now = NOW + 3_600_000
    expect(
      await h.module.getStatus({
        merchantPubkey: merchant,
        buyerPubkey: buyer,
        orderId: input.orderId,
      })
    ).toEqual({ state: "none" })

    const replacement = invoiceFixture({
      fill: 8,
      createdAt: NOW_SECONDS + 3600,
    })
    await h.module.createAndDeliver({
      ...input,
      source: { type: "manual", invoice: replacement },
    })
    expect(h.published).toHaveLength(2)
    expect((await h.store.get(merchant, input.orderId))?.invoice).toBe(
      replacement
    )
  })

  it("rejects an invoice whose amount differs from the order, that is expired, or a non-positive amount; nothing is saved or published", async () => {
    const h = harness()
    await expect(
      h.module.createAndDeliver(
        request({
          source: {
            type: "manual",
            invoice: invoiceFixture({ hrp: "lnbc2000n" }),
          },
        })
      )
    ).rejects.toThrow("The invoice amount does not match this order total.")
    await expect(
      h.module.createAndDeliver(
        request({
          source: {
            type: "manual",
            invoice: invoiceFixture({ createdAt: NOW_SECONDS - 7200 }),
          },
        })
      )
    ).rejects.toThrow("already expired")
    await expect(
      h.module.createAndDeliver(request({ amountSats: 0 }))
    ).rejects.toThrow("Invoice amount must be a positive whole number of sats.")
    await expect(
      h.module.createAndDeliver(request({ amountSats: 1.5 }))
    ).rejects.toThrow("Invoice amount must be a positive whole number of sats.")
    expect(h.store.history).toEqual([])
    expect(h.published).toEqual([])
  })

  it("validates the scope: pubkeys must be valid and the order id trimmed and non-empty", async () => {
    const h = harness()
    await expect(
      h.module.createAndDeliver(request({ buyerPubkey: "nope" }))
    ).rejects.toThrow("Valid merchant and buyer pubkeys are required.")
    await expect(
      h.module.createAndDeliver(request({ orderId: " padded " }))
    ).rejects.toThrow("A valid order is required.")
  })

  it("PINNED: the amount comes only from the caller; the module never sees the order, so it cannot check the invoice against the order total", async () => {
    const h = harness()
    // An order worth 100 sats invoiced for 1 sat is accepted if amountSats says 1.
    await h.module.createAndDeliver(
      request({
        amountSats: 1,
        source: { type: "manual", invoice: invoiceFixture({ hrp: "lnbc10n" }) },
      })
    )
    expect(h.published[0]?.payload.amount).toBe(1)
  })
})

describe("delivery failures and retries", () => {
  const scope = (input: CreateMerchantInvoiceInput) => ({
    merchantPubkey: input.merchantPubkey,
    buyerPubkey: input.buyerPubkey,
    orderId: input.orderId,
  })

  it("a failure before the delivery fence leaves a retryable saved invoice, and retry sends the same invoice", async () => {
    let fail = true
    const published: PublishMerchantOrderMessageInput[] = []
    const h = harness({
      publish: async (input) => {
        if (fail) throw new Error("signer unavailable")
        published.push(input)
        await input.onRecipientDeliveryStarting?.()
        return accepted
      },
    })
    const input = request()
    await expect(h.module.createAndDeliver(input)).rejects.toThrow(
      "signer unavailable"
    )
    expect(await h.module.getStatus(scope(input))).toEqual({
      state: "pending",
      expiresAt: EXPIRES_AT,
    })
    await expect(h.module.createAndDeliver(input)).rejects.toThrow(
      "A saved invoice still needs delivery. Retry it before creating another."
    )

    fail = false
    await h.module.retryDelivery(scope(input))
    expect(published[0]?.payload.invoice).toBe(
      (input.source as { invoice: string }).invoice
    )
    expect(await h.module.getStatus(scope(input))).toEqual({
      state: "sent",
      expiresAt: EXPIRES_AT,
    })
  })

  it("a failure after the delivery fence leaves 'delivery_unknown', which blocks both retry and a new invoice", async () => {
    const h = harness({
      publish: async (input) => {
        await input.onRecipientDeliveryStarting?.()
        throw new Error("connection lost mid-publish")
      },
    })
    const input = request()
    await expect(h.module.createAndDeliver(input)).rejects.toThrow(
      "connection lost mid-publish"
    )
    expect(await h.module.getStatus(scope(input))).toEqual({
      state: "delivery_unknown",
      expiresAt: EXPIRES_AT,
    })
    const unresolved =
      "The saved invoice has an unresolved delivery attempt. Check exact delivery recovery before sending again."
    await expect(h.module.retryDelivery(scope(input))).rejects.toThrow(
      unresolved
    )
    await expect(h.module.createAndDeliver(input)).rejects.toThrow(unresolved)
  })

  it("PINNED: 'delivery_unknown' has no way out in this module until the invoice expires", async () => {
    const h = harness({
      publish: async (input) => {
        await input.onRecipientDeliveryStarting?.()
        throw new Error("connection lost mid-publish")
      },
    })
    const input = request()
    await h.module.createAndDeliver(input).catch(() => undefined)
    h.clock.now = NOW + 3_599_000
    await expect(h.module.retryDelivery(scope(input))).rejects.toThrow(
      "unresolved delivery attempt"
    )
    h.clock.now = NOW + 3_600_000
    expect(await h.module.getStatus(scope(input))).toEqual({ state: "none" })
  })

  it("a relay error that reports zero successful relays clears the fence, so the invoice can be retried", async () => {
    const h = harness({
      publish: async (input) => {
        await input.onRecipientDeliveryStarting?.()
        throw new RelayPublishDiagnosticsError(
          "all relays refused",
          { successfulRelayUrls: [], plan: {} } as never,
          new Error("refused")
        )
      },
    })
    const input = request()
    await expect(h.module.createAndDeliver(input)).rejects.toThrow(
      "all relays refused"
    )
    expect(await h.module.getStatus(scope(input))).toEqual({
      state: "pending",
      expiresAt: EXPIRES_AT,
    })
  })

  it("when the encrypted history already holds the invoice, a pending record reads as accepted and is never sent again", async () => {
    const h = harness({
      publish: async () => {
        throw new Error("signer unavailable")
      },
      hasAcceptedInvoice: async () => true,
    })
    const input = request()
    await h.module.createAndDeliver(input).catch(() => undefined)
    expect(await h.module.getStatus(scope(input))).toEqual({
      state: "accepted_unrecorded",
      expiresAt: EXPIRES_AT,
    })
    const alreadyAccepted =
      "The saved invoice was already accepted. Do not send it again."
    await expect(h.module.retryDelivery(scope(input))).rejects.toThrow(
      alreadyAccepted
    )
    await expect(h.module.createAndDeliver(input)).rejects.toThrow(
      alreadyAccepted
    )
  })

  it("the encrypted history check matches the invoice whatever its letter case, as the other invoice checks do (BOLT11 is case-insensitive)", async () => {
    const h = harness({
      publish: async () => {
        throw new Error("signer unavailable")
      },
    })
    const input = request()
    const invoice = (input.source as { invoice: string }).invoice
    await h.module.createAndDeliver(input).catch(() => undefined)
    const history = (copy: string) => ({
      assertCurrent: () => {},
      store: {
        projections: async () => [
          {
            projection: {
              kind: "order",
              message: {
                type: "payment_request",
                orderId: input.orderId,
                senderPubkey: merchant,
                recipientPubkey: buyer,
                payload: { invoice: copy },
              },
            },
          },
        ],
      },
    })
    const getOwner = spyOn(inbox, "getCommerceInbox")
    try {
      // The module the seller app uses, with its own history check.
      const module = createDefaultMerchantInvoiceModule(h.store)
      getOwner.mockReturnValue(history(invoice) as never)
      expect(await module.getStatus(scope(input))).toEqual({
        state: "accepted_unrecorded",
        expiresAt: EXPIRES_AT,
      })
      getOwner.mockReturnValue(history(` ${invoice.toUpperCase()}\n`) as never)
      expect(await module.getStatus(scope(input))).toEqual({
        state: "accepted_unrecorded",
        expiresAt: EXPIRES_AT,
      })
      getOwner.mockReturnValue(history(invoiceFixture({ fill: 8 })) as never)
      expect(await module.getStatus(scope(input))).toEqual({
        state: "pending",
        expiresAt: EXPIRES_AT,
      })
    } finally {
      getOwner.mockRestore()
    }
  })

  it("a delivered invoice whose final local write fails is reported as delivered with a checkpoint failure, and the record stays 'delivery_unknown'", async () => {
    const store = new MemoryStore()
    const h = harness({
      store,
      publish: async (input) => {
        await input.onRecipientDeliveryStarting?.()
        store.failNextPut = true
        return accepted
      },
    })
    const input = request()
    const result = await h.module.createAndDeliver(input)
    expect(result).toEqual({ ...accepted, checkpointFailure: true })
    expect(await h.module.getStatus(scope(input))).toEqual({
      state: "delivery_unknown",
      expiresAt: EXPIRES_AT,
    })
  })

  it("a session that changed during delivery is reported as a checkpoint failure and the record is not marked sent", async () => {
    let current = true
    const h = harness({
      publish: async (input) => {
        await input.onRecipientDeliveryStarting?.()
        current = false
        return accepted
      },
    })
    const input = request({ shouldContinue: () => current })
    const result = await h.module.createAndDeliver(input)
    expect(result).toEqual({ ...accepted, checkpointFailure: true })
    expect((await h.store.get(merchant, input.orderId))?.deliveryState).toBe(
      "pending"
    )
  })

  it("retry refuses a missing record, a different buyer, and an invoice that has expired since", async () => {
    const h = harness({
      publish: async () => {
        throw new Error("signer unavailable")
      },
    })
    const input = request()
    await expect(h.module.retryDelivery(scope(input))).rejects.toThrow(
      "No saved invoice is available for retry."
    )
    await h.module.createAndDeliver(input).catch(() => undefined)
    await expect(
      h.module.retryDelivery({ ...scope(input), buyerPubkey: "c".repeat(64) })
    ).rejects.toThrow(
      "The saved invoice belongs to a different buyer and cannot be retried."
    )
    h.clock.now = NOW + 3_600_000
    await expect(h.module.retryDelivery(scope(input))).rejects.toThrow(
      "already expired"
    )
  })

  it("known issues 20: Retry refuses a saved invoice past its expiry, a mock one too, and sends or writes nothing (was: a mock invoice, never checked as BOLT11, was sent again)", async () => {
    const sent: PublishMerchantOrderMessageInput[] = []
    let relaysDown = true
    const h = harness({
      isMockPayments: () => true,
      makeMockInvoice: ({ amountSats, memo }) => ({
        invoice: `mock:${amountSats}:${memo}`,
      }),
      publish: async (input) => {
        sent.push(input)
        if (relaysDown) throw new Error("signer unavailable")
        return accepted
      },
    })
    // A source that generates an invoice: with mock payments on, the mock one.
    const input = request({ source: { type: "webln" } })
    await expect(h.module.createAndDeliver(input)).rejects.toThrow(
      "signer unavailable"
    )
    expect(await h.module.getStatus(scope(input))).toEqual({
      state: "pending",
      expiresAt: EXPIRES_AT,
    })

    relaysDown = false
    h.clock.now = EXPIRES_AT * 1_000
    const writes = h.store.history.length
    expect(await h.module.getStatus(scope(input))).toEqual({ state: "none" })
    await expect(h.module.retryDelivery(scope(input))).rejects.toThrow(
      "The invoice returned by the merchant is already expired."
    )
    expect(sent).toHaveLength(1)
    expect(h.store.history).toHaveLength(writes)
  })

  it("two overlapping actions for the same order: the second is refused", async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const h = harness({
      publish: async (input) => {
        await gate
        await input.onRecipientDeliveryStarting?.()
        return accepted
      },
    })
    const input = request()
    const first = h.module.createAndDeliver(input)
    await expect(h.module.createAndDeliver(input)).rejects.toThrow(
      "Another invoice action is already in progress."
    )
    release()
    await first
    expect((await h.store.get(merchant, input.orderId))?.deliveryState).toBe(
      "sent"
    )
  })
})

describe("invoice sources", () => {
  it("profile Lightning address: fetches an invoice for the exact msat amount and checks the LNURL range", async () => {
    const requested: Array<[string, number]> = []
    const invoice = invoiceFixture()
    const h = harness({
      getProfileLud16: async () => " Merchant@Wallet.Example ",
      fetchLnurlPayMetadata: async (lud16) => {
        expect(lud16).toBe("merchant@wallet.example")
        return {
          callback: "https://wallet.example/callback",
          minSendable: 1_000,
          maxSendable: 100_000,
        } as never
      },
      fetchLnurlInvoice: async (callback, amountMsats) => {
        requested.push([callback, amountMsats])
        return { invoice }
      },
    })
    const input = request({ source: { type: "profile_lud16" } })
    await h.module.createAndDeliver(input)
    expect(requested).toEqual([["https://wallet.example/callback", 100_000]])
    expect((await h.store.get(merchant, input.orderId))?.source).toBe(
      "profile_lud16"
    )

    await expect(
      h.module.createAndDeliver(
        request({ amountSats: 101, source: { type: "profile_lud16" } })
      )
    ).rejects.toThrow(
      "The configured Lightning address does not accept this invoice amount."
    )
  })

  it("profile Lightning address: an invoice from the provider for a different amount is rejected", async () => {
    const h = harness({
      fetchLnurlPayMetadata: async () =>
        ({ callback: "c", minSendable: 1, maxSendable: 1_000_000 }) as never,
      fetchLnurlInvoice: async () => ({
        invoice: invoiceFixture({ hrp: "lnbc2000n" }),
      }),
    })
    await expect(
      h.module.createAndDeliver(request({ source: { type: "profile_lud16" } }))
    ).rejects.toThrow("The invoice amount does not match this order total.")
    expect(h.published).toEqual([])
  })

  it("NWC: the connected wallet must be able to make invoices and report the same Lightning address as the profile", async () => {
    const connection = { lud16: "merchant@wallet.example" } as never
    const invoice = invoiceFixture()
    const make = (info: { methods: string[]; lud16?: string }) =>
      harness({
        getNwcInfo: async () => info as never,
        makeNwcInvoice: async (_connection, input) => {
          expect(input).toEqual({
            amountMsats: 100_000,
            description: expect.stringContaining("Conduit order order-"),
          })
          return { invoice }
        },
      })
    const ok = make({ methods: ["make_invoice"] })
    await ok.module.createAndDeliver(
      request({ source: { type: "nwc", connection } })
    )
    expect(ok.published).toHaveLength(1)

    await expect(
      make({ methods: ["pay_invoice"] }).module.createAndDeliver(
        request({ source: { type: "nwc", connection } })
      )
    ).rejects.toThrow("The connected wallet cannot create invoices.")
    await expect(
      make({
        methods: ["make_invoice"],
        lud16: "other@wallet.example",
      }).module.createAndDeliver(
        request({ source: { type: "nwc", connection } })
      )
    ).rejects.toThrow(
      "The connected wallet destination does not match the profile Lightning address."
    )
    await expect(
      make({ methods: ["make_invoice"] }).module.createAndDeliver(
        request({ source: { type: "nwc", connection: {} as never } })
      )
    ).rejects.toThrow(
      "The connected wallet does not report a receiving destination."
    )
  })

  it("PINNED: with mock payments on, a source that generates an invoice is not asked and the mock invoice is saved without any validation, for one hour", async () => {
    const h = harness({
      isMockPayments: () => true,
      makeMockInvoice: ({ amountSats, memo }) => ({
        invoice: ` mock:${amountSats}:${memo} `,
      }),
    })
    const input = request({ source: { type: "webln" } })
    await h.module.createAndDeliver(input)
    const saved = await h.store.get(merchant, input.orderId)
    expect(saved?.source).toBe("mock")
    expect(saved?.invoice).toBe(`mock:100:Conduit order ${input.orderId}`)
    expect(saved?.invoiceExpiresAt).toBe(NOW_SECONDS + 3600)
    expect(h.published[0]?.payload.invoice).toBe(saved!.invoice)
  })

  // Devin, #82: this case used to turn on the generator's mock flag only,
  // with the configured network left at mainnet, so a mainnet invoice was
  // pasted and the network check in mock mode was never run. Mock mode is
  // the configured network "mock" (VITE_LIGHTNING_NETWORK=mock), and the
  // flag follows it.
  it("known issues 29: in mock mode, a pasted invoice is sent as pasted and checked as one (regtest accepted, mainnet refused), and no mock invoice is made (was: ignored, and a mock invoice sent)", async () => {
    const original = { ...config }
    configure({ ...original, lightningNetwork: "mock" })
    try {
      const mockInvoices: string[] = []
      const h = harness({
        isMockPayments: canMockInvoice,
        makeMockInvoice: ({ amountSats, memo }) => {
          mockInvoices.push(`mock:${amountSats}:${memo}`)
          return { invoice: `mock:${amountSats}:${memo}` }
        },
      })
      expect(canMockInvoice()).toBe(true)
      const pasted = invoiceFixture({ hrp: "lnbcrt1000n" })
      const input = request({ source: { type: "manual", invoice: pasted } })
      await h.module.createAndDeliver(input)
      const saved = await h.store.get(merchant, input.orderId)
      expect(saved?.source).toBe("manual")
      expect(saved?.invoice).toBe(pasted)
      expect(saved?.invoiceExpiresAt).toBe(EXPIRES_AT)
      expect(h.published).toHaveLength(1)
      expect(h.published[0]?.payload.invoice).toBe(pasted)

      // Checked as one: a mainnet invoice, one for another amount, or not
      // an invoice at all, is refused; nothing is saved or sent.
      const writes = h.store.history.length
      await expect(
        h.module.createAndDeliver(
          request({ source: { type: "manual", invoice: invoiceFixture() } })
        )
      ).rejects.toThrow(
        "This invoice is for mainnet, but this app is currently running in mock/regtest mode."
      )
      await expect(
        h.module.createAndDeliver(
          request({
            source: {
              type: "manual",
              invoice: invoiceFixture({ hrp: "lnbcrt2000n" }),
            },
          })
        )
      ).rejects.toThrow("The invoice amount does not match this order total.")
      await expect(
        h.module.createAndDeliver(
          request({ source: { type: "manual", invoice: "not-an-invoice" } })
        )
      ).rejects.toThrow()
      expect(h.store.history).toHaveLength(writes)
      expect(h.published).toHaveLength(1)
      expect(mockInvoices).toEqual([])
    } finally {
      configure(original)
    }
  })

  it("a saved wallet invoice keeps its receiving-wallet binding, which is returned only for the exact invoice, amount and buyer", async () => {
    const invoice = invoiceFixture()
    const binding = {
      providerId: "nwc" as const,
      walletId: "wallet-1",
      network: "mainnet" as const,
    }
    const h = harness({
      makeWalletInvoice: async (owner, walletId, amountSats) => {
        expect([owner, walletId, amountSats]).toEqual([
          merchant,
          "wallet-1",
          100,
        ])
        return { invoice, receivingWallet: binding }
      },
    })
    const input = request({ source: { type: "wallet", walletId: "wallet-1" } })
    await h.module.createAndDeliver(input)
    const saved = await h.store.get(merchant, input.orderId)
    expect(saved?.source).toBe("wallet")
    expect(saved?.receivingWallet).toEqual(binding)

    const lookup = (overrides: Record<string, unknown> = {}) =>
      loadMerchantInvoiceReceivingAuthority(
        {
          merchantPubkey: merchant,
          buyerPubkey: buyer,
          orderId: input.orderId,
          invoice: invoice.toUpperCase(),
          amountMsats: 100_000,
          ...overrides,
        },
        h.store
      )
    // The invoice is compared without regard to case.
    expect(await lookup()).toEqual(binding)
    expect(await lookup({ amountMsats: 99_000 })).toBeNull()
    expect(await lookup({ invoice: "lnbc1other" })).toBeNull()
    expect(await lookup({ buyerPubkey: "c".repeat(64) })).toBeNull()
  })
})
