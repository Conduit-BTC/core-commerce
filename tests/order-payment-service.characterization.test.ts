/**
 * Characterisation tests: the buyer's order payment service entry points
 * (`apps/market/src/lib/order-payment-service.ts`).
 *
 * These pin what the code does today, ahead of the restructure (map step 0d).
 * They describe current behaviour; they do not judge it. Tests whose name
 * starts with "PINNED" record behaviour that looks surprising or risky.
 *
 * The real payment service and the real lifecycle repository run against
 * in-memory IndexedDB. The LNURL provider, the wallet and the relay publish
 * are simulated through the service's own dependency overrides. No browser.
 */
import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test"
import { indexedDB, IDBKeyRange } from "fake-indexeddb"
import { createHash } from "node:crypto"
import {
  createSelectedProfileContext,
  db,
  type OrderLifecycle,
  type PrivateMessageEvent,
} from "@conduit/core"
import { ConduitDB } from "@conduit/core/db"
import {
  canSubmitExternalPaymentReport,
  isOrderPaymentRunning,
  runOrderPayment,
  submitExternalPaymentProof,
  type OrderPaymentContext,
  type OrderPaymentDependencies,
} from "../apps/market/src/lib/order-payment-service"
import { AMBIGUOUS_PAYMENT_WARNING } from "../apps/market/src/lib/payment-rails"
import {
  bolt11PaymentHashField,
  bolt11PlainDescriptionField,
} from "./support/bolt11-fixture"
import {
  bolt11PaymentSecretField,
  makeSignedBolt11Fixture,
} from "./support/signed-bolt11-fixture"

const testDb = new ConduitDB(`payment-service-${crypto.randomUUID()}`, {
  indexedDB,
  IDBKeyRange,
})
const swappedTables = [
  "orderLifecycles",
  "paymentAttempts",
  "profiles",
] as const
const originalTables = Object.fromEntries(
  swappedTables.map((name) => [name, db[name]])
)
let restoreTransaction: () => void

beforeAll(async () => {
  await testDb.open()
  for (const name of swappedTables) {
    ;(db as unknown as Record<string, unknown>)[name] = testDb[name]
  }
  const transaction = spyOn(db, "transaction").mockImplementation(
    testDb.transaction.bind(testDb)
  )
  restoreTransaction = () => transaction.mockRestore()
})

afterAll(async () => {
  restoreTransaction()
  for (const name of swappedTables) {
    ;(db as unknown as Record<string, unknown>)[name] = originalTables[name]
  }
  await testDb.delete()
})

/** A well-formed value that is not the preimage of any fixture invoice. */
const PREIMAGE = "c".repeat(64)

/** The real preimage of each fixture invoice, by invoice string. */
const realPreimages = new Map<string, string>()

function invoiceFixture(fill: number) {
  const preimage = new Uint8Array(32).fill(fill)
  const invoice = makeSignedBolt11Fixture({
    hrp: "lnbc1000n",
    createdAt: Math.floor(Date.now() / 1000),
    fields: [
      bolt11PaymentHashField(
        new Uint8Array(createHash("sha256").update(preimage).digest())
      ),
      bolt11PaymentSecretField(),
      bolt11PlainDescriptionField(),
    ],
  })
  realPreimages.set(invoice, Buffer.from(preimage).toString("hex"))
  return invoice
}

type PayResult = Awaited<
  ReturnType<OrderPaymentDependencies["payCheckoutInvoice"]>
>

async function fixture(
  options: {
    pay?: (invoice: string) => Promise<PayResult>
    publish?: () => Promise<unknown>
    lifecycle?: Partial<OrderLifecycle>
  } = {}
) {
  const orderId = crypto.randomUUID()
  const paymentTarget = {
    type: "wallet",
    walletId: "wallet-1",
    providerId: "nwc",
  } as OrderPaymentContext["paymentTarget"]
  const context: OrderPaymentContext = {
    orderId,
    buyerPubkey: "a".repeat(64),
    merchantPubkey: "b".repeat(64),
    merchantLud16: "merchant@wallet.example",
    zapMode: "private_checkout",
    zapContent: "",
    totalSats: 100,
    totalMsats: 100_000,
    items: [],
    paymentTarget,
    shouldContinueBeforePaymentClaim: () => true,
  }
  const lifecycle: OrderLifecycle = {
    orderId,
    buyerPubkey: context.buyerPubkey,
    merchantPubkey: context.merchantPubkey,
    merchantLightningAddress: context.merchantLud16!,
    checkoutMode: "private_checkout",
    zapContent: "",
    items: [],
    itemSubtotalSats: 100,
    shippingCostSats: 0,
    totalSats: 100,
    totalMsats: 100_000,
    currency: "SATS",
    addressValidity: "not_required",
    shippingZoneEligibility: "not_required",
    orderDeliveryStatus: "sent",
    invoiceStatus: "not_requested",
    paymentStatus: "not_started",
    proofDeliveryStatus: "not_started",
    zapReceiptStatus: "not_applicable",
    paymentTarget,
    phase: "in_progress",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...options.lifecycle,
  }
  await db.orderLifecycles.put(lifecycle)

  const calls = {
    invoicesRequested: [] as string[],
    invoicesPaid: [] as string[],
    idempotencyKeys: [] as Array<string | undefined>,
    proofs: [] as PrivateMessageEvent[],
  }
  const dependencies: Partial<OrderPaymentDependencies> = {
    rememberOrderPaymentClaim: () => true,
    clearOrderPaymentClaim: () => true,
    checkOrderPaymentAddressUpdate: async () => ({ status: "unchanged" }),
    loadSelectedProfileContext: async (pubkey) =>
      createSelectedProfileContext({ pubkey }),
    fetchLnurlPayMetadata: async () => ({
      payRequestUrl: "https://wallet.example/.well-known/lnurlp/merchant",
      lnurl: "lnurl1test",
      callback: "https://wallet.example/callback",
      tag: "payRequest",
      minSendable: 1000,
      maxSendable: 1_000_000,
      metadata: "[]",
      allowsNostr: false,
    }),
    requestCheckoutLnurlInvoice: async () => {
      const invoice = invoiceFixture(calls.invoicesRequested.length + 1)
      calls.invoicesRequested.push(invoice)
      return { invoice, zapRelayUrls: [], shouldWaitForZapReceipt: false }
    },
    payCheckoutInvoice: async (params) => {
      calls.invoicesPaid.push(params.invoice)
      calls.idempotencyKeys.push(params.walletPaymentAttemptId)
      return options.pay
        ? options.pay(params.invoice)
        : {
            status: "paid",
            rail: "wallet",
            preimage: realPreimages.get(params.invoice)!,
          }
    },
    publishBuyerOrderMessage: (async (rumor: PrivateMessageEvent) => {
      calls.proofs.push(rumor)
      if (options.publish) return options.publish()
      return {
        buyerSelfCopyError: null,
        localCacheError: null,
        deliveryRoute: "declared_inbox",
        companionNotification: Promise.resolve("not_required"),
      }
    }) as unknown as OrderPaymentDependencies["publishBuyerOrderMessage"],
  }
  const saved = () => db.orderLifecycles.get(orderId)
  return { context, lifecycle, calls, dependencies, saved }
}

describe("runOrderPayment with a saved wallet", () => {
  it("pays once, stores the proof on the lifecycle and the attempt row, and sends the payment proof message", async () => {
    const f = await fixture()
    const result = await runOrderPayment(f.context, f.dependencies)

    expect(result.error).toBeNull()
    expect(result.running).toBe(false)
    expect(f.calls.invoicesRequested).toHaveLength(1)
    expect(f.calls.invoicesPaid).toEqual(f.calls.invoicesRequested)

    const saved = await f.saved()
    expect(saved?.paymentStatus).toBe("paid")
    expect(saved?.invoiceStatus).toBe("received")
    expect(saved?.invoice).toBe(f.calls.invoicesRequested[0])
    const preimage = realPreimages.get(f.calls.invoicesRequested[0]!)!
    expect(saved?.preimage).toBe(preimage)
    expect(saved?.proofDeliveryStatus).toBe("sent")
    expect(saved?.paymentClaimId).toBeUndefined()
    expect(saved?.proofDeliveryClaimId).toBeUndefined()
    expect(saved?.phase).toBe("in_progress")

    const attempt = await db.paymentAttempts.get(f.context.orderId)
    expect(attempt).toMatchObject({
      id: f.context.orderId,
      orderId: f.context.orderId,
      buyerPubkey: f.context.buyerPubkey,
      merchantPubkey: f.context.merchantPubkey,
      amountMsats: 100_000,
      currency: "SATS",
      invoice: f.calls.invoicesRequested[0],
      preimage,
      proofDeliveryStatus: "sent",
    })

    // The proof message: kind 16, typed tags, JSON body with the preimage.
    expect(f.calls.proofs).toHaveLength(1)
    const proofRumor = f.calls.proofs[0]!
    expect(proofRumor.kind).toBe(16)
    expect(proofRumor.tags.filter((tag) => tag[0] !== "client")).toEqual([
      ["p", f.context.merchantPubkey],
      ["type", "payment_proof"],
      ["order", f.context.orderId],
      ["amount", "100"],
      ["currency", "SATS"],
      ["rail", "lightning"],
    ])
    const body = JSON.parse(proofRumor.content)
    expect(body).toMatchObject({
      version: 1,
      rail: "lightning",
      orderId: f.context.orderId,
      action: "private_checkout",
      amount: 100,
      amountMsats: 100_000,
      currency: "SATS",
      invoice: f.calls.invoicesRequested[0],
      preimage,
      source: "wallet",
      proofDeliveryStatus: "pending",
      note: `Payment for order ${f.context.orderId}`,
      verification: { state: "buyer_evidence_received", checks: [] },
    })
  })

  it("a wallet success whose preimage does not match the invoice still marks the order paid, but the receipt carries no preimage and asks the merchant to verify", async () => {
    for (const bogus of [PREIMAGE, "88e037df-c985-4870-8c06-218bd785de42"]) {
      const f = await fixture({
        pay: async () => ({ status: "paid", rail: "wallet", preimage: bogus }),
      })
      const result = await runOrderPayment(f.context, f.dependencies)
      expect(result.error).toBeNull()

      const saved = await f.saved()
      expect(saved?.paymentStatus).toBe("paid")
      expect(saved?.proofDeliveryStatus).toBe("sent")
      // The wallet's value is kept locally; it is what marks the order paid.
      expect(saved?.preimage).toBe(bogus)

      expect(f.calls.proofs).toHaveLength(1)
      const body = JSON.parse(f.calls.proofs[0]!.content)
      expect(body.preimage).toBeUndefined()
      expect(body.invoice).toBe(f.calls.invoicesRequested[0])
      expect(body.source).toBe("wallet")
      expect(body.verification.state).toBe("needs_merchant_verification")

      // A second run does not pay again.
      await runOrderPayment(f.context, f.dependencies)
      expect(f.calls.invoicesPaid).toHaveLength(1)
    }
  })

  it("a second run for a paid order does not request an invoice or call the wallet again", async () => {
    const f = await fixture()
    await runOrderPayment(f.context, f.dependencies)
    const paid = await f.saved()

    const second = await runOrderPayment(f.context, f.dependencies)
    expect(second.error).not.toBeNull()
    expect(f.calls.invoicesRequested).toHaveLength(1)
    expect(f.calls.invoicesPaid).toHaveLength(1)
    expect(await f.saved()).toEqual(paid)
  })

  it("two overlapping runs for the same order call the wallet once", async () => {
    const f = await fixture()
    const [first, second] = await Promise.all([
      runOrderPayment(f.context, f.dependencies),
      runOrderPayment(f.context, f.dependencies),
    ])
    expect(f.calls.invoicesPaid).toHaveLength(1)
    expect((await f.saved())?.paymentStatus).toBe("paid")
    expect(first.orderId).toBe(second.orderId)
    expect(isOrderPaymentRunning(f.context.orderId)).toBe(false)
  })

  it("a failed proof publish is swallowed: the order stays paid with the proof queued for retry", async () => {
    const f = await fixture({
      publish: async () => {
        throw new Error("relay down")
      },
    })
    const result = await runOrderPayment(f.context, f.dependencies)
    expect(result.error).toBeNull()
    const saved = await f.saved()
    expect(saved?.paymentStatus).toBe("paid")
    expect(saved?.proofDeliveryStatus).toBe("retry_needed")
    expect(
      (await db.paymentAttempts.get(f.context.orderId))?.proofDeliveryStatus
    ).toBe("retry_needed")
  })

  it("a definite wallet failure is recorded as failed, and the next run requests a new invoice with the same wallet idempotency key", async () => {
    let attempts = 0
    const f = await fixture({
      pay: async () => {
        attempts += 1
        return attempts === 1
          ? {
              status: "retryable_failure",
              phase: "before_publish",
              reason: "Insufficient balance.",
            }
          : { status: "paid", rail: "wallet", preimage: PREIMAGE }
      },
    })
    const first = await runOrderPayment(f.context, f.dependencies)
    expect(first.error).toBe("Insufficient balance.")
    let saved = await f.saved()
    expect(saved?.paymentStatus).toBe("failed")
    expect(saved?.invoiceStatus).toBe("failed")
    expect(saved?.lastError).toBe("Insufficient balance.")
    expect(saved?.paymentClaimId).toBeUndefined()
    // The failed invoice is kept on the record until the next claim clears it.
    expect(saved?.invoice).toBe(f.calls.invoicesRequested[0])
    expect(await db.paymentAttempts.get(f.context.orderId)).toBeUndefined()

    const second = await runOrderPayment(f.context, f.dependencies)
    expect(second.error).toBeNull()
    saved = await f.saved()
    expect(saved?.paymentStatus).toBe("paid")
    expect(f.calls.invoicesRequested).toHaveLength(2)
    expect(f.calls.invoicesPaid).toEqual(f.calls.invoicesRequested)
    expect(f.calls.idempotencyKeys[0]).toBeDefined()
    expect(f.calls.idempotencyKeys[1]).toBe(f.calls.idempotencyKeys[0])
  })

  it("a wallet error carrying the 'check your wallet' warning is recorded as ambiguous and blocks further payment", async () => {
    const f = await fixture({
      pay: async () => {
        throw new Error(`Timed out. ${AMBIGUOUS_PAYMENT_WARNING}`)
      },
    })
    const first = await runOrderPayment(f.context, f.dependencies)
    expect(first.error).toContain(AMBIGUOUS_PAYMENT_WARNING)
    const saved = await f.saved()
    expect(saved?.paymentStatus).toBe("ambiguous")
    expect(saved?.invoiceStatus).toBe("received")
    expect(saved?.invoice).toBe(f.calls.invoicesRequested[0])
    expect(saved?.paymentClaimId).toBeUndefined()

    await runOrderPayment(f.context, f.dependencies)
    expect(f.calls.invoicesPaid).toHaveLength(1)
    expect((await f.saved())?.paymentStatus).toBe("ambiguous")
  })

  it("any other error thrown by the wallet after it received the invoice is held as ambiguous, so the next run does not pay a second invoice", async () => {
    let attempts = 0
    const f = await fixture({
      pay: async () => {
        attempts += 1
        if (attempts === 1) throw new Error("socket closed")
        return { status: "paid", rail: "wallet", preimage: PREIMAGE }
      },
    })
    const first = await runOrderPayment(f.context, f.dependencies)
    expect(first.error).toBe(`socket closed ${AMBIGUOUS_PAYMENT_WARNING}`)
    const saved = await f.saved()
    expect(saved?.paymentStatus).toBe("ambiguous")
    expect(saved?.invoiceStatus).toBe("received")
    expect(saved?.invoice).toBe(f.calls.invoicesRequested[0])
    expect(saved?.paymentClaimId).toBeUndefined()

    await runOrderPayment(f.context, f.dependencies)
    expect(f.calls.invoicesPaid).toHaveLength(1)
    expect((await f.saved())?.paymentStatus).toBe("ambiguous")
  })

  it("no automatic rail: the invoice is stored as manual_required and the buyer may report an external payment", async () => {
    const f = await fixture({
      pay: async () => ({
        status: "manual_required",
        reason: "Pay with a Lightning wallet.",
      }),
    })
    const result = await runOrderPayment(f.context, f.dependencies)
    expect(result.error).toBeNull()
    const saved = await f.saved()
    expect(saved?.invoiceStatus).toBe("manual_required")
    expect(saved?.paymentStatus).toBe("manual_required")
    expect(saved?.invoice).toBe(f.calls.invoicesRequested[0])
    expect(saved?.lastError).toBe("Pay with a Lightning wallet.")
    expect(saved?.paymentClaimId).toBeUndefined()
    expect(canSubmitExternalPaymentReport(saved)).toBe(true)
    expect(f.calls.proofs).toHaveLength(0)
  })

  it("refuses to start when the context disagrees with the stored order, without touching the wallet", async () => {
    const f = await fixture()
    const result = await runOrderPayment(
      { ...f.context, totalSats: 99, totalMsats: 99_000 },
      f.dependencies
    )
    expect(result.error).not.toBeNull()
    expect(f.calls.invoicesRequested).toHaveLength(0)
    expect(f.calls.invoicesPaid).toHaveLength(0)
    expect((await f.saved())?.paymentStatus).toBe("not_started")
  })
})

describe("submitExternalPaymentProof ('I paid with another wallet')", () => {
  it("PINNED: marks the order paid on the buyer's word, with no preimage; a proof that cannot be sent is queued for retry", async () => {
    const f = await fixture({
      pay: async () => ({
        status: "manual_required",
        reason: "Pay with a Lightning wallet.",
      }),
    })
    await runOrderPayment(f.context, f.dependencies)
    const invoice = f.calls.invoicesRequested[0]!

    // This entry point has no dependency overrides. With no signer connected
    // the real publish fails, which the service swallows.
    const result = await submitExternalPaymentProof(f.context.orderId)
    expect(result?.lifecycle?.paymentStatus).toBe("paid")
    const saved = await f.saved()
    expect(saved?.paymentStatus).toBe("paid")
    expect(saved?.invoiceStatus).toBe("manual_required")
    expect(saved?.invoice).toBe(invoice)
    expect(saved?.preimage).toBeUndefined()
    expect(saved?.proofDeliveryStatus).toBe("retry_needed")
    expect(saved?.lastError).toBe("Proof delivery failed")
    expect(saved?.proofDeliveryClaimId).toBeUndefined()

    const attempt = await db.paymentAttempts.get(f.context.orderId)
    expect(attempt?.invoice).toBe(invoice)
    expect(attempt?.preimage).toBeUndefined()
    expect(attempt?.proofDeliveryStatus).toBe("retry_needed")

    // A second report does nothing, and the wallet path stays closed.
    const again = await submitExternalPaymentProof(f.context.orderId)
    expect(again?.lifecycle?.updatedAt).toBe(saved!.updatedAt)
    await runOrderPayment(f.context, f.dependencies)
    expect(f.calls.invoicesRequested).toHaveLength(1)
    expect(await f.saved()).toEqual(saved)
  })

  it("does nothing for an order with no manual invoice, and throws for an invoice action that names another order", async () => {
    const f = await fixture()
    await submitExternalPaymentProof(f.context.orderId)
    expect((await f.saved())?.paymentStatus).toBe("not_started")
    await expect(
      submitExternalPaymentProof(f.context.orderId, undefined, {
        orderId: "another-order",
      } as never)
    ).rejects.toThrow("The invoice does not belong to this order.")
  })
})
