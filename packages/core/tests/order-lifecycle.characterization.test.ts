/**
 * Characterisation tests: buyer-side order payment lifecycle.
 *
 * These pin what `order-lifecycle.ts` does today, ahead of the restructure
 * (map step 0d). They describe current behaviour; they do not judge it. Tests
 * whose name starts with "PINNED" record behaviour that looks surprising or
 * risky, so that changing it later is a visible, deliberate decision.
 *
 * Storage is the real Dexie schema over in-memory IndexedDB. Invoices are
 * real signed BOLT11 strings. No wallet, relay, browser or React.
 */
import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test"
import { indexedDB, IDBKeyRange } from "fake-indexeddb"
import {
  LEGACY_ORDER_PAYMENT_RECOVERY_GRACE_MS,
  ORDER_PAYMENT_CLAIM_LEASE_MS,
  ORDER_PAYMENT_INTERRUPTED_AFTER_WALLET_ERROR,
  ORDER_PAYMENT_INTERRUPTED_BEFORE_WALLET_ERROR,
  ORDER_PROOF_DELIVERY_CLAIM_LEASE_MS,
  bindMerchantInvoiceForPayment,
  claimExpiredOrderInvoiceForRetry,
  claimExternalOrderPaymentProof,
  claimOrderLifecyclePayment,
  claimOrderLifecyclePrivateFallbackPayment,
  claimOrderLifecycleUpdatedAddressPayment,
  claimOrderPaymentProofDelivery,
  deriveOrderLifecyclePhase,
  fenceClaimedOrderLifecyclePaymentAuthority,
  getOrderLifecycle,
  getOrderLifecyclePaymentAdmission,
  isGuestOrderDataExpired,
  isLegacyInterruptedOrderPayment,
  listOrderLifecycles,
  patchClaimedOrderLifecyclePayment,
  patchOrderLifecycle,
  pruneExpiredGuestOrderData,
  reconcileInterruptedOrderPayment,
  reconcileInterruptedOrderProofDelivery,
  reconcileLegacyInterruptedOrderPayment,
  recordObservedOrderPaymentReceipt,
  recordOrderPaymentPreparationFailure,
  recordOrderPaymentProofDelivery,
  recordOrderPaymentReceiptTimeout,
  recordOrderPaymentWalletSuccessRecovery,
  renewOrderLifecyclePaymentClaim,
  renewOrderPaymentProofDeliveryClaim,
  replaceOrderPaymentTarget,
  type OrderLifecycle,
  type OrderPaymentClaimInput,
  type StoredPaymentAttempt,
} from "../src/internal"
import { db } from "../src/platform-web/storage-dexie/database"
import { ConduitDB } from "../src/db"
import {
  bolt11PaymentHashField,
  bolt11PlainDescriptionField,
} from "../../../tests/support/bolt11-fixture"
import {
  bolt11PaymentSecretField,
  makeSignedBolt11Fixture,
} from "../../../tests/support/signed-bolt11-fixture"
import { makeZapReceiptFixture } from "../../../tests/support/zap-receipt-fixture"

const testDb = new ConduitDB(`order-lifecycle-${crypto.randomUUID()}`, {
  indexedDB,
  IDBKeyRange,
})
const swappedTables = [
  "orderLifecycles",
  "paymentAttempts",
  "profiles",
  "profileFrontiers",
  "orderMessages",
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

const buyer = "a".repeat(64)
const merchant = "b".repeat(64)
const productAddress = `30402:${merchant}:widget`
const PREIMAGE = "c".repeat(64)

/** A signed 100-sat invoice. `fill` selects the payment hash. */
function invoiceFixture(
  fill = 7,
  createdAt = Math.floor(Date.now() / 1000)
): { invoice: string; paymentHash: string; expiresAt: number } {
  return {
    invoice: makeSignedBolt11Fixture({
      hrp: "lnbc1000n",
      createdAt,
      fields: [
        bolt11PaymentHashField(new Uint8Array(32).fill(fill)),
        bolt11PaymentSecretField(),
        bolt11PlainDescriptionField(),
      ],
    }),
    paymentHash: fill.toString(16).padStart(2, "0").repeat(32),
    expiresAt: createdAt + 3600,
  }
}

/** A delivered order whose payment has not started. */
async function seed(
  overrides: Partial<OrderLifecycle> = {}
): Promise<OrderLifecycle> {
  const record: OrderLifecycle = {
    orderId: crypto.randomUUID(),
    buyerPubkey: buyer,
    merchantPubkey: merchant,
    merchantLightningAddress: "merchant@wallet.example",
    checkoutMode: "private_checkout",
    zapContent: "",
    paymentTarget: { type: "manual" },
    items: [
      {
        productId: productAddress,
        quantity: 2,
        priceAtPurchase: 50,
        currency: "SATS",
      },
    ],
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
    phase: "in_progress",
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides,
  }
  await testDb.orderLifecycles.put(record)
  return record
}

function claimInput(
  lifecycle: OrderLifecycle,
  overrides: Partial<OrderPaymentClaimInput> = {}
): OrderPaymentClaimInput {
  return {
    orderId: lifecycle.orderId,
    paymentClaimId: "claim-1",
    buyerPubkey: lifecycle.buyerPubkey,
    merchantPubkey: lifecycle.merchantPubkey,
    merchantLightningAddress: lifecycle.merchantLightningAddress ?? null,
    checkoutMode: "private_checkout",
    zapContent: lifecycle.zapContent ?? "",
    totalSats: lifecycle.totalSats,
    totalMsats: lifecycle.totalMsats,
    items: lifecycle.items.map((item) => ({
      productAddress: item.productId,
      quantity: item.quantity,
    })),
    paymentTarget: lifecycle.paymentTarget ?? { type: "manual" },
    ...overrides,
  }
}

const stored = (orderId: string) => testDb.orderLifecycles.get(orderId)

/** Simulate a reload long after the owning document died. */
async function expireLease(orderId: string) {
  await testDb.orderLifecycles.update(orderId, {
    paymentClaimLeaseExpiresAt: Date.now() - 1,
  })
}

function attemptFor(
  lifecycle: OrderLifecycle,
  overrides: Partial<StoredPaymentAttempt> = {}
): StoredPaymentAttempt {
  return {
    id: lifecycle.orderId,
    orderId: lifecycle.orderId,
    buyerPubkey: lifecycle.buyerPubkey,
    merchantPubkey: lifecycle.merchantPubkey,
    amountMsats: lifecycle.totalMsats,
    currency: "SATS",
    proofDeliveryStatus: "pending",
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

describe("a lifecycle record", () => {
  // Money-path batch 35: createOrderLifecycle, which replaced a whole record
  // (paid state and proof included) and only tests called, is gone; checkout
  // stages the record through the relay delivery repository.
  it("reads a stored record by order id", async () => {
    const lifecycle = await seed()
    expect(await getOrderLifecycle(lifecycle.orderId)).toEqual(lifecycle)
    expect(await getOrderLifecycle("create-none")).toBeUndefined()
  })

  it("derives the phase from the status fields", () => {
    const base = {
      orderDeliveryStatus: "not_started",
      invoiceStatus: "not_requested",
      paymentStatus: "not_started",
      proofDeliveryStatus: "not_started",
    } as const
    expect(deriveOrderLifecyclePhase(base)).toBe("pending")
    expect(
      deriveOrderLifecyclePhase({ ...base, orderDeliveryStatus: "pending" })
    ).toBe("pending")
    expect(
      deriveOrderLifecyclePhase({ ...base, orderDeliveryStatus: "sent" })
    ).toBe("in_progress")
    expect(
      deriveOrderLifecyclePhase({ ...base, orderDeliveryStatus: "failed" })
    ).toBe("failed")
    // Order delivery failure wins even over a paid payment.
    expect(
      deriveOrderLifecyclePhase({
        ...base,
        orderDeliveryStatus: "failed",
        paymentStatus: "paid",
      })
    ).toBe("failed")
    expect(deriveOrderLifecyclePhase({ ...base, paymentStatus: "paid" })).toBe(
      "in_progress"
    )
    expect(
      deriveOrderLifecyclePhase({ ...base, paymentStatus: "paying" })
    ).toBe("in_progress")
    expect(
      deriveOrderLifecyclePhase({ ...base, invoiceStatus: "requesting" })
    ).toBe("in_progress")
    expect(
      deriveOrderLifecyclePhase({ ...base, paymentStatus: "failed" })
    ).toBe("failed")
    // Money-path batch 35: a failed payment on a delivered order is "failed"
    // (was "in_progress"), with or without an invoice; nothing moved.
    expect(
      deriveOrderLifecyclePhase({
        ...base,
        orderDeliveryStatus: "sent",
        paymentStatus: "failed",
      })
    ).toBe("failed")
    expect(
      deriveOrderLifecyclePhase({
        ...base,
        orderDeliveryStatus: "sent",
        invoiceStatus: "received",
        paymentStatus: "failed",
      })
    ).toBe("failed")
    // Ambiguous and manual_required on an undelivered order fall to "pending".
    expect(
      deriveOrderLifecyclePhase({ ...base, paymentStatus: "ambiguous" })
    ).toBe("pending")
    expect(
      deriveOrderLifecyclePhase({ ...base, paymentStatus: "manual_required" })
    ).toBe("pending")
    // cancelled and completed are sticky.
    expect(
      deriveOrderLifecyclePhase({
        ...base,
        paymentStatus: "paid",
        phase: "cancelled",
      })
    ).toBe("cancelled")
    expect(
      deriveOrderLifecyclePhase({
        ...base,
        orderDeliveryStatus: "failed",
        phase: "completed",
      })
    ).toBe("completed")
  })
})

describe("claiming a payment attempt", () => {
  it("persists the claim: owner token, 15 s lease, invoice 'requesting', and cleared payment evidence", async () => {
    const lifecycle = await seed({ lastError: "old error" })
    const before = Date.now()
    const result = await claimOrderLifecyclePayment(claimInput(lifecycle))

    expect(result.status).toBe("claimed")
    if (result.status !== "claimed") throw new Error("unreachable")
    expect(result.preclaimLifecycle).toEqual(lifecycle)
    const saved = await stored(lifecycle.orderId)
    expect(saved).toEqual(result.lifecycle)
    expect(saved?.paymentClaimId).toBe("claim-1")
    expect(saved?.paymentClaimedAt).toBeGreaterThanOrEqual(before)
    expect(saved?.paymentClaimLeaseExpiresAt).toBe(
      saved!.paymentClaimedAt! + ORDER_PAYMENT_CLAIM_LEASE_MS
    )
    expect(saved?.updatedAt).toBe(saved!.paymentClaimedAt!)
    expect(saved?.invoiceStatus).toBe("requesting")
    expect(saved?.paymentStatus).toBe("not_started")
    expect(saved?.proofDeliveryStatus).toBe("not_started")
    expect(saved?.zapReceiptStatus).toBe("not_applicable")
    expect(saved?.lastError).toBeUndefined()
    expect(saved?.phase).toBe("in_progress")
    // A manual target carries no wallet idempotency token.
    expect(saved?.walletPaymentAttemptId).toBeUndefined()
  })

  it("a second claim for the same order is refused as unsafe_state and changes nothing", async () => {
    const lifecycle = await seed()
    await claimOrderLifecyclePayment(claimInput(lifecycle))
    const afterFirst = await stored(lifecycle.orderId)

    const second = await claimOrderLifecyclePayment(
      claimInput(lifecycle, { paymentClaimId: "claim-2" })
    )
    expect(second.status).toBe("unsafe_state")
    // Even the owner cannot claim again with its own id.
    const again = await claimOrderLifecyclePayment(claimInput(lifecycle))
    expect(again.status).toBe("unsafe_state")
    expect(await stored(lifecycle.orderId)).toEqual(afterFirst)
  })

  it("two concurrent claims: exactly one wins", async () => {
    const lifecycle = await seed()
    const results = await Promise.all([
      claimOrderLifecyclePayment(
        claimInput(lifecycle, { paymentClaimId: "tab-a" })
      ),
      claimOrderLifecyclePayment(
        claimInput(lifecycle, { paymentClaimId: "tab-b" })
      ),
    ])
    expect(results.map((result) => result.status).sort()).toEqual([
      "claimed",
      "unsafe_state",
    ])
    const winner = results.find((result) => result.status === "claimed")
    expect((await stored(lifecycle.orderId))?.paymentClaimId).toBe(
      winner!.lifecycle!.paymentClaimId
    )
  })

  it("refuses a claim whose snapshot disagrees with the stored order", async () => {
    const lifecycle = await seed()
    const mismatch = async (overrides: Partial<OrderPaymentClaimInput>) =>
      (await claimOrderLifecyclePayment(claimInput(lifecycle, overrides)))
        .status
    expect(await mismatch({ totalSats: 99 })).toBe("snapshot_mismatch")
    expect(await mismatch({ totalMsats: 99_000 })).toBe("snapshot_mismatch")
    expect(await mismatch({ buyerPubkey: "d".repeat(64) })).toBe(
      "snapshot_mismatch"
    )
    expect(await mismatch({ merchantPubkey: "d".repeat(64) })).toBe(
      "snapshot_mismatch"
    )
    expect(await mismatch({ merchantLightningAddress: null })).toBe(
      "snapshot_mismatch"
    )
    expect(await mismatch({ items: [{ productAddress, quantity: 3 }] })).toBe(
      "snapshot_mismatch"
    )
    expect(await mismatch({ paymentTarget: { type: "webln" } })).toBe(
      "snapshot_mismatch"
    )
    expect(await mismatch({ checkoutMode: "public_zap" })).toBe(
      "snapshot_mismatch"
    )
    expect(await mismatch({ checkoutMode: "pay_later" })).toBe(
      "snapshot_mismatch"
    )
    expect(await mismatch({ zapContent: "hello" })).toBe("snapshot_mismatch")
    expect((await stored(lifecycle.orderId))?.paymentClaimId).toBeUndefined()
  })

  it("item order does not matter; a stored external_wallet order is claimed as private_checkout", async () => {
    const lifecycle = await seed({
      checkoutMode: "external_wallet",
      items: [
        {
          productId: "p-b",
          quantity: 1,
          priceAtPurchase: 50,
          currency: "SATS",
        },
        {
          productId: "p-a",
          quantity: 1,
          priceAtPurchase: 50,
          currency: "SATS",
        },
      ],
    })
    const result = await claimOrderLifecyclePayment(
      claimInput(lifecycle, {
        items: [
          { productAddress: "p-a", quantity: 1 },
          { productAddress: "p-b", quantity: 1 },
        ],
      })
    )
    expect(result.status).toBe("claimed")
    // The stored mode is not rewritten by an ordinary claim.
    expect((await stored(lifecycle.orderId))?.checkoutMode).toBe(
      "external_wallet"
    )
  })

  it("an order stored without a payment target is not claimed against a guessed one (snapshot_mismatch) until the buyer's choice is saved, as the retry action does first", async () => {
    const lifecycle = await seed({ paymentTarget: undefined })
    const result = await claimOrderLifecyclePayment(claimInput(lifecycle))
    expect(result.status).toBe("snapshot_mismatch")
    // retryBuyerOrderPayment saves the chosen target before it claims.
    expect(
      (await replaceOrderPaymentTarget(lifecycle.orderId, { type: "manual" }))
        .status
    ).toBe("updated")
    expect(
      (await claimOrderLifecyclePayment(claimInput(lifecycle))).status
    ).toBe("claimed")
  })

  it("reports missing, rejects an empty claim id, and honours a late shouldContinue veto", async () => {
    const lifecycle = await seed()
    expect(
      await claimOrderLifecyclePayment(
        claimInput({ ...lifecycle, orderId: "no-such-order" })
      )
    ).toEqual({ status: "missing", lifecycle: null })
    await expect(
      claimOrderLifecyclePayment(claimInput(lifecycle, { paymentClaimId: " " }))
    ).rejects.toThrow("Payment claim ID is required.")
    const vetoed = await claimOrderLifecyclePayment(
      claimInput(lifecycle),
      () => false
    )
    expect(vetoed.status).toBe("unsafe_state")
    expect(await stored(lifecycle.orderId)).toEqual(lifecycle)
  })

  it("is admissible only for a delivered order that has not started or has definitely failed", async () => {
    const admission = async (overrides: Partial<OrderLifecycle>) => {
      const lifecycle = await seed(overrides)
      return getOrderLifecyclePaymentAdmission(lifecycle, claimInput(lifecycle))
    }
    expect(await admission({})).toBe("admissible")
    expect(
      await admission({ paymentStatus: "failed", invoiceStatus: "failed" })
    ).toBe("admissible")
    // A failed payment is admissible whatever the invoice status says.
    expect(
      await admission({ paymentStatus: "failed", invoiceStatus: "received" })
    ).toBe("admissible")
    for (const overrides of [
      { orderDeliveryStatus: "pending" },
      { orderDeliveryStatus: "failed" },
      { phase: "completed" },
      { phase: "cancelled" },
      { paymentStatus: "paying" },
      { paymentStatus: "paid" },
      { paymentStatus: "ambiguous" },
      { paymentStatus: "manual_required" },
      { invoiceStatus: "requesting" },
      { invoiceStatus: "received" },
      { invoiceStatus: "manual_required" },
      { paymentClaimId: "someone" },
    ] as Array<Partial<OrderLifecycle>>) {
      expect(await admission(overrides)).toBe("unsafe_state")
    }
    expect(
      getOrderLifecyclePaymentAdmission(undefined, claimInput(await seed()))
    ).toBe("missing")
  })

  it("a wallet target gets a random UUID attempt token that is reused when a failed attempt is claimed again", async () => {
    const target = {
      type: "wallet",
      walletId: "wallet-1",
      providerId: "nwc",
    } as OrderLifecycle["paymentTarget"]
    const lifecycle = await seed({ paymentTarget: target })
    const first = await claimOrderLifecyclePayment(claimInput(lifecycle))
    const token = first.lifecycle?.walletPaymentAttemptId
    expect(token).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    )
    expect(token).not.toBe(lifecycle.orderId)

    await patchClaimedOrderLifecyclePayment(lifecycle.orderId, "claim-1", {
      paymentClaimId: undefined,
      invoiceStatus: "failed",
      paymentStatus: "failed",
    })
    const second = await claimOrderLifecyclePayment(
      claimInput(lifecycle, { paymentClaimId: "claim-2" })
    )
    expect(second.status).toBe("claimed")
    expect(second.lifecycle?.walletPaymentAttemptId).toBe(token)

    // A different wallet does not match the stored target.
    await patchClaimedOrderLifecyclePayment(lifecycle.orderId, "claim-2", {
      paymentClaimId: undefined,
      paymentStatus: "failed",
    })
    const other = await claimOrderLifecyclePayment(
      claimInput(lifecycle, {
        paymentClaimId: "claim-3",
        paymentTarget: {
          type: "wallet",
          walletId: "wallet-2",
          providerId: "nwc",
        } as OrderPaymentClaimInput["paymentTarget"],
      })
    )
    expect(other.status).toBe("snapshot_mismatch")
  })
})

describe("writes fenced by the claim (patchClaimedOrderLifecyclePayment)", () => {
  async function claimed(overrides: Partial<OrderLifecycle> = {}) {
    const lifecycle = await seed(overrides)
    await claimOrderLifecyclePayment(claimInput(lifecycle))
    return lifecycle
  }

  it("records the invoice and the hand-off to the wallet, renewing the lease", async () => {
    const lifecycle = await claimed()
    const { invoice, paymentHash, expiresAt } = invoiceFixture()
    const before = Date.now()
    const result = await patchClaimedOrderLifecyclePayment(
      lifecycle.orderId,
      "claim-1",
      {
        invoiceStatus: "received",
        paymentStatus: "paying",
        invoice,
        paymentHash,
        invoiceExpiresAt: expiresAt,
      }
    )
    expect(result.status).toBe("patched")
    const saved = await stored(lifecycle.orderId)
    expect(saved).toEqual(result.lifecycle!)
    expect(saved?.invoice).toBe(invoice)
    expect(saved?.paymentHash).toBe(paymentHash)
    expect(saved?.invoiceStatus).toBe("received")
    expect(saved?.paymentStatus).toBe("paying")
    expect(saved?.paymentClaimId).toBe("claim-1")
    expect(saved?.paymentClaimLeaseExpiresAt).toBeGreaterThanOrEqual(
      before + ORDER_PAYMENT_CLAIM_LEASE_MS
    )
  })

  it("records a paid result with its proof and releases the claim", async () => {
    const lifecycle = await claimed()
    const { invoice, paymentHash } = invoiceFixture()
    const result = await patchClaimedOrderLifecyclePayment(
      lifecycle.orderId,
      "claim-1",
      {
        paymentClaimId: undefined,
        invoiceStatus: "received",
        paymentStatus: "paid",
        proofDeliveryStatus: "retry_needed",
        invoice,
        paymentHash,
        preimage: PREIMAGE,
        feeMsats: 1_000,
      }
    )
    expect(result.status).toBe("patched")
    const saved = await stored(lifecycle.orderId)
    expect(saved?.paymentStatus).toBe("paid")
    expect(saved?.preimage).toBe(PREIMAGE)
    expect(saved?.feeMsats).toBe(1_000)
    expect(saved?.paymentClaimId).toBeUndefined()
    expect(saved?.paymentClaimedAt).toBeUndefined()
    expect(saved?.paymentClaimLeaseExpiresAt).toBeUndefined()
    expect(saved?.phase).toBe("in_progress")
  })

  it("after a paid result no further claim is possible and the released owner can no longer write", async () => {
    const lifecycle = await claimed()
    await patchClaimedOrderLifecyclePayment(lifecycle.orderId, "claim-1", {
      paymentClaimId: undefined,
      invoiceStatus: "received",
      paymentStatus: "paid",
      invoice: invoiceFixture().invoice,
      preimage: PREIMAGE,
    })
    const paid = await stored(lifecycle.orderId)

    for (const paymentClaimId of ["claim-1", "claim-2"]) {
      const again = await claimOrderLifecyclePayment(
        claimInput(lifecycle, { paymentClaimId })
      )
      expect(again.status).toBe("unsafe_state")
    }
    const stale = await patchClaimedOrderLifecyclePayment(
      lifecycle.orderId,
      "claim-1",
      { paymentStatus: "failed" }
    )
    expect(stale.status).toBe("claim_mismatch")
    expect(await stored(lifecycle.orderId)).toEqual(paid)
  })

  it("while the claim is held, paid cannot be downgraded and a sent proof cannot be un-sent", async () => {
    const lifecycle = await claimed()
    await patchClaimedOrderLifecyclePayment(lifecycle.orderId, "claim-1", {
      paymentStatus: "paid",
      proofDeliveryStatus: "sent",
      invoice: invoiceFixture().invoice,
      preimage: PREIMAGE,
    })
    expect((await stored(lifecycle.orderId))?.paymentStatus).toBe("paid")
    expect(
      (
        await patchClaimedOrderLifecyclePayment(lifecycle.orderId, "claim-1", {
          paymentStatus: "failed",
        })
      ).status
    ).toBe("claim_mismatch")
    expect(
      (
        await patchClaimedOrderLifecyclePayment(lifecycle.orderId, "claim-1", {
          proofDeliveryStatus: "retry_needed",
        })
      ).status
    ).toBe("claim_mismatch")
    // Other fields may still be written.
    expect(
      (
        await patchClaimedOrderLifecyclePayment(lifecycle.orderId, "claim-1", {
          lastError: "note",
        })
      ).status
    ).toBe("patched")
  })

  it("money-path batch 35: the claim owner marks paid only with an invoice and the wallet's secret (was: with neither)", async () => {
    const { invoice } = invoiceFixture()
    for (const patch of [
      { paymentClaimId: undefined, paymentStatus: "paid" },
      { paymentStatus: "paid", invoice },
      { paymentStatus: "paid", preimage: PREIMAGE },
      { paymentStatus: "paid", invoice, preimage: "" },
    ] as const) {
      const lifecycle = await claimed()
      const before = await stored(lifecycle.orderId)
      const result = await patchClaimedOrderLifecyclePayment(
        lifecycle.orderId,
        "claim-1",
        patch
      )
      expect(result.status).toBe("claim_mismatch")
      expect(await stored(lifecycle.orderId)).toEqual(before)
    }
    // The invoice recorded at the hand-off counts; the secret need not check
    // against it here (a wallet that returns another value still paid).
    const lifecycle = await claimed()
    await patchClaimedOrderLifecyclePayment(lifecycle.orderId, "claim-1", {
      invoiceStatus: "received",
      paymentStatus: "paying",
      invoice,
    })
    expect(
      (
        await patchClaimedOrderLifecyclePayment(lifecycle.orderId, "claim-1", {
          paymentStatus: "paid",
          preimage: "not-a-preimage",
        })
      ).status
    ).toBe("patched")
    expect((await stored(lifecycle.orderId))?.paymentStatus).toBe("paid")
  })

  it("records a failed result, releases the claim, and the order can then be claimed again with a clean slate", async () => {
    const lifecycle = await claimed()
    const { invoice, paymentHash } = invoiceFixture()
    await patchClaimedOrderLifecyclePayment(lifecycle.orderId, "claim-1", {
      invoiceStatus: "received",
      invoice,
      paymentHash,
    })
    const failed = await patchClaimedOrderLifecyclePayment(
      lifecycle.orderId,
      "claim-1",
      {
        paymentClaimId: undefined,
        invoiceStatus: "failed",
        paymentStatus: "failed",
        lastError: "Wallet rejected the payment.",
      }
    )
    expect(failed.status).toBe("patched")
    let saved = await stored(lifecycle.orderId)
    expect(saved?.paymentStatus).toBe("failed")
    expect(saved?.invoiceStatus).toBe("failed")
    expect(saved?.lastError).toBe("Wallet rejected the payment.")
    expect(saved?.paymentClaimId).toBeUndefined()
    // Money-path batch 35: a failed payment on a delivered order reads
    // "failed" (was "in_progress").
    expect(saved?.phase).toBe("failed")
    // The failed write itself leaves the old invoice on the record.
    expect(saved?.invoice).toBe(invoice)

    const retry = await claimOrderLifecyclePayment(
      claimInput(lifecycle, { paymentClaimId: "claim-2" })
    )
    expect(retry.status).toBe("claimed")
    saved = await stored(lifecycle.orderId)
    expect(saved?.invoice).toBeUndefined()
    expect(saved?.paymentHash).toBeUndefined()
    expect(saved?.lastError).toBeUndefined()
    expect(saved?.invoiceStatus).toBe("requesting")
    expect(saved?.paymentStatus).toBe("not_started")
  })

  it("refuses writes from a wrong, empty or absent claim and for cancelled or completed orders", async () => {
    const lifecycle = await claimed()
    const patch = (claim: string) =>
      patchClaimedOrderLifecyclePayment(lifecycle.orderId, claim, {
        paymentStatus: "paying",
      })
    expect((await patch("claim-2")).status).toBe("claim_mismatch")
    expect((await patch("")).status).toBe("claim_mismatch")
    expect(
      await patchClaimedOrderLifecyclePayment("no-such-order", "claim-1", {})
    ).toEqual({ status: "missing", lifecycle: null })

    await testDb.orderLifecycles.update(lifecycle.orderId, {
      phase: "cancelled",
    })
    expect((await patch("claim-1")).status).toBe("claim_mismatch")
    expect((await stored(lifecycle.orderId))?.paymentStatus).toBe("not_started")
  })

  it("renewing extends the lease only for the owner", async () => {
    const lifecycle = await claimed()
    await expireLease(lifecycle.orderId)
    const before = Date.now()
    expect(
      (await renewOrderLifecyclePaymentClaim(lifecycle.orderId, "claim-1"))
        .status
    ).toBe("patched")
    expect(
      (await stored(lifecycle.orderId))?.paymentClaimLeaseExpiresAt
    ).toBeGreaterThanOrEqual(before + ORDER_PAYMENT_CLAIM_LEASE_MS)
    expect(
      (await renewOrderLifecyclePaymentClaim(lifecycle.orderId, "claim-2"))
        .status
    ).toBe("claim_mismatch")
  })

  it("the authority fence renews the lease and returns the stored merchant profile; it refuses once paid", async () => {
    const lifecycle = await claimed()
    const fenced = await fenceClaimedOrderLifecyclePaymentAuthority(
      lifecycle.orderId,
      "claim-1",
      merchant
    )
    expect(fenced.status).toBe("fenced")
    if (fenced.status !== "fenced") throw new Error("unreachable")
    expect(fenced.selectedProfileContext.profile.pubkey).toBe(merchant)
    expect(
      (
        await fenceClaimedOrderLifecyclePaymentAuthority(
          lifecycle.orderId,
          "claim-2",
          merchant
        )
      ).status
    ).toBe("claim_mismatch")
    await patchClaimedOrderLifecyclePayment(lifecycle.orderId, "claim-1", {
      paymentStatus: "paid",
      invoice: invoiceFixture().invoice,
      preimage: PREIMAGE,
    })
    expect((await stored(lifecycle.orderId))?.paymentStatus).toBe("paid")
    expect(
      (
        await fenceClaimedOrderLifecyclePaymentAuthority(
          lifecycle.orderId,
          "claim-1",
          merchant
        )
      ).status
    ).toBe("claim_mismatch")
  })
})

describe("reconciling after a reload (reconcileInterruptedOrderPayment)", () => {
  async function claimed(overrides: Partial<OrderLifecycle> = {}) {
    const lifecycle = await seed(overrides)
    await claimOrderLifecyclePayment(claimInput(lifecycle))
    return lifecycle
  }

  it("does nothing while the lease is live, for a wrong claim id, or for an unknown order", async () => {
    const lifecycle = await claimed()
    const live = await stored(lifecycle.orderId)
    expect(
      await reconcileInterruptedOrderPayment(lifecycle.orderId, "claim-1")
    ).toEqual({ status: "claim_active", lifecycle: live! })
    expect(
      (await reconcileInterruptedOrderPayment(lifecycle.orderId, "claim-2"))
        .status
    ).toBe("claim_mismatch")
    expect(
      (await reconcileInterruptedOrderPayment(lifecycle.orderId, "")).status
    ).toBe("claim_mismatch")
    expect(
      await reconcileInterruptedOrderPayment("no-such-order", "claim-1")
    ).toEqual({ status: "missing", lifecycle: null })
    expect(await stored(lifecycle.orderId)).toEqual(live)
  })

  it("no invoice yet: the wallet was never called, so the order becomes failed and can be claimed again", async () => {
    const lifecycle = await claimed()
    await expireLease(lifecycle.orderId)
    const result = await reconcileInterruptedOrderPayment(
      lifecycle.orderId,
      "claim-1"
    )
    expect(result.status).toBe("recovered_before_payment")
    const saved = await stored(lifecycle.orderId)
    expect(saved).toEqual(result.lifecycle!)
    expect(saved?.paymentClaimId).toBeUndefined()
    expect(saved?.paymentClaimLeaseExpiresAt).toBeUndefined()
    expect(saved?.invoiceStatus).toBe("failed")
    expect(saved?.paymentStatus).toBe("failed")
    expect(saved?.lastError).toBe(ORDER_PAYMENT_INTERRUPTED_BEFORE_WALLET_ERROR)

    expect(
      (
        await claimOrderLifecyclePayment(
          claimInput(lifecycle, { paymentClaimId: "claim-2" })
        )
      ).status
    ).toBe("claimed")
  })

  it("invoice stored but no proof: marked ambiguous, and an ambiguous order cannot be claimed again", async () => {
    const lifecycle = await claimed()
    const { invoice, paymentHash } = invoiceFixture()
    await patchClaimedOrderLifecyclePayment(lifecycle.orderId, "claim-1", {
      invoiceStatus: "received",
      paymentStatus: "paying",
      invoice,
      paymentHash,
    })
    await expireLease(lifecycle.orderId)
    const result = await reconcileInterruptedOrderPayment(
      lifecycle.orderId,
      "claim-1"
    )
    expect(result.status).toBe("marked_ambiguous")
    const saved = await stored(lifecycle.orderId)
    expect(saved?.paymentStatus).toBe("ambiguous")
    expect(saved?.invoiceStatus).toBe("received")
    expect(saved?.invoice).toBe(invoice)
    expect(saved?.paymentClaimId).toBeUndefined()
    expect(saved?.lastError).toBe(ORDER_PAYMENT_INTERRUPTED_AFTER_WALLET_ERROR)
    expect(saved?.phase).toBe("in_progress")

    expect(
      (
        await claimOrderLifecyclePayment(
          claimInput(lifecycle, { paymentClaimId: "claim-2" })
        )
      ).status
    ).toBe("unsafe_state")
  })

  it("an invoice that was stored before the wallet hand-off (payment not started) is also ambiguous", async () => {
    const lifecycle = await claimed()
    const { invoice } = invoiceFixture()
    await patchClaimedOrderLifecyclePayment(lifecycle.orderId, "claim-1", {
      invoiceStatus: "received",
      invoice,
    })
    await expireLease(lifecycle.orderId)
    expect(
      (await reconcileInterruptedOrderPayment(lifecycle.orderId, "claim-1"))
        .status
    ).toBe("marked_ambiguous")
  })

  it("a stored payment attempt with a preimage restores the order as paid and queues the proof for retry", async () => {
    const lifecycle = await claimed()
    const { invoice, paymentHash } = invoiceFixture()
    await patchClaimedOrderLifecyclePayment(lifecycle.orderId, "claim-1", {
      invoiceStatus: "received",
      paymentStatus: "paying",
      invoice,
    })
    await testDb.paymentAttempts.put(
      attemptFor(lifecycle, {
        invoice,
        paymentHash,
        preimage: PREIMAGE,
        feeMsats: 21,
      })
    )
    await expireLease(lifecycle.orderId)
    const result = await reconcileInterruptedOrderPayment(
      lifecycle.orderId,
      "claim-1"
    )
    expect(result.status).toBe("restored_paid")
    const saved = await stored(lifecycle.orderId)
    expect(saved?.paymentStatus).toBe("paid")
    expect(saved?.invoiceStatus).toBe("received")
    expect(saved?.preimage).toBe(PREIMAGE)
    expect(saved?.paymentHash).toBe(paymentHash)
    expect(saved?.feeMsats).toBe(21)
    expect(saved?.proofDeliveryStatus).toBe("retry_needed")
    expect(saved?.paymentClaimId).toBeUndefined()
    expect(
      (await testDb.paymentAttempts.get(lifecycle.orderId))?.proofDeliveryStatus
    ).toBe("retry_needed")
  })

  it("an attempt whose proof was already sent restores as paid with proof sent", async () => {
    const lifecycle = await claimed()
    const { invoice } = invoiceFixture()
    await patchClaimedOrderLifecyclePayment(lifecycle.orderId, "claim-1", {
      invoiceStatus: "received",
      paymentStatus: "paying",
      invoice,
    })
    await testDb.paymentAttempts.put(
      attemptFor(lifecycle, {
        invoice,
        preimage: PREIMAGE,
        proofDeliveryStatus: "sent",
      })
    )
    await expireLease(lifecycle.orderId)
    await reconcileInterruptedOrderPayment(lifecycle.orderId, "claim-1")
    expect((await stored(lifecycle.orderId))?.proofDeliveryStatus).toBe("sent")
  })

  it("an attempt for a different invoice, amount or party is not proof: the order is left ambiguous", async () => {
    for (const overrides of [
      { invoice: invoiceFixture(8).invoice },
      { amountMsats: 99_000 },
      { buyerPubkey: "d".repeat(64) },
      { merchantPubkey: "d".repeat(64) },
    ] as Array<Partial<StoredPaymentAttempt>>) {
      const lifecycle = await claimed()
      const { invoice } = invoiceFixture()
      await patchClaimedOrderLifecyclePayment(lifecycle.orderId, "claim-1", {
        invoiceStatus: "received",
        paymentStatus: "paying",
        invoice,
      })
      await testDb.paymentAttempts.put(
        attemptFor(lifecycle, { invoice, preimage: PREIMAGE, ...overrides })
      )
      await expireLease(lifecycle.orderId)
      expect(
        (await reconcileInterruptedOrderPayment(lifecycle.orderId, "claim-1"))
          .status
      ).toBe("marked_ambiguous")
    }
  })

  it("PINNED: any non-empty preimage string on the lifecycle or the attempt counts as proof; it is not checked against the payment hash", async () => {
    const lifecycle = await claimed()
    const { invoice, paymentHash } = invoiceFixture()
    await patchClaimedOrderLifecyclePayment(lifecycle.orderId, "claim-1", {
      invoiceStatus: "received",
      paymentStatus: "paying",
      invoice,
      paymentHash,
      preimage: "not-a-preimage",
    })
    await expireLease(lifecycle.orderId)
    const result = await reconcileInterruptedOrderPayment(
      lifecycle.orderId,
      "claim-1"
    )
    expect(result.status).toBe("restored_paid")
    expect((await stored(lifecycle.orderId))?.paymentStatus).toBe("paid")
  })

  it("an attempt row without proof blocks the 'never reached the wallet' recovery; money-path batch 35: the expired claim is released (was: kept), and the order still cannot be claimed", async () => {
    const lifecycle = await claimed()
    await testDb.paymentAttempts.put(attemptFor(lifecycle))
    await expireLease(lifecycle.orderId)
    const result = await reconcileInterruptedOrderPayment(
      lifecycle.orderId,
      "claim-1"
    )
    expect(result.status).toBe("not_interrupted")
    const saved = await stored(lifecycle.orderId)
    expect(result.lifecycle).toEqual(saved!)
    expect(saved?.paymentClaimId).toBeUndefined()
    expect(saved?.paymentClaimLeaseExpiresAt).toBeUndefined()
    expect(saved?.invoiceStatus).toBe("requesting")
    expect(saved?.paymentStatus).toBe("not_started")
    // The status, not a stale claim, keeps the order from being claimed.
    expect(
      (
        await claimOrderLifecyclePayment(
          claimInput(lifecycle, { paymentClaimId: "claim-2" })
        )
      ).status
    ).toBe("unsafe_state")
  })

  it("money-path batch 35: a claimed order already showing a terminal status keeps its status and loses its expired claim (was: the stale claim id was kept, blocking the order)", async () => {
    for (const [patch, claimable] of [
      [{ paymentStatus: "failed", invoiceStatus: "failed" }, "admissible"],
      [
        { paymentStatus: "manual_required", invoiceStatus: "manual_required" },
        "unsafe_state",
      ],
      [
        { paymentStatus: "ambiguous", invoiceStatus: "received" },
        "unsafe_state",
      ],
      [{ paymentStatus: "paid", invoiceStatus: "received" }, "unsafe_state"],
    ] as Array<
      [
        Partial<OrderLifecycle>,
        ReturnType<typeof getOrderLifecyclePaymentAdmission>,
      ]
    >) {
      const lifecycle = await claimed()
      await testDb.orderLifecycles.update(lifecycle.orderId, patch)
      await expireLease(lifecycle.orderId)
      const result = await reconcileInterruptedOrderPayment(
        lifecycle.orderId,
        "claim-1"
      )
      expect(result.status).toBe("not_interrupted")
      const saved = await stored(lifecycle.orderId)
      expect(saved?.paymentClaimId).toBeUndefined()
      expect(saved?.paymentStatus).toBe(patch.paymentStatus!)
      expect(saved?.invoiceStatus).toBe(patch.invoiceStatus!)
      expect(
        getOrderLifecyclePaymentAdmission(
          saved,
          claimInput(lifecycle, { paymentClaimId: "claim-2" })
        )
      ).toBe(claimable)
    }
  })

  it("money-path batch 35: a claim with no lease timestamp lasts one lease from the record's last write (was: expired immediately)", async () => {
    const recent = await seed({
      paymentClaimId: "claim-1",
      invoiceStatus: "requesting",
      updatedAt: Date.now(),
    })
    expect(
      (await reconcileInterruptedOrderPayment(recent.orderId, "claim-1")).status
    ).toBe("claim_active")
    expect((await stored(recent.orderId))?.paymentClaimId).toBe("claim-1")

    const old = await seed({
      paymentClaimId: "claim-1",
      invoiceStatus: "requesting",
      updatedAt: Date.now() - ORDER_PAYMENT_CLAIM_LEASE_MS - 1,
    })
    expect(
      (await reconcileInterruptedOrderPayment(old.orderId, "claim-1")).status
    ).toBe("recovered_before_payment")
  })

  it("reconciling twice is safe: the second call sees no claim", async () => {
    const lifecycle = await claimed()
    await expireLease(lifecycle.orderId)
    await reconcileInterruptedOrderPayment(lifecycle.orderId, "claim-1")
    const after = await stored(lifecycle.orderId)
    expect(
      (await reconcileInterruptedOrderPayment(lifecycle.orderId, "claim-1"))
        .status
    ).toBe("claim_mismatch")
    expect(await stored(lifecycle.orderId)).toEqual(after)
  })
})

describe("recovery after the wallet reported success", () => {
  it("records paid with the proof and releases the claim", async () => {
    const lifecycle = await seed()
    await claimOrderLifecyclePayment(claimInput(lifecycle))
    const { invoice, paymentHash } = invoiceFixture()
    // The claim records the invoice before it goes to the wallet.
    await patchClaimedOrderLifecyclePayment(lifecycle.orderId, "claim-1", {
      invoiceStatus: "received",
      paymentStatus: "paying",
      invoice,
    })
    const result = await recordOrderPaymentWalletSuccessRecovery(
      lifecycle.orderId,
      {
        proofDeliveryStatus: "pending",
        invoice,
        paymentHash,
        preimage: PREIMAGE,
        feeMsats: 5,
      }
    )
    expect(result.status).toBe("recorded")
    const saved = await stored(lifecycle.orderId)
    expect(saved?.paymentStatus).toBe("paid")
    expect(saved?.invoiceStatus).toBe("received")
    expect(saved?.preimage).toBe(PREIMAGE)
    expect(saved?.paymentClaimId).toBeUndefined()
    // "pending" is only kept for a live proof lease with an observed receipt.
    expect(saved?.proofDeliveryStatus).toBe("retry_needed")
  })

  it("money-path batch 35: it counts only for the invoice the order handed to the wallet, with a secret (was: any order, any strings)", async () => {
    const { invoice, paymentHash } = invoiceFixture()
    const other = invoiceFixture(8).invoice
    for (const [overrides, input] of [
      // Never claimed, no invoice recorded.
      [{}, { invoice, preimage: PREIMAGE }],
      // Another invoice recorded.
      [{ invoice: other }, { invoice, preimage: PREIMAGE }],
      // No secret from the wallet.
      [{ invoice }, { invoice, preimage: "" }],
      [{ invoice }, { invoice: "", preimage: PREIMAGE }],
    ] as Array<
      [Partial<OrderLifecycle>, { invoice: string; preimage: string }]
    >) {
      const lifecycle = await seed(overrides)
      const result = await recordOrderPaymentWalletSuccessRecovery(
        lifecycle.orderId,
        { proofDeliveryStatus: "retry_needed", paymentHash, ...input }
      )
      expect(result.status).toBe("preserved")
      expect(await stored(lifecycle.orderId)).toEqual(lifecycle)
    }
  })

  it("money-path batch 35: with that invoice it needs no claim and no state: an unclear, unclaimed or cancelled order the wallet paid is recorded paid", async () => {
    const { invoice, paymentHash } = invoiceFixture()
    for (const overrides of [
      // Browser recovery released the claim and held the attempt as unclear.
      {
        invoiceStatus: "received",
        paymentStatus: "ambiguous",
        invoice,
        lastError: ORDER_PAYMENT_INTERRUPTED_AFTER_WALLET_ERROR,
      },
      { phase: "cancelled", invoiceStatus: "received", invoice },
    ] as Array<Partial<OrderLifecycle>>) {
      const lifecycle = await seed(overrides)
      const result = await recordOrderPaymentWalletSuccessRecovery(
        lifecycle.orderId,
        {
          proofDeliveryStatus: "retry_needed",
          invoice,
          paymentHash,
          preimage: PREIMAGE,
        }
      )
      expect(result.status).toBe("recorded")
      const saved = await stored(lifecycle.orderId)
      expect(saved?.paymentStatus).toBe("paid")
      expect(saved?.phase).toBe(overrides.phase ?? "in_progress")
    }
  })

  it("never downgrades a sent proof and reports missing for an unknown order", async () => {
    const { invoice } = invoiceFixture()
    const lifecycle = await seed({
      paymentStatus: "paid",
      proofDeliveryStatus: "sent",
      invoice,
    })
    expect(
      (
        await recordOrderPaymentWalletSuccessRecovery(lifecycle.orderId, {
          proofDeliveryStatus: "retry_needed",
          invoice,
          preimage: "y",
        })
      ).status
    ).toBe("recorded")
    expect((await stored(lifecycle.orderId))?.proofDeliveryStatus).toBe("sent")
    expect(
      await recordOrderPaymentWalletSuccessRecovery("no-such-order", {
        proofDeliveryStatus: "sent",
        invoice: "x",
        preimage: "y",
      })
    ).toEqual({ status: "missing", lifecycle: null })
  })
})

describe("payment proof delivery", () => {
  const paid = () =>
    seed({
      paymentStatus: "paid",
      invoiceStatus: "received",
      proofDeliveryStatus: "retry_needed",
      preimage: PREIMAGE,
    })

  it("claims proof work with a 30 s lease; another owner is kept out while the lease is live", async () => {
    const lifecycle = await paid()
    const first = await claimOrderPaymentProofDelivery(
      lifecycle.orderId,
      "proof-a",
      1_000
    )
    expect(first.status).toBe("claimed")
    let saved = await stored(lifecycle.orderId)
    expect(saved?.proofDeliveryStatus).toBe("pending")
    expect(saved?.proofDeliveryClaimId).toBe("proof-a")
    expect(saved?.proofDeliveryClaimedAt).toBe(1_000)
    expect(saved?.proofDeliveryClaimLeaseExpiresAt).toBe(
      1_000 + ORDER_PROOF_DELIVERY_CLAIM_LEASE_MS
    )

    expect(
      (
        await claimOrderPaymentProofDelivery(
          lifecycle.orderId,
          "proof-b",
          2_000
        )
      ).status
    ).toBe("preserved")
    // The owner may re-claim; the original claimedAt is kept.
    await claimOrderPaymentProofDelivery(lifecycle.orderId, "proof-a", 3_000)
    saved = await stored(lifecycle.orderId)
    expect(saved?.proofDeliveryClaimedAt).toBe(1_000)
    expect(saved?.proofDeliveryClaimLeaseExpiresAt).toBe(
      3_000 + ORDER_PROOF_DELIVERY_CLAIM_LEASE_MS
    )
    // After expiry another owner takes over.
    expect(
      (
        await claimOrderPaymentProofDelivery(
          lifecycle.orderId,
          "proof-b",
          3_000 + ORDER_PROOF_DELIVERY_CLAIM_LEASE_MS
        )
      ).status
    ).toBe("claimed")
    expect((await stored(lifecycle.orderId))?.proofDeliveryClaimId).toBe(
      "proof-b"
    )
  })

  it("money-path batch 35: claiming proof delivery needs a paid order (was: any order)", async () => {
    for (const paymentStatus of [
      "not_started",
      "paying",
      "manual_required",
      "ambiguous",
      "failed",
    ] as const) {
      const lifecycle = await seed({ paymentStatus })
      expect(
        (await claimOrderPaymentProofDelivery(lifecycle.orderId, "proof-a"))
          .status
      ).toBe("preserved")
      expect(await stored(lifecycle.orderId)).toEqual(lifecycle)
    }
  })

  it("recording 'sent' clears the proof claim and is final", async () => {
    const lifecycle = await paid()
    await claimOrderPaymentProofDelivery(lifecycle.orderId, "proof-a")
    const sent = await recordOrderPaymentProofDelivery(
      lifecycle.orderId,
      "sent",
      {},
      "proof-a"
    )
    expect(sent.status).toBe("recorded")
    const saved = await stored(lifecycle.orderId)
    expect(saved?.proofDeliveryStatus).toBe("sent")
    expect(saved?.proofDeliveryClaimId).toBeUndefined()
    expect(saved?.proofDeliveryClaimLeaseExpiresAt).toBeUndefined()

    expect(
      (
        await recordOrderPaymentProofDelivery(
          lifecycle.orderId,
          "retry_needed",
          { lastError: "late failure" }
        )
      ).status
    ).toBe("preserved")
    expect(
      (await claimOrderPaymentProofDelivery(lifecycle.orderId, "proof-b"))
        .status
    ).toBe("preserved")
    expect(await stored(lifecycle.orderId)).toEqual(saved)
  })

  it("a non-owner cannot record a retry, but anyone can record 'sent'", async () => {
    const lifecycle = await paid()
    await claimOrderPaymentProofDelivery(lifecycle.orderId, "proof-a")
    expect(
      (
        await recordOrderPaymentProofDelivery(
          lifecycle.orderId,
          "retry_needed",
          {},
          "proof-b"
        )
      ).status
    ).toBe("claim_mismatch")
    expect(
      (
        await recordOrderPaymentProofDelivery(
          lifecycle.orderId,
          "sent",
          {},
          "proof-b"
        )
      ).status
    ).toBe("recorded")
  })

  it("renewal extends only the owner's pending claim", async () => {
    const lifecycle = await paid()
    await claimOrderPaymentProofDelivery(lifecycle.orderId, "proof-a", 1_000)
    const before = Date.now()
    expect(
      (await renewOrderPaymentProofDeliveryClaim(lifecycle.orderId, "proof-a"))
        .status
    ).toBe("claimed")
    expect(
      (await stored(lifecycle.orderId))?.proofDeliveryClaimLeaseExpiresAt
    ).toBeGreaterThanOrEqual(before + ORDER_PROOF_DELIVERY_CLAIM_LEASE_MS)
    expect(
      (await renewOrderPaymentProofDeliveryClaim(lifecycle.orderId, "proof-b"))
        .status
    ).toBe("preserved")
  })

  it("an abandoned proof claim is recovered to retry_needed after its lease, or to sent when the attempt row says so", async () => {
    const lifecycle = await paid()
    await claimOrderPaymentProofDelivery(lifecycle.orderId, "proof-a", 1_000)
    expect(
      (
        await reconcileInterruptedOrderProofDelivery(
          lifecycle.orderId,
          "proof-a",
          2_000
        )
      ).status
    ).toBe("claim_active")
    expect(
      (
        await reconcileInterruptedOrderProofDelivery(
          lifecycle.orderId,
          "proof-b",
          99_000
        )
      ).status
    ).toBe("claim_mismatch")
    const recovered = await reconcileInterruptedOrderProofDelivery(
      lifecycle.orderId,
      "proof-a",
      99_000
    )
    expect(recovered.status).toBe("recovered")
    let saved = await stored(lifecycle.orderId)
    expect(saved?.proofDeliveryStatus).toBe("retry_needed")
    expect(saved?.proofDeliveryClaimId).toBeUndefined()
    expect(
      (
        await reconcileInterruptedOrderProofDelivery(
          lifecycle.orderId,
          "proof-a",
          99_000
        )
      ).status
    ).toBe("not_interrupted")

    const other = await seed({
      paymentStatus: "paid",
      invoiceStatus: "received",
      invoice: "lnbc-sent",
      proofDeliveryStatus: "retry_needed",
    })
    await claimOrderPaymentProofDelivery(other.orderId, "proof-a", 1_000)
    await testDb.paymentAttempts.put(
      attemptFor(other, { invoice: "lnbc-sent", proofDeliveryStatus: "sent" })
    )
    await reconcileInterruptedOrderProofDelivery(
      other.orderId,
      "proof-a",
      99_000
    )
    saved = await stored(other.orderId)
    expect(saved?.proofDeliveryStatus).toBe("sent")
  })
})

describe("zap receipt observation", () => {
  const zap = makeZapReceiptFixture(merchant)
  const zapRequestId = zap.record.zapRequestId
  const waiting = (overrides: Partial<OrderLifecycle> = {}) =>
    seed({
      checkoutMode: "public_zap",
      publicZapSigner: "shopper",
      paymentClaimId: "claim-1",
      paymentClaimLeaseExpiresAt: Date.now() + 10_000,
      invoiceStatus: "received",
      paymentStatus: "paying",
      zapReceiptStatus: "waiting",
      ...zap.record,
      ...overrides,
    })

  it("a valid receipt for the matching zap request marks the order paid and takes the claim away from its owner", async () => {
    const lifecycle = await waiting()
    const result = await recordObservedOrderPaymentReceipt(lifecycle.orderId, {
      zapRequestId,
      zapReceipt: zap.receipt,
      proofDeliveryStatus: "pending",
      proofDeliveryClaimId: "proof-a",
    })
    expect(result.status).toBe("recorded")
    if (result.status !== "recorded") throw new Error("unreachable")
    expect(result.proofDeliveryClaimed).toBe(true)
    const saved = await stored(lifecycle.orderId)
    expect(saved?.paymentStatus).toBe("paid")
    expect(saved?.zapReceiptStatus).toBe("observed")
    expect(saved?.zapReceiptId).toBe(zap.receipt.id)
    expect(saved?.paymentClaimId).toBeUndefined()
    expect(saved?.proofDeliveryStatus).toBe("pending")
    expect(saved?.proofDeliveryClaimId).toBe("proof-a")
    expect(saved?.preimage).toBeUndefined()
  })

  it("money-path batch 35: the receipt itself is checked against the record (was: a matching zap request id alone marked paid)", async () => {
    const otherSigner = makeZapReceiptFixture(
      merchant,
      new Uint8Array(32).fill(9)
    )
    const cases: Array<[Partial<OrderLifecycle>, typeof zap.receipt]> = [
      // Signed by a key other than the LNURL server's.
      [{}, otherSigner.receipt],
      // A tampered receipt (its signature no longer checks).
      [{}, { ...zap.receipt, created_at: zap.receipt.created_at + 1 }],
      // The record's amount or invoice is not the receipt's.
      [{ totalMsats: 100_000 }, zap.receipt],
      [{ invoice: invoiceFixture().invoice }, zap.receipt],
      // No public receipt context on the record.
      [{ zapLnurl: undefined }, zap.receipt],
    ]
    for (const [overrides, zapReceipt] of cases) {
      const lifecycle = await waiting(overrides)
      const result = await recordObservedOrderPaymentReceipt(
        lifecycle.orderId,
        { zapRequestId, zapReceipt, proofDeliveryStatus: "sent" }
      )
      expect(result.status).toBe("receipt_mismatch")
      expect(await stored(lifecycle.orderId)).toEqual(lifecycle)
    }
  })

  it("refuses a receipt for a different or empty zap request", async () => {
    const lifecycle = await waiting()
    for (const requestId of ["zap-request-2", ""]) {
      expect(
        (
          await recordObservedOrderPaymentReceipt(lifecycle.orderId, {
            zapRequestId: requestId,
            zapReceipt: zap.receipt,
            proofDeliveryStatus: "sent",
          })
        ).status
      ).toBe("request_mismatch")
    }
    expect((await stored(lifecycle.orderId))?.paymentStatus).toBe("paying")
  })

  it("without a proof claim id the proof is queued for retry", async () => {
    const lifecycle = await waiting()
    const result = await recordObservedOrderPaymentReceipt(lifecycle.orderId, {
      zapRequestId,
      zapReceipt: zap.receipt,
      proofDeliveryStatus: "pending",
    })
    if (result.status !== "recorded") throw new Error("unreachable")
    expect(result.proofDeliveryClaimed).toBe(false)
    expect((await stored(lifecycle.orderId))?.proofDeliveryStatus).toBe(
      "retry_needed"
    )
  })

  it("a receipt timeout marks an unpaid order ambiguous and keeps its claim; a paid one only records that no receipt was seen", async () => {
    const unpaid = await waiting()
    const result = await recordOrderPaymentReceiptTimeout(
      unpaid.orderId,
      zapRequestId
    )
    expect(result.status).toBe("recorded")
    let saved = await stored(unpaid.orderId)
    expect(saved?.paymentStatus).toBe("ambiguous")
    expect(saved?.zapReceiptStatus).toBe("receipt_not_observed")
    expect(saved?.lastError).toBe(
      "A matching public receipt was not observed. Do not pay again if your wallet shows payment."
    )
    expect(saved?.paymentClaimId).toBe("claim-1")

    const paid = await waiting({ paymentStatus: "paid", preimage: PREIMAGE })
    await recordOrderPaymentReceiptTimeout(paid.orderId, zapRequestId)
    saved = await stored(paid.orderId)
    expect(saved?.paymentStatus).toBe("paid")
    expect(saved?.zapReceiptStatus).toBe("receipt_not_observed")

    expect(
      (await recordOrderPaymentReceiptTimeout(paid.orderId, "other")).status
    ).toBe("request_mismatch")
  })

  it("a timeout after the receipt was observed changes nothing", async () => {
    const lifecycle = await waiting()
    await recordObservedOrderPaymentReceipt(lifecycle.orderId, {
      zapRequestId,
      zapReceipt: zap.receipt,
      proofDeliveryStatus: "sent",
    })
    const observed = await stored(lifecycle.orderId)
    expect(observed?.zapReceiptStatus).toBe("observed")
    expect(
      (await recordOrderPaymentReceiptTimeout(lifecycle.orderId, zapRequestId))
        .status
    ).toBe("preserved")
    expect(await stored(lifecycle.orderId)).toEqual(observed)
  })
})

describe("manual and merchant-invoice payments", () => {
  const payLater = (overrides: Partial<OrderLifecycle> = {}) =>
    seed({
      checkoutMode: "pay_later",
      merchantLightningAddress: undefined,
      ...overrides,
    })
  const projected = (
    lifecycle: OrderLifecycle,
    fixture = invoiceFixture()
  ) => ({
    buyerPubkey: lifecycle.buyerPubkey,
    merchantPubkey: lifecycle.merchantPubkey,
    totalMsats: lifecycle.totalMsats,
    ...fixture,
  })

  it("binds a merchant invoice to a pay-later order as manual_required", async () => {
    const lifecycle = await payLater()
    const fixture = invoiceFixture()
    const result = await bindMerchantInvoiceForPayment(
      lifecycle.orderId,
      projected(lifecycle, fixture)
    )
    expect(result.status).toBe("bound")
    const saved = await stored(lifecycle.orderId)
    expect(saved?.invoiceStatus).toBe("manual_required")
    expect(saved?.paymentStatus).toBe("manual_required")
    expect(saved?.invoice).toBe(fixture.invoice)
    expect(saved?.paymentHash).toBe(fixture.paymentHash)
    expect(saved?.invoiceExpiresAt).toBe(fixture.expiresAt)

    // Binding the same invoice again is a no-op reported as bound.
    expect(
      await bindMerchantInvoiceForPayment(
        lifecycle.orderId,
        projected(lifecycle, fixture)
      )
    ).toEqual({ status: "bound", lifecycle: saved! })
    // A different invoice does not replace the bound one.
    const other = await bindMerchantInvoiceForPayment(
      lifecycle.orderId,
      projected(lifecycle, invoiceFixture(8))
    )
    expect(other.status).toBe("preserved")
    expect((await stored(lifecycle.orderId))?.invoice).toBe(fixture.invoice)
  })

  it("does not bind for the wrong amount, parties, hash, expiry, an expired invoice, or a non pay-later order", async () => {
    const fixture = invoiceFixture()
    const status = async (
      lifecycleOverrides: Partial<OrderLifecycle>,
      claimOverrides: Record<string, unknown>,
      usedFixture = fixture
    ) => {
      const lifecycle = await payLater(lifecycleOverrides)
      return (
        await bindMerchantInvoiceForPayment(lifecycle.orderId, {
          ...projected(lifecycle, usedFixture),
          ...claimOverrides,
        })
      ).status
    }
    expect(await status({ totalMsats: 200_000, totalSats: 200 }, {})).toBe(
      "preserved"
    )
    expect(await status({}, { buyerPubkey: "d".repeat(64) })).toBe("preserved")
    expect(await status({}, { merchantPubkey: "d".repeat(64) })).toBe(
      "preserved"
    )
    expect(await status({}, { paymentHash: "e".repeat(64) })).toBe("preserved")
    expect(await status({}, { expiresAt: fixture.expiresAt + 1 })).toBe(
      "preserved"
    )
    expect(await status({}, {}, invoiceFixture(7, 1_600_000_000))).toBe(
      "preserved"
    )
    expect(await status({ checkoutMode: "private_checkout" }, {})).toBe(
      "preserved"
    )
    expect(await status({ phase: "cancelled" }, {})).toBe("preserved")
    expect(await status({ paymentClaimId: "claim-1" }, {})).toBe("preserved")
    expect(await status({ orderDeliveryStatus: "pending" }, {})).toBe(
      "preserved"
    )
  })

  it("PINNED: 'I paid externally' marks the order paid on the buyer's word alone: no preimage, no payment attempt", async () => {
    const lifecycle = await payLater()
    const fixture = invoiceFixture()
    await bindMerchantInvoiceForPayment(
      lifecycle.orderId,
      projected(lifecycle, fixture)
    )
    const result = await claimExternalOrderPaymentProof(
      lifecycle.orderId,
      "proof-a"
    )
    expect(result.status).toBe("claimed")
    const saved = await stored(lifecycle.orderId)
    expect(saved?.paymentStatus).toBe("paid")
    expect(saved?.invoiceStatus).toBe("manual_required")
    expect(saved?.preimage).toBeUndefined()
    expect(saved?.proofDeliveryStatus).toBe("pending")
    expect(saved?.proofDeliveryClaimId).toBe("proof-a")
    expect(await testDb.paymentAttempts.get(lifecycle.orderId)).toBeUndefined()
  })

  it("a second 'I paid' is preserved, not claimed again", async () => {
    const lifecycle = await seed({
      invoiceStatus: "manual_required",
      paymentStatus: "manual_required",
      invoice: invoiceFixture().invoice,
    })
    expect(
      (await claimExternalOrderPaymentProof(lifecycle.orderId, "proof-a"))
        .status
    ).toBe("claimed")
    const first = await stored(lifecycle.orderId)
    expect(
      (await claimExternalOrderPaymentProof(lifecycle.orderId, "proof-b"))
        .status
    ).toBe("preserved")
    expect(await stored(lifecycle.orderId)).toEqual(first)
  })

  it("money-path batch 35: a stored manual invoice must be a real invoice for the order's total whose hash is the one recorded (was: any string)", async () => {
    const manual = {
      invoiceStatus: "manual_required",
      paymentStatus: "manual_required",
    } as const
    for (const overrides of [
      { invoice: "not-an-invoice" },
      // For another amount.
      {
        invoice: invoiceFixture().invoice,
        totalMsats: 200_000,
        totalSats: 200,
      },
      // Not the payment hash recorded with it.
      { invoice: invoiceFixture().invoice, paymentHash: "e".repeat(64) },
    ] as Array<Partial<OrderLifecycle>>) {
      const lifecycle = await seed({ ...manual, ...overrides })
      expect(
        (await claimExternalOrderPaymentProof(lifecycle.orderId, "proof-a"))
          .status
      ).toBe("preserved")
      expect(await stored(lifecycle.orderId)).toEqual(lifecycle)
    }
    // Expired is fine: a report has no expiry limit.
    const expired = await seed({
      ...manual,
      invoice: invoiceFixture(7, 1_600_000_000).invoice,
    })
    expect(
      (await claimExternalOrderPaymentProof(expired.orderId, "proof-a")).status
    ).toBe("claimed")
  })

  it("PINNED: 'I paid' is accepted on a cancelled order that has a manual invoice", async () => {
    const lifecycle = await seed({
      invoiceStatus: "manual_required",
      paymentStatus: "manual_required",
      invoice: invoiceFixture().invoice,
      phase: "cancelled",
    })
    const result = await claimExternalOrderPaymentProof(
      lifecycle.orderId,
      "proof-a"
    )
    expect(result.status).toBe("claimed")
    const saved = await stored(lifecycle.orderId)
    expect(saved?.paymentStatus).toBe("paid")
    expect(saved?.phase).toBe("cancelled")
  })

  it("is preserved when there is nothing to attest, the claim id is empty, the order is completed, or the caller's authorisation says no", async () => {
    const none = await seed()
    expect(
      (await claimExternalOrderPaymentProof(none.orderId, "proof-a")).status
    ).toBe("preserved")
    const manual = {
      invoiceStatus: "manual_required",
      paymentStatus: "manual_required",
      invoice: invoiceFixture().invoice,
    } as const
    const empty = await seed(manual)
    expect(
      (await claimExternalOrderPaymentProof(empty.orderId, " ")).status
    ).toBe("preserved")
    const completed = await seed({ ...manual, phase: "completed" })
    expect(
      (await claimExternalOrderPaymentProof(completed.orderId, "proof-a"))
        .status
    ).toBe("preserved")
    const vetoed = await seed(manual)
    expect(
      (
        await claimExternalOrderPaymentProof(vetoed.orderId, "proof-a", {
          authorizeClaim: () => false,
        })
      ).status
    ).toBe("preserved")
    expect(
      await claimExternalOrderPaymentProof("no-such-order", "proof-a")
    ).toEqual({ status: "missing", lifecycle: null })
  })

  it("attesting with a projected merchant invoice binds it and marks paid in one step, even after it expired", async () => {
    const lifecycle = await payLater()
    const expired = invoiceFixture(7, 1_600_000_000)
    const result = await claimExternalOrderPaymentProof(
      lifecycle.orderId,
      "proof-a",
      { merchantInvoice: projected(lifecycle, expired) }
    )
    expect(result.status).toBe("claimed")
    const saved = await stored(lifecycle.orderId)
    expect(saved?.paymentStatus).toBe("paid")
    expect(saved?.invoice).toBe(expired.invoice)
    expect(saved?.paymentHash).toBe(expired.paymentHash)
    expect(saved?.invoiceExpiresAt).toBe(expired.expiresAt)
  })
})

describe("retrying an expired manual invoice", () => {
  const expiredManual = async () => {
    const fixture = invoiceFixture(7, 1_600_000_000)
    const lifecycle = await seed({
      invoiceStatus: "manual_required",
      paymentStatus: "manual_required",
      invoice: fixture.invoice,
      paymentHash: fixture.paymentHash,
      invoiceExpiresAt: fixture.expiresAt,
    })
    return { lifecycle, fixture }
  }

  it("claims a new attempt and keeps the expired invoice in history", async () => {
    const { lifecycle, fixture } = await expiredManual()
    const result = await claimExpiredOrderInvoiceForRetry(
      claimInput(lifecycle),
      fixture.invoice,
      lifecycle.updatedAt
    )
    expect(result.status).toBe("claimed")
    const saved = await stored(lifecycle.orderId)
    expect(saved?.paymentClaimId).toBe("claim-1")
    expect(saved?.invoice).toBeUndefined()
    expect(saved?.invoiceStatus).toBe("requesting")
    expect(saved?.priorExpiredManualInvoices).toEqual([fixture])
  })

  it("refuses an unexpired invoice, a different invoice, a stale revision, an existing attempt row, or a non-manual target", async () => {
    const live = invoiceFixture()
    const unexpired = await seed({
      invoiceStatus: "manual_required",
      paymentStatus: "manual_required",
      invoice: live.invoice,
    })
    expect(
      (
        await claimExpiredOrderInvoiceForRetry(
          claimInput(unexpired),
          live.invoice
        )
      ).status
    ).toBe("unsafe_state")

    const { lifecycle, fixture } = await expiredManual()
    expect(
      (
        await claimExpiredOrderInvoiceForRetry(
          claimInput(lifecycle),
          invoiceFixture(8, 1_600_000_000).invoice
        )
      ).status
    ).toBe("unsafe_state")
    expect(
      (
        await claimExpiredOrderInvoiceForRetry(
          claimInput(lifecycle),
          fixture.invoice,
          lifecycle.updatedAt - 1
        )
      ).status
    ).toBe("snapshot_mismatch")
    await testDb.paymentAttempts.put(attemptFor(lifecycle))
    expect(
      (
        await claimExpiredOrderInvoiceForRetry(
          claimInput(lifecycle),
          fixture.invoice
        )
      ).status
    ).toBe("unsafe_state")
    expect((await stored(lifecycle.orderId))?.invoice).toBe(fixture.invoice)
  })

  it("after a retry, the buyer can still attest that the earlier expired invoice was the one paid", async () => {
    const { lifecycle, fixture } = await expiredManual()
    await claimExpiredOrderInvoiceForRetry(
      claimInput(lifecycle),
      fixture.invoice
    )
    await patchClaimedOrderLifecyclePayment(lifecycle.orderId, "claim-1", {
      paymentClaimId: undefined,
      invoiceStatus: "failed",
      paymentStatus: "failed",
    })
    const result = await claimExternalOrderPaymentProof(
      lifecycle.orderId,
      "proof-a",
      { priorExpiredManualInvoice: fixture }
    )
    expect(result.status).toBe("claimed")
    const saved = await stored(lifecycle.orderId)
    expect(saved?.paymentStatus).toBe("paid")
    expect(saved?.invoice).toBe(fixture.invoice)
    expect(saved?.paymentHash).toBe(fixture.paymentHash)
    // The invoice status written by the failed retry is left as it was.
    expect(saved?.invoiceStatus).toBe("failed")
  })
})

describe("changing where or how to pay before any payment could have moved", () => {
  it("replaces the payment target only before an invoice exists or after a definite failure", async () => {
    const lifecycle = await seed({
      paymentTarget: {
        type: "wallet",
        walletId: "w1",
        providerId: "nwc",
      } as OrderLifecycle["paymentTarget"],
      walletPaymentAttemptId: "token-1",
    })
    const updated = await replaceOrderPaymentTarget(lifecycle.orderId, {
      type: "manual",
    })
    expect(updated.status).toBe("updated")
    let saved = await stored(lifecycle.orderId)
    expect(saved?.paymentTarget).toEqual({ type: "manual" })
    expect(saved?.walletPaymentAttemptId).toBeUndefined()

    await testDb.orderLifecycles.update(lifecycle.orderId, {
      paymentStatus: "ambiguous",
    })
    expect(
      (await replaceOrderPaymentTarget(lifecycle.orderId, { type: "webln" }))
        .status
    ).toBe("unsafe_state")
    saved = await stored(lifecycle.orderId)
    expect(saved?.paymentTarget).toEqual({ type: "manual" })
    expect(
      await replaceOrderPaymentTarget("no-such-order", { type: "manual" })
    ).toEqual({ status: "missing", lifecycle: null })
  })

  it("money-path batch 35: replacing the target is refused while a payment claim is held, even if the status reads failed (was: allowed)", async () => {
    const lifecycle = await seed({
      paymentStatus: "failed",
      invoiceStatus: "failed",
      paymentClaimId: "claim-1",
      paymentClaimLeaseExpiresAt: Date.now() + 10_000,
      walletPaymentAttemptId: "11111111-1111-4111-8111-111111111111",
      paymentTarget: { type: "wallet", walletId: "w-1", providerId: "nwc" },
    })
    expect(
      (await replaceOrderPaymentTarget(lifecycle.orderId, { type: "webln" }))
        .status
    ).toBe("unsafe_state")
    expect(await stored(lifecycle.orderId)).toEqual(lifecycle)
  })

  it("records a preparation failure without ever holding a claim", async () => {
    const lifecycle = await seed()
    const result = await recordOrderPaymentPreparationFailure(
      claimInput(lifecycle),
      "Could not remember the claim."
    )
    expect(result.status).toBe("recorded")
    const saved = await stored(lifecycle.orderId)
    expect(saved?.invoiceStatus).toBe("failed")
    expect(saved?.paymentStatus).toBe("failed")
    expect(saved?.lastError).toBe("Could not remember the claim.")
    expect(saved?.paymentClaimId).toBeUndefined()

    const claimedElsewhere = await seed({ paymentClaimId: "claim-9" })
    expect(
      (
        await recordOrderPaymentPreparationFailure(
          claimInput(claimedElsewhere),
          "x"
        )
      ).status
    ).toBe("unsafe_state")
  })

  it("replaces the merchant's Lightning address and claims in one step, only after a definite failure with no payment evidence", async () => {
    const lifecycle = await seed({
      invoiceStatus: "failed",
      paymentStatus: "failed",
    })
    const result = await claimOrderLifecycleUpdatedAddressPayment(
      claimInput(lifecycle),
      lifecycle.updatedAt,
      " New@Wallet.Example "
    )
    expect(result.status).toBe("claimed")
    const saved = await stored(lifecycle.orderId)
    expect(saved?.merchantLightningAddress).toBe("new@wallet.example")
    expect(saved?.paymentClaimId).toBe("claim-1")
    expect(saved?.updatedAt).toBeGreaterThan(lifecycle.updatedAt)

    const status = async (
      overrides: Partial<OrderLifecycle>,
      address = "new@wallet.example",
      revisionOffset = 0
    ) => {
      const row = await seed({
        invoiceStatus: "failed",
        paymentStatus: "failed",
        ...overrides,
      })
      return (
        await claimOrderLifecycleUpdatedAddressPayment(
          claimInput(row),
          row.updatedAt + revisionOffset,
          address
        )
      ).status
    }
    expect(await status({}, "merchant@wallet.example")).toBe("unsafe_state")
    expect(await status({}, "not-an-address")).toBe("unsafe_state")
    expect(await status({}, "new@wallet.example", 1)).toBe("snapshot_mismatch")
    expect(await status({ paymentStatus: "not_started" })).toBe("unsafe_state")
    expect(await status({ invoice: "lnbc-left-behind" })).toBe("unsafe_state")
    expect(await status({ preimage: PREIMAGE })).toBe("unsafe_state")
    expect(await status({ checkoutMode: "pay_later" })).toBe("unsafe_state")

    const withAttempt = await seed({
      invoiceStatus: "failed",
      paymentStatus: "failed",
    })
    await testDb.paymentAttempts.put(attemptFor(withAttempt))
    expect(
      (
        await claimOrderLifecycleUpdatedAddressPayment(
          claimInput(withAttempt),
          withAttempt.updatedAt,
          "new@wallet.example"
        )
      ).status
    ).toBe("unsafe_state")
  })

  it("moves a failed anonymous zap to a private claim atomically", async () => {
    const lifecycle = await seed({
      checkoutMode: "anonymous_public_zap",
      publicZapSigner: "anon",
      zapContent: "Public message",
      invoiceStatus: "failed",
      paymentStatus: "failed",
    })
    const result = await claimOrderLifecyclePrivateFallbackPayment(
      claimInput(lifecycle, { zapContent: "" })
    )
    expect(result.status).toBe("claimed")
    const saved = await stored(lifecycle.orderId)
    expect(saved?.checkoutMode).toBe("private_checkout")
    expect(saved?.publicZapSigner).toBeUndefined()
    expect(saved?.publicZapFallback).toBe(true)
    expect(saved?.zapContent).toBe("")
    expect(saved?.paymentClaimId).toBe("claim-1")

    const shopperZap = await seed({
      checkoutMode: "public_zap",
      invoiceStatus: "failed",
      paymentStatus: "failed",
    })
    expect(
      (await claimOrderLifecyclePrivateFallbackPayment(claimInput(shopperZap)))
        .status
    ).toBe("unsafe_state")
    const notFailed = await seed({ checkoutMode: "anonymous_public_zap" })
    expect(
      (await claimOrderLifecyclePrivateFallbackPayment(claimInput(notFailed)))
        .status
    ).toBe("unsafe_state")
  })
})

describe("legacy rows without a claim token", () => {
  const stale = Date.now() - LEGACY_ORDER_PAYMENT_RECOVERY_GRACE_MS - 1

  it("classifies which unclaimed states count as interrupted", () => {
    const check = (overrides: Partial<OrderLifecycle>) =>
      isLegacyInterruptedOrderPayment({
        paymentStatus: "not_started",
        invoiceStatus: "not_requested",
        proofDeliveryStatus: "not_started",
        ...overrides,
      })
    expect(
      check({ paymentStatus: "paying", invoiceStatus: "requesting" })
    ).toBe(true)
    expect(check({ paymentStatus: "paying", invoiceStatus: "received" })).toBe(
      true
    )
    expect(
      check({ paymentStatus: "paid", proofDeliveryStatus: "pending" })
    ).toBe(true)
    expect(
      check({
        paymentStatus: "paid",
        proofDeliveryStatus: "pending",
        proofDeliveryClaimId: "proof-a",
      })
    ).toBe(false)
    expect(check({ invoiceStatus: "requesting" })).toBe(false)
  })

  it("waits five minutes since the last update, then recovers by what evidence exists", async () => {
    const fresh = await seed({
      paymentStatus: "paying",
      invoiceStatus: "requesting",
      updatedAt: Date.now(),
    })
    expect(
      (await reconcileLegacyInterruptedOrderPayment(fresh.orderId)).status
    ).toBe("not_stale")

    const noInvoice = await seed({
      paymentStatus: "paying",
      invoiceStatus: "requesting",
      updatedAt: stale,
    })
    expect(
      (await reconcileLegacyInterruptedOrderPayment(noInvoice.orderId)).status
    ).toBe("recovered_before_payment")
    expect((await stored(noInvoice.orderId))?.paymentStatus).toBe("failed")

    const withInvoice = await seed({
      paymentStatus: "paying",
      invoiceStatus: "received",
      invoice: "lnbc-legacy",
      updatedAt: stale,
    })
    expect(
      (await reconcileLegacyInterruptedOrderPayment(withInvoice.orderId)).status
    ).toBe("marked_ambiguous")
    expect((await stored(withInvoice.orderId))?.paymentStatus).toBe("ambiguous")

    const withProof = await seed({
      paymentStatus: "paying",
      invoiceStatus: "received",
      invoice: "lnbc-legacy",
      preimage: PREIMAGE,
      updatedAt: stale,
    })
    expect(
      (await reconcileLegacyInterruptedOrderPayment(withProof.orderId)).status
    ).toBe("restored_paid")
    const saved = await stored(withProof.orderId)
    expect(saved?.paymentStatus).toBe("paid")
    expect(saved?.proofDeliveryStatus).toBe("retry_needed")

    const claimed = await seed({
      paymentStatus: "paying",
      invoiceStatus: "requesting",
      paymentClaimId: "claim-1",
      updatedAt: stale,
    })
    expect(
      (await reconcileLegacyInterruptedOrderPayment(claimed.orderId)).status
    ).toBe("not_legacy_interrupted")
  })

  it("PINNED: a legacy row already marked paid with a pending proof and an invoice is kept as paid without any proof of payment", async () => {
    const lifecycle = await seed({
      paymentStatus: "paid",
      invoiceStatus: "received",
      proofDeliveryStatus: "pending",
      invoice: "lnbc-legacy",
      updatedAt: stale,
    })
    const result = await reconcileLegacyInterruptedOrderPayment(
      lifecycle.orderId
    )
    expect(result.status).toBe("restored_paid")
    expect((await stored(lifecycle.orderId))?.proofDeliveryStatus).toBe(
      "retry_needed"
    )
  })

  it("money-path batch 35: a legacy row marked paid with a pending proof but no invoice stays paid and is never payable again (was: turned back into a failed, payable order)", async () => {
    const lifecycle = await seed({
      paymentStatus: "paid",
      invoiceStatus: "received",
      proofDeliveryStatus: "pending",
      updatedAt: stale,
    })
    const result = await reconcileLegacyInterruptedOrderPayment(
      lifecycle.orderId
    )
    expect(result.status).toBe("restored_paid")
    const saved = await stored(lifecycle.orderId)
    expect(saved?.paymentStatus).toBe("paid")
    expect(saved?.proofDeliveryStatus).toBe("retry_needed")
    expect(getOrderLifecyclePaymentAdmission(saved, claimInput(saved!))).toBe(
      "unsafe_state"
    )

    // A public zap marked paid with no invoice and no receipt is held as
    // unclear, not made payable either.
    const zap = await seed({
      checkoutMode: "public_zap",
      publicZapSigner: "shopper",
      paymentStatus: "paid",
      invoiceStatus: "received",
      proofDeliveryStatus: "pending",
      updatedAt: stale,
    })
    expect(
      (await reconcileLegacyInterruptedOrderPayment(zap.orderId)).status
    ).toBe("marked_ambiguous")
    expect((await stored(zap.orderId))?.paymentStatus).toBe("ambiguous")
  })

  it("money-path batch 35: restoring a legacy row from a saved attempt keeps the attempt's zap receipt (was: dropped)", async () => {
    const { invoice, paymentHash } = invoiceFixture()
    const lifecycle = await seed({
      checkoutMode: "public_zap",
      publicZapSigner: "shopper",
      paymentStatus: "paying",
      invoiceStatus: "received",
      zapReceiptStatus: "waiting",
      invoice,
      zapRequestId: "f".repeat(64),
      updatedAt: stale,
    })
    await testDb.paymentAttempts.put(
      attemptFor(lifecycle, {
        invoice,
        paymentHash,
        zapRequestId: "f".repeat(64),
        zapReceiptId: "d".repeat(64),
      })
    )
    expect(
      (await reconcileLegacyInterruptedOrderPayment(lifecycle.orderId)).status
    ).toBe("restored_paid")
    const saved = await stored(lifecycle.orderId)
    expect(saved?.paymentStatus).toBe("paid")
    expect(saved?.zapReceiptId).toBe("d".repeat(64))
    expect(saved?.zapReceiptStatus).toBe("observed")
  })
})

describe("unfenced writes and housekeeping", () => {
  it("money-path batch 35: patchOrderLifecycle writes only the recovery marker and the delivery notice; it can no longer mark paid or turn paid into failed (was: any field)", async () => {
    const lifecycle = await seed()
    // @ts-expect-error payment state is not a patchable field
    await patchOrderLifecycle(lifecycle.orderId, { paymentStatus: "paid" })
    expect((await stored(lifecycle.orderId))?.paymentStatus).toBe("not_started")

    const paid = await seed({
      paymentStatus: "paid",
      invoiceStatus: "received",
      checkoutRecoveryPending: true,
    })
    const patched = await patchOrderLifecycle(paid.orderId, {
      checkoutRecoveryPending: false,
      deliveryNotice: "Sent to 2 relays.",
      paymentStatus: "failed",
      invoiceStatus: "failed",
      paymentClaimId: "claim-x",
      phase: "completed",
    } as Parameters<typeof patchOrderLifecycle>[1])
    const saved = await stored(paid.orderId)
    expect(patched).toEqual(saved!)
    expect(saved?.paymentStatus).toBe("paid")
    expect(saved?.invoiceStatus).toBe("received")
    expect(saved?.paymentClaimId).toBeUndefined()
    expect(saved?.phase).toBe("in_progress")
    expect(saved?.checkoutRecoveryPending).toBe(false)
    expect(saved?.deliveryNotice).toBe("Sent to 2 relays.")
    expect(saved?.createdAt).toBe(paid.createdAt)
  })

  it("money-path batch 35: patchOrderLifecycle runs in one transaction, so an overlapping payment claim or patch is not lost (was: one update lost)", async () => {
    const lifecycle = await seed()
    await Promise.all([
      patchOrderLifecycle(lifecycle.orderId, { deliveryNotice: "first" }),
      claimOrderLifecyclePayment(claimInput(lifecycle)),
      patchOrderLifecycle(lifecycle.orderId, {
        checkoutRecoveryPending: false,
      }),
    ])
    const saved = await stored(lifecycle.orderId)
    expect(saved?.deliveryNotice).toBe("first")
    expect(saved?.checkoutRecoveryPending).toBe(false)
    expect(saved?.paymentClaimId).toBe("claim-1")
    expect(saved?.invoiceStatus).toBe("requesting")
    expect(
      await patchOrderLifecycle("no-such-order", { deliveryNotice: "x" })
    ).toBeUndefined()
  })

  it("lists a buyer's orders newest activity first", async () => {
    const listBuyer = "e".repeat(64)
    const older = await seed({ buyerPubkey: listBuyer, updatedAt: 1_000 })
    const newer = await seed({ buyerPubkey: listBuyer, updatedAt: 2_000 })
    expect(
      (await listOrderLifecycles(listBuyer)).map((row) => row.orderId)
    ).toEqual([newer.orderId, older.orderId])
  })

  it("guest order data expires 24 hours after creation, or at an earlier session deadline, and is pruned with its attempt and messages", async () => {
    const day = 24 * 60 * 60 * 1_000
    const guest = {
      buyerIdentityKind: "guest_ephemeral",
      createdAt: 1_000_000,
    } as const
    expect(isGuestOrderDataExpired(guest, 1_000_000 + day - 1)).toBe(false)
    expect(isGuestOrderDataExpired(guest, 1_000_000 + day)).toBe(true)
    expect(
      isGuestOrderDataExpired(
        { ...guest, guestSessionExpiresAt: 1_000_500 },
        1_000_500
      )
    ).toBe(true)
    // A deadline that is not after creation, or is beyond 24 h, expires at once.
    expect(
      isGuestOrderDataExpired({ ...guest, guestSessionExpiresAt: 999_999 }, 0)
    ).toBe(true)
    expect(
      isGuestOrderDataExpired(
        { ...guest, guestSessionExpiresAt: 1_000_000 + day + 1 },
        0
      )
    ).toBe(true)
    expect(
      isGuestOrderDataExpired(
        { buyerIdentityKind: "signed_in", createdAt: 0 },
        Number.MAX_SAFE_INTEGER
      )
    ).toBe(false)

    const now = Date.now()
    const expired = await seed({
      buyerIdentityKind: "guest_ephemeral",
      createdAt: now - day - 1,
      paymentStatus: "paid",
      preimage: PREIMAGE,
    })
    const kept = await seed({
      buyerIdentityKind: "guest_ephemeral",
      createdAt: now,
    })
    await testDb.paymentAttempts.put(attemptFor(expired))
    expect(await pruneExpiredGuestOrderData(now)).toBeGreaterThanOrEqual(1)
    expect(await stored(expired.orderId)).toBeUndefined()
    expect(await testDb.paymentAttempts.get(expired.orderId)).toBeUndefined()
    expect(await stored(kept.orderId)).toBeDefined()
  })
})
