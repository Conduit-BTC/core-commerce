/**
 * Shared fixture for tests of the buyer's order payment service: the real
 * payment service and the real lifecycle repository run against in-memory
 * IndexedDB, and the LNURL provider, the wallet and the relay publish are
 * simulated through the service's own dependency overrides. No browser.
 */
import { afterAll, beforeAll, spyOn } from "bun:test"
import { indexedDB, IDBKeyRange } from "fake-indexeddb"
import { createHash } from "node:crypto"
import {
  createSelectedProfileContext,
  type OrderLifecycle,
  type PrivateMessageEvent,
  type OrderPaymentContext,
  type OrderPaymentDependencies,
} from "../../packages/core/src/internal"
import { db } from "../../packages/core/src/platform-web/storage-dexie/database"
import { ConduitDB } from "../../packages/core/src/db"
import {
  bolt11PaymentHashField,
  bolt11PlainDescriptionField,
} from "./bolt11-fixture"
import {
  bolt11PaymentSecretField,
  makeSignedBolt11Fixture,
} from "./signed-bolt11-fixture"

/**
 * Swap the lifecycle, attempt and profile tables (and `db.transaction`) to a
 * fresh in-memory database for the calling test file. Call once at top level.
 */
export function installOrderPaymentTestDb(): void {
  const testDb = new ConduitDB(`payment-service-${crypto.randomUUID()}`, {
    indexedDB,
    IDBKeyRange,
  })
  const swappedTables = [
    "orderLifecycles",
    "paymentAttempts",
    "profiles",
    "profileFrontiers",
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
}

/** A well-formed value that is not the preimage of any fixture invoice. */
export const PREIMAGE = "c".repeat(64)

/** The real preimage of each fixture invoice, by invoice string. */
export const realPreimages = new Map<string, string>()

export function invoiceFixture(fill: number) {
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

export type PayResult = Awaited<
  ReturnType<OrderPaymentDependencies["payCheckoutInvoice"]>
>

export async function fixture(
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
