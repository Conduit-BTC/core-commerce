/**
 * Scenario tests: the buyer's order actions in
 * `packages/core/src/engine/shop/order-tracking`, copied from the Orders
 * screen (`templates/shop/src/routes/orders.tsx`) ahead of the screen switching
 * to them.
 *
 * Each scenario builds the order as the screen renders it (view-model and
 * action flags), then runs the engine action the screen's button runs. The
 * real payment service and lifecycle repository run against in-memory
 * IndexedDB; the LNURL provider, the wallet, the proof publish, the merchant
 * address check and the relay delivery retry are fakes passed in as
 * dependencies. WebSocket and fetch throw, so nothing leaves the machine.
 * Every case uses a fresh order id (the payment service keeps per-order
 * module state). Tests whose name starts with "PINNED" record behaviour that
 * looks surprising or risky.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  spyOn,
} from "bun:test"
import { createHash } from "node:crypto"
import {
  buildOrderViewModel,
  canSubmitExternalPaymentReport,
  checkMerchantInvoiceUse,
  claimExternalOrderPaymentProof,
  confirmBuyerPaymentAddressUpdate,
  continueAcceptedBuyerCheckout,
  decodeLightningInvoiceMetadata,
  deriveBuyerOrderActions,
  deriveOrderHeaderStatus,
  getPaymentEvidenceLabel,
  listCheckoutOrderAttemptIds,
  parseOrderMessageRumorEvent,
  payBuyerMerchantInvoice,
  payCheckoutInvoice,
  prepareBuyerMerchantInvoice,
  rememberCheckoutOrderAttempt,
  renewExpiredBuyerInvoice,
  reportBuyerExternalPayment,
  reportPriorExpiredBuyerInvoice,
  resendBuyerOrderProof,
  retryBuyerOrderPayment,
  retryStagedOrderDelivery,
  runOrderPayment,
  type BuyerOrderActionDependencies,
  type BuyerOrderCart,
  type BuyerOrderScope,
  type BuyerPaymentChoice,
  type CartItem,
  type OrderLifecycle,
  type OrderPaymentAddressUpdate,
  type OrderPaymentDependencies,
  type OrderPaymentTarget,
  type OrderViewModel,
  type ParsedOrderMessage,
  type PrivateMessageEvent,
} from "../packages/core/src/internal"
import { db } from "../packages/core/src/platform-web/storage-dexie/database"
import * as orderPublish from "../packages/core/src/engine/shop/order-publish"
import type { CommerceInboxSnapshot } from "../packages/core/src/engine/messaging/commerce-inbox"
import { projectCommerceInbox } from "../packages/core/src/engine/catalog/commerce"
import {
  deriveProtectedReadPresentationState,
  holdProtectedReadStateWhileOpening,
  isCommerceInboxFirstReadRunning,
} from "../packages/core/src/engine/runtime/protected-read-state"
import { getProtectedInboxNoticePresentation } from "../packages/ui/src/protected-inbox-presentation"
import { buildOrderTimeline } from "../templates/shop/src/lib/order-view"
import {
  fixture,
  installOrderPaymentTestDb,
  invoiceFixture,
  realPreimages,
  type PayResult,
} from "./support/order-payment-fixture"
import {
  bolt11PaymentHashField,
  bolt11PlainDescriptionField,
} from "./support/bolt11-fixture"
import {
  bolt11PaymentSecretField,
  makeSignedBolt11Fixture,
} from "./support/signed-bolt11-fixture"
import { stubFetch } from "./support/fetch-stub"

installOrderPaymentTestDb()

// --- Network guard ---------------------------------------------------------

const originalSocket = globalThis.WebSocket
const originalFetch = globalThis.fetch
let unexpectedNetwork = 0
beforeAll(() => {
  globalThis.WebSocket = class {
    constructor() {
      unexpectedNetwork++
      throw new Error("Real sockets are forbidden in buyer order scenarios")
    }
  } as unknown as typeof WebSocket
  globalThis.fetch = stubFetch(async () => {
    unexpectedNetwork++
    throw new Error("Real fetch is forbidden in buyer order scenarios")
  })
})
afterEach(() => {
  expect(unexpectedNetwork).toBe(0)
})
afterAll(() => {
  globalThis.WebSocket = originalSocket
  globalThis.fetch = originalFetch
})

// --- Order as the screen renders it ----------------------------------------

/** The fixture's participants (`tests/support/order-payment-fixture.ts`). */
const BUYER = "a".repeat(64)
const MERCHANT = "b".repeat(64)
const WALLET: OrderPaymentTarget = {
  type: "wallet",
  walletId: "wallet-1",
  providerId: "nwc",
}
const MANUAL: OrderPaymentTarget = { type: "manual" }

let sequence = 0
/** A merchant status message for one order, as the inbox parses it. */
function merchantStatus(orderId: string, value: string): ParsedOrderMessage {
  sequence += 1
  return parseOrderMessageRumorEvent({
    id: sequence.toString(16).padStart(64, "0"),
    pubkey: MERCHANT,
    created_at: 1_700_000_000 + sequence,
    content: JSON.stringify({ status: value }),
    tags: [
      ["p", BUYER],
      ["type", "status_update"],
      ["order", orderId],
      ["status", value],
    ],
  } as never)
}

type ScopeOptions = {
  deps?: BuyerOrderActionDependencies
  messages?: ParsedOrderMessage[]
  /** Answers each buyer-session check; defaults to always current. */
  session?: () => boolean
  /** The latest committed view; defaults to the rendered one. */
  currentView?: (rendered: OrderViewModel) => OrderViewModel
}

/** Read the saved order and build the scope the Orders screen would pass. */
async function renderOrder(orderId: string, options: ScopeOptions = {}) {
  const lifecycle = await db.orderLifecycles.get(orderId)
  const view = buildOrderViewModel({
    orderId,
    merchantPubkey: MERCHANT,
    lifecycle,
    messages: options.messages,
  })
  const flags = deriveBuyerOrderActions({
    vm: view,
    lifecycle,
    conversationMessages: options.messages,
  })
  const events = {
    notices: [] as Array<string | null>,
    addressUpdates: [] as OrderPaymentAddressUpdate[],
    refreshes: 0,
  }
  const currentView = options.currentView?.(view) ?? view
  const scope: BuyerOrderScope = {
    orderId,
    merchantPubkey: MERCHANT,
    buyerPubkey: BUYER,
    guestIdentity: null,
    authenticatedPubkey: BUYER,
    lifecycle,
    view,
    flags,
    actionsReady: true,
    signerReady: true,
    shouldContinueBuyerSession: () => options.session?.() ?? true,
    shouldContinueAccountRead: () => true,
    isViewMounted: () => true,
    getCurrentView: () => currentView,
    refreshLifecycles: async () => {
      events.refreshes += 1
    },
    setNotice: (message) => {
      events.notices.push(message)
    },
    requestAddressUpdate: (update) => {
      events.addressUpdates.push(update)
    },
    deps: options.deps,
  }
  return { scope, flags, view, events }
}

/** The buyer picked `target` in the payment selector and the device can use it. */
function choose(target: OrderPaymentTarget): BuyerPaymentChoice {
  return {
    retryTarget: target,
    storedTarget: target,
    hasPaymentWallet: target.type === "wallet",
    canTryNwc: target.type === "wallet",
    weblnAvailable: false,
    formatSats: (sats) => `${sats} sats`,
  }
}

/** Fixture fakes, with manual targets sent through the real payment rail. */
function realManualRail(
  dependencies: Partial<OrderPaymentDependencies>
): Partial<OrderPaymentDependencies> {
  const wallet = dependencies.payCheckoutInvoice!
  return {
    ...dependencies,
    payCheckoutInvoice: (params) =>
      params.paymentTarget.type === "manual"
        ? payCheckoutInvoice(params)
        : wallet(params),
  }
}

/** A recording cart fake (`useCart()` as rendered). */
function cartWith(items: CartItem[]) {
  const record = {
    captured: [] as Array<{ purchaseId: string; items: CartItem[] }>,
    consumed: [] as unknown[],
  }
  const cart: BuyerOrderCart = {
    items,
    capturePurchase: async (purchaseId, purchaseItems) => {
      record.captured.push({ purchaseId, items: purchaseItems })
      return { purchaseId, reviewFingerprint: "reviewed", allocations: [] }
    },
    consumePurchase: async (claim) => {
      record.consumed.push(claim)
    },
  }
  return { cart, record }
}

const ORDER_ITEM: OrderLifecycle["items"][number] = {
  productId: `30402:${MERCHANT}:widget`,
  quantity: 1,
  priceAtPurchase: 100,
  currency: "SATS",
}
const CART_ITEM: CartItem = {
  productId: ORDER_ITEM.productId,
  merchantPubkey: MERCHANT,
  title: "Widget",
  price: 100,
  currency: "SATS",
  quantity: 1,
}

/** A signed fixture invoice for the fixture total that expired an hour ago. */
function expiredInvoice(fill: number) {
  const preimage = new Uint8Array(32).fill(fill)
  return makeSignedBolt11Fixture({
    hrp: "lnbc1000n",
    createdAt: Math.floor(Date.now() / 1000) - 2 * 60 * 60,
    fields: [
      bolt11PaymentHashField(
        new Uint8Array(createHash("sha256").update(preimage).digest())
      ),
      bolt11PaymentSecretField(),
      bolt11PlainDescriptionField(),
    ],
  })
}

/** A recording proof publish that succeeds. */
function publishRecorder() {
  const rumors: PrivateMessageEvent[] = []
  const publishBuyerOrderMessage = (async (rumor: PrivateMessageEvent) => {
    rumors.push(rumor)
    return {
      buyerSelfCopyError: null,
      localCacheError: null,
      deliveryRoute: "declared_inbox",
      companionNotification: Promise.resolve("not_required"),
    }
  }) as unknown as OrderPaymentDependencies["publishBuyerOrderMessage"]
  return { rumors, publishBuyerOrderMessage }
}

/** A wallet payment that fails once with nothing sent, then pays. */
async function failedWalletOrder() {
  let attempts = 0
  const f = await fixture({
    pay: async (invoice) => {
      attempts += 1
      return attempts === 1
        ? {
            status: "retryable_failure",
            phase: "before_publish",
            reason: "Insufficient balance.",
          }
        : {
            status: "paid",
            rail: "wallet",
            preimage: realPreimages.get(invoice)!,
          }
    },
  })
  await runOrderPayment(f.context, f.dependencies)
  return f
}

// --- T1 --------------------------------------------------------------------

describe("T1 retry after a failed wallet payment", () => {
  it("offers the retry, requests one new invoice and pays it with the saved wallet idempotency key", async () => {
    const f = await failedWalletOrder()
    const failed = await f.saved()
    expect(failed?.paymentStatus).toBe("failed")
    expect(failed?.walletPaymentAttemptId).toBeDefined()

    const { scope, flags, events } = await renderOrder(f.context.orderId, {
      deps: f.dependencies,
    })
    expect(flags.showRetryPayment).toBe(true)
    expect(flags.showPaymentRecoveryAction).toBe(true)

    await retryBuyerOrderPayment(scope, choose(WALLET))

    expect(f.calls.invoicesRequested).toHaveLength(2)
    expect(f.calls.invoicesPaid).toEqual(f.calls.invoicesRequested)
    expect(f.calls.idempotencyKeys).toEqual([
      failed!.walletPaymentAttemptId,
      failed!.walletPaymentAttemptId,
    ])
    const saved = await f.saved()
    expect(saved?.paymentStatus).toBe("paid")
    expect(saved?.invoice).toBe(f.calls.invoicesRequested[1])
    expect(f.calls.proofs).toHaveLength(1)
    expect(events.notices).toEqual([null])
    expect(events.addressUpdates).toEqual([])
  })

  it("choosing manual payment clears the wallet attempt, stores a manual invoice and never calls the wallet again", async () => {
    const f = await failedWalletOrder()
    const { scope } = await renderOrder(f.context.orderId, {
      deps: realManualRail(f.dependencies),
    })

    await retryBuyerOrderPayment(scope, choose(MANUAL))

    const saved = await f.saved()
    expect(saved?.paymentTarget).toEqual(MANUAL)
    expect(saved?.walletPaymentAttemptId).toBeUndefined()
    expect(saved?.invoiceStatus).toBe("manual_required")
    expect(saved?.paymentStatus).toBe("manual_required")
    expect(saved?.invoice).toBe(f.calls.invoicesRequested[1])
    // Only the first, failed attempt reached the wallet.
    expect(f.calls.invoicesPaid).toEqual([f.calls.invoicesRequested[0]])
    expect(f.calls.proofs).toHaveLength(0)
  })

  it("when the merchant address cannot be checked, shows a notice, retries with the saved address, then clears the notice", async () => {
    const f = await failedWalletOrder()
    f.dependencies.checkOrderPaymentAddressUpdate = async () => ({
      status: "unavailable",
    })
    const { scope, events } = await renderOrder(f.context.orderId, {
      deps: f.dependencies,
    })

    await retryBuyerOrderPayment(scope, choose(WALLET))

    expect(events.notices).toEqual([
      "We couldn't check for an updated merchant address. This retry uses the saved address.",
      null,
    ])
    expect((await f.saved())?.paymentStatus).toBe("paid")
    expect(f.calls.invoicesRequested).toHaveLength(2)
  })
})

// --- T2 --------------------------------------------------------------------

const NEW_ADDRESS = "merchant-new@wallet.example"

/** The merchant's profile now names NEW_ADDRESS; orders already on it are unchanged. */
const addressMovedToNew: OrderPaymentDependencies["checkOrderPaymentAddressUpdate"] =
  async (lifecycle) =>
    lifecycle.merchantLightningAddress === NEW_ADDRESS
      ? { status: "unchanged" }
      : {
          status: "updated",
          update: {
            orderId: lifecycle.orderId,
            merchantPubkey: lifecycle.merchantPubkey,
            previousAddress: lifecycle.merchantLightningAddress!,
            newAddress: NEW_ADDRESS,
            expectedUpdatedAt: lifecycle.updatedAt,
          },
        }

/** An order whose first invoice request failed, so no invoice is kept. */
async function failedInvoiceRequestOrder() {
  const f = await fixture()
  const requestInvoice = f.dependencies.requestCheckoutLnurlInvoice!
  let requests = 0
  f.dependencies.requestCheckoutLnurlInvoice = async (...args) => {
    requests += 1
    if (requests === 1) throw new Error("The merchant's wallet did not answer.")
    return requestInvoice(...args)
  }
  await runOrderPayment(f.context, f.dependencies)
  return f
}

describe("T2 the merchant changed the payment address", () => {
  it("asks the buyer to confirm the new address without requesting an invoice, then pays the new address once confirmed", async () => {
    const f = await failedInvoiceRequestOrder()
    const failed = await f.saved()
    expect(failed?.paymentStatus).toBe("failed")
    expect(failed?.invoiceStatus).toBe("failed")
    expect(failed?.invoice).toBeUndefined()
    f.dependencies.checkOrderPaymentAddressUpdate = addressMovedToNew
    const deps = realManualRail(f.dependencies)

    const first = await renderOrder(f.context.orderId, { deps })
    await retryBuyerOrderPayment(first.scope, choose(MANUAL))

    expect(first.events.addressUpdates).toHaveLength(1)
    const pending = first.events.addressUpdates[0]!
    expect(pending).toMatchObject({
      orderId: f.context.orderId,
      previousAddress: "merchant@wallet.example",
      newAddress: NEW_ADDRESS,
    })
    expect(f.calls.invoicesRequested).toHaveLength(0)
    const persisted = await f.saved()
    expect(persisted?.paymentTarget).toEqual(MANUAL)
    expect(persisted?.merchantLightningAddress).toBe("merchant@wallet.example")
    expect(first.events.notices).toEqual([])

    // The dialog's "Use updated address and retry", from the next render.
    const second = await renderOrder(f.context.orderId, { deps })
    await confirmBuyerPaymentAddressUpdate(
      second.scope,
      choose(MANUAL),
      pending
    )

    expect(f.calls.invoicesRequested).toHaveLength(1)
    const saved = await f.saved()
    expect(saved?.merchantLightningAddress).toBe(NEW_ADDRESS)
    expect(saved?.invoice).toBe(f.calls.invoicesRequested[0])
    expect(saved?.paymentStatus).toBe("manual_required")
  })

  it("refuses with the exact message when the address changed in a way the order cannot follow", async () => {
    const f = await failedInvoiceRequestOrder()
    f.dependencies.checkOrderPaymentAddressUpdate = async () => ({
      status: "current_address_changed",
    })
    const { scope, events } = await renderOrder(f.context.orderId, {
      deps: f.dependencies,
    })

    await expect(retryBuyerOrderPayment(scope, choose(WALLET))).rejects.toThrow(
      "The merchant's payment address changed. This order cannot safely switch addresses. Contact the merchant before retrying. No invoice was requested."
    )
    expect(f.calls.invoicesRequested).toHaveLength(0)
    expect(events.addressUpdates).toEqual([])
    expect((await f.saved())?.paymentStatus).toBe("failed")
  })

  // Devin, #77: the address check's "unheld" answer fell through to the
  // payment service, which refused before any wallet call, and its message
  // was dropped: nothing happened and the buyer was not told why. "Not
  // eligible" was dropped the same way.
  for (const [status, message] of [
    [
      "current_profile_unheld",
      "The merchant's newest profile could not be read from relays. Check the merchant's payment address on Orders before retrying. No payment was attempted.",
    ],
    [
      "not_eligible",
      "This order no longer accepts payment with its saved Lightning address.",
    ],
  ] as const) {
    it(`${status}: refuses with the payment service's message and asks no wallet`, async () => {
      const f = await failedWalletOrder()
      const before = await f.saved()
      f.dependencies.checkOrderPaymentAddressUpdate = async () => ({ status })
      const { scope, events } = await renderOrder(f.context.orderId, {
        deps: f.dependencies,
      })

      await expect(
        retryBuyerOrderPayment(scope, choose(WALLET))
      ).rejects.toThrow(message)
      expect(f.calls.invoicesRequested).toHaveLength(1)
      expect(f.calls.invoicesPaid).toHaveLength(1)
      expect(events.addressUpdates).toEqual([])
      expect((await f.saved())?.paymentStatus).toBe("failed")
      expect((await f.saved())?.invoice).toBe(before?.invoice)
    })
  }
})

// --- T3 --------------------------------------------------------------------

describe("T3 refund requested, and cancelled", () => {
  for (const status of ["refund_requested", "cancelled"] as const) {
    it(`${status}: no new payment and no invoice use; a payment already made can still be reported`, async () => {
      const f = await fixture({
        pay: async () => ({
          status: "manual_required",
          reason: "Pay with a Lightning wallet.",
        }),
      })
      await runOrderPayment(f.context, f.dependencies)
      const before = await f.saved()
      expect(before?.paymentStatus).toBe("manual_required")
      const messages = [merchantStatus(f.context.orderId, status)]
      const { scope, flags, view } = await renderOrder(f.context.orderId, {
        deps: f.dependencies,
        messages,
      })
      expect(view.merchantStatus).toBe(status)
      expect(flags.showRetryPayment).toBe(false)
      expect(flags.showPaymentRecoveryAction).toBe(false)
      expect(flags.showExternalWallet).toBe(false)
      expect(flags.manualInvoiceAccess).toBe("report_only")

      await expect(
        retryBuyerOrderPayment(scope, choose(WALLET))
      ).rejects.toThrow("This order no longer accepts a new payment attempt.")
      expect(f.calls.invoicesRequested).toHaveLength(1)
      expect(await f.saved()).toEqual(before)

      expect(checkMerchantInvoiceUse(scope)).toEqual({
        ok: false,
        reason: "This order no longer accepts payment.",
      })

      // No signer is connected, so the real proof publish fails and is queued.
      await reportBuyerExternalPayment(scope)
      const reported = await f.saved()
      expect(reported?.paymentStatus).toBe("paid")
      expect(reported?.invoice).toBe(before?.invoice)
      expect(reported?.preimage).toBeUndefined()
      expect(reported?.proofDeliveryStatus).toBe("retry_needed")
      expect(reported?.lastError).toBe("Proof delivery failed")
    })
  }
})

// --- T4 --------------------------------------------------------------------

/** An accepted order whose checkout closed before payment started. */
async function acceptedUnpaidOrder() {
  return fixture({
    lifecycle: { checkoutRecoveryPending: true, items: [ORDER_ITEM] },
  })
}

describe("T4 continue an accepted checkout", () => {
  it("pays once, then consumes the matching cart purchase and finishes the recovery", async () => {
    const f = await acceptedUnpaidOrder()
    const { cart, record } = cartWith([CART_ITEM])
    const { scope, flags, events } = await renderOrder(f.context.orderId, {
      deps: f.dependencies,
    })
    expect(flags.showContinueAcceptedCheckout).toBe(true)
    expect(flags.showPaymentRecoveryAction).toBe(true)
    expect(flags.showFinishAcceptedOrderRecovery).toBe(false)

    await continueAcceptedBuyerCheckout(scope, choose(WALLET), cart)

    expect(f.calls.invoicesPaid).toHaveLength(1)
    expect(record.captured).toHaveLength(1)
    expect(record.captured[0]!.items).toEqual([CART_ITEM])
    expect(record.consumed).toEqual([
      {
        purchaseId: record.captured[0]!.purchaseId,
        reviewFingerprint: "reviewed",
        allocations: [],
      },
    ])
    const saved = await f.saved()
    expect(saved?.paymentStatus).toBe("paid")
    expect(saved?.checkoutRecoveryPending).toBe(false)
    expect(events.refreshes).toBe(1)
  })

  it("known issues 17: a buyer session that ends right after the cart purchase is consumed still clears the recovery, so it never points at a purchase that left the cart (was pinned: the recovery was put back)", async () => {
    const f = await acceptedUnpaidOrder()
    rememberCheckoutOrderAttempt(f.context.orderId)
    const { cart, record } = cartWith([CART_ITEM])
    // The buyer session is current until the purchase is consumed.
    let consumed = false
    const consume = cart.consumePurchase
    cart.consumePurchase = async (claim) => {
      await consume(claim)
      consumed = true
    }
    const { scope, events } = await renderOrder(f.context.orderId, {
      deps: f.dependencies,
      session: () => !consumed,
    })

    await continueAcceptedBuyerCheckout(scope, choose(WALLET), cart)

    const saved = await f.saved()
    expect(saved?.paymentStatus).toBe("paid")
    expect(saved?.checkoutRecoveryPending).toBe(false)
    expect(record.consumed).toHaveLength(1)
    expect(listCheckoutOrderAttemptIds()).not.toContain(f.context.orderId)
    expect(events.refreshes).toBe(1)
  })

  it("a buyer session that ends before the consume leaves the purchase and the recovery for the next visit", async () => {
    const f = await acceptedUnpaidOrder()
    rememberCheckoutOrderAttempt(f.context.orderId)
    const { cart, record } = cartWith([CART_ITEM])
    // The buyer session is current until the purchase is captured.
    let captured = false
    const capture = cart.capturePurchase
    cart.capturePurchase = async (purchaseId, items) => {
      captured = true
      return capture(purchaseId, items)
    }
    const { scope, events } = await renderOrder(f.context.orderId, {
      deps: f.dependencies,
      session: () => !captured,
    })

    await expect(
      continueAcceptedBuyerCheckout(scope, choose(WALLET), cart)
    ).rejects.toThrow(
      "The buyer session changed. Reopen this order to continue."
    )
    const saved = await f.saved()
    expect(saved?.paymentStatus).toBe("paid")
    expect(saved?.checkoutRecoveryPending).toBe(true)
    expect(record.consumed).toHaveLength(0)
    expect(listCheckoutOrderAttemptIds()).toContain(f.context.orderId)
    expect(events.refreshes).toBe(0)
  })

  it("PINNED: when the merchant address changed, asks to confirm it and also reports that payment did not start, leaving the cart and the recovery alone", async () => {
    const f = await acceptedUnpaidOrder()
    f.dependencies.checkOrderPaymentAddressUpdate = addressMovedToNew
    const { cart, record } = cartWith([CART_ITEM])
    const { scope, events } = await renderOrder(f.context.orderId, {
      deps: f.dependencies,
    })

    await expect(
      continueAcceptedBuyerCheckout(scope, choose(WALLET), cart)
    ).rejects.toThrow(
      "Payment did not start. This order remains recoverable; do not submit another order."
    )
    expect(events.addressUpdates).toHaveLength(1)
    expect(events.addressUpdates[0]!.newAddress).toBe(NEW_ADDRESS)
    expect(f.calls.invoicesRequested).toHaveLength(0)
    expect(record.captured).toHaveLength(0)
    expect(record.consumed).toHaveLength(0)
    const saved = await f.saved()
    expect(saved?.checkoutRecoveryPending).toBe(true)
    expect(saved?.paymentStatus).toBe("not_started")
    expect(events.refreshes).toBe(0)
  })
})

// --- T5 --------------------------------------------------------------------

const STAGED_DELIVERY = {
  wrapId: "staged-wrap",
} as unknown as OrderLifecycle["orderRelayDelivery"]

/**
 * An accepted order saved with a staged delivery no relay acknowledged, and a
 * relay delivery retry fake that records its calls and answers `outcome`.
 */
async function stagedOrder(
  outcome: "pending" | "sent",
  lifecycle: Partial<OrderLifecycle> = {}
) {
  const f = await fixture({
    lifecycle: {
      orderDeliveryStatus: "pending",
      orderRelayDelivery: STAGED_DELIVERY,
      checkoutRecoveryPending: true,
      items: [ORDER_ITEM],
      ...lifecycle,
    },
  })
  const retries: Array<{
    orderId: string
    buyerPubkey: string
    allowGuest: boolean | undefined
  }> = []
  const retryOrderRelayDelivery = (async (
    orderId: string,
    buyerPubkey: string,
    options: { allowGuest?: boolean } = {}
  ) => {
    retries.push({ orderId, buyerPubkey, allowGuest: options.allowGuest })
    const current = (await db.orderLifecycles.get(orderId))!
    if (outcome === "pending") return current
    const sent: OrderLifecycle = {
      ...current,
      orderDeliveryStatus: "sent",
      updatedAt: Date.now(),
    }
    await db.orderLifecycles.put(sent)
    return sent
  }) as unknown as NonNullable<
    BuyerOrderActionDependencies["retryOrderRelayDelivery"]
  >
  const { cart, record } = cartWith([CART_ITEM])
  const rendered = await renderOrder(f.context.orderId, {
    deps: { retryOrderRelayDelivery },
  })
  return { f, retries, cart, record, ...rendered }
}

describe("T5 retry a saved order delivery", () => {
  it("no relay acknowledged it: refreshes the list and says so, leaving the cart alone", async () => {
    const { f, retries, cart, record, scope, flags, events } =
      await stagedOrder("pending")
    expect(flags.showRetryOrderDelivery).toBe(true)

    await expect(retryStagedOrderDelivery(scope, cart)).rejects.toThrow(
      "No merchant relay acknowledged the saved order yet. Retry the same order later."
    )
    expect(retries).toEqual([
      { orderId: f.context.orderId, buyerPubkey: BUYER, allowGuest: false },
    ])
    expect(events.refreshes).toBe(1)
    expect(record.captured).toHaveLength(0)
    expect(record.consumed).toHaveLength(0)
  })

  it("acknowledged, with payment already under way: finishes the accepted-order recovery", async () => {
    const { f, cart, record, scope, events } = await stagedOrder("sent", {
      invoiceStatus: "manual_required",
      paymentStatus: "manual_required",
    })

    await retryStagedOrderDelivery(scope, cart)

    expect(record.captured).toHaveLength(1)
    expect(record.consumed).toHaveLength(1)
    const saved = await f.saved()
    expect(saved?.orderDeliveryStatus).toBe("sent")
    expect(saved?.checkoutRecoveryPending).toBe(false)
    expect(events.refreshes).toBe(2)
  })

  it("acknowledged, but payment still has to start: stops there without touching the cart", async () => {
    const { f, cart, record, scope, events } = await stagedOrder("sent")

    await retryStagedOrderDelivery(scope, cart)

    expect(record.captured).toHaveLength(0)
    expect(record.consumed).toHaveLength(0)
    const saved = await f.saved()
    expect(saved?.orderDeliveryStatus).toBe("sent")
    expect(saved?.checkoutRecoveryPending).toBe(true)
    expect(events.refreshes).toBe(1)
    const next = await renderOrder(f.context.orderId)
    expect(next.flags.showContinueAcceptedCheckout).toBe(true)
  })
})

// --- T6 --------------------------------------------------------------------

describe("T6 resend the receipt", () => {
  it("sends the payment proof once, records it as sent, and the button goes away", async () => {
    const f = await fixture({
      publish: async () => {
        throw new Error("relay down")
      },
    })
    await runOrderPayment(f.context, f.dependencies)
    const paid = await f.saved()
    expect(paid?.paymentStatus).toBe("paid")
    expect(paid?.proofDeliveryStatus).toBe("retry_needed")
    const publish = publishRecorder()
    const { scope, flags } = await renderOrder(f.context.orderId, {
      deps: { publishBuyerOrderMessage: publish.publishBuyerOrderMessage },
    })
    expect(flags.showResendProof).toBe(true)

    await resendBuyerOrderProof(scope)

    expect(publish.rumors).toHaveLength(1)
    const rumor = publish.rumors[0]!
    expect(rumor.kind).toBe(16)
    expect(rumor.tags.filter((tag) => tag[0] !== "client")).toEqual([
      ["p", MERCHANT],
      ["type", "payment_proof"],
      ["order", f.context.orderId],
      ["amount", "100"],
      ["currency", "SATS"],
      ["rail", "lightning"],
    ])
    expect(JSON.parse(rumor.content)).toMatchObject({
      orderId: f.context.orderId,
      action: "private_checkout",
      invoice: paid?.invoice,
      preimage: paid?.preimage,
      source: "buyer",
      note: `Payment for order ${f.context.orderId}`,
    })
    const saved = await f.saved()
    expect(saved?.proofDeliveryStatus).toBe("sent")
    expect(saved?.lastError).toBeUndefined()
    expect(
      (await db.paymentAttempts.get(f.context.orderId))?.proofDeliveryStatus
    ).toBe("sent")

    await resendBuyerOrderProof(scope)
    expect(publish.rumors).toHaveLength(1)
    const next = await renderOrder(f.context.orderId)
    expect(next.flags.showResendProof).toBe(false)
  })
})

// --- T7 --------------------------------------------------------------------

/** A private manual-payment order whose invoice expired unpaid. */
async function expiredManualInvoiceOrder() {
  const f = await fixture({
    lifecycle: {
      paymentTarget: MANUAL,
      invoiceStatus: "manual_required",
      paymentStatus: "manual_required",
      invoice: expiredInvoice(41),
      lastError: "Pay with a Lightning wallet.",
    },
  })
  const deps = {
    ...realManualRail(f.dependencies),
    checkOrderPaymentAddressForRenewal: async () =>
      ({ status: "unchanged" }) as const,
  }
  return { f, deps }
}

describe("T7 renew an expired manual invoice", () => {
  it("requests one new invoice and keeps the expired one as an earlier invoice", async () => {
    const { f, deps } = await expiredManualInvoiceOrder()
    const before = await f.saved()
    const { scope, flags } = await renderOrder(f.context.orderId, { deps })
    expect(flags.canRenewExpiredInvoice).toBe(true)
    expect(flags.showExternalWallet).toBe(true)

    await renewExpiredBuyerInvoice(scope, choose(MANUAL))

    expect(f.calls.invoicesRequested).toHaveLength(1)
    expect(f.calls.invoicesPaid).toHaveLength(0)
    const saved = await f.saved()
    expect(saved?.invoice).toBe(f.calls.invoicesRequested[0])
    expect(saved?.invoiceStatus).toBe("manual_required")
    expect(saved?.paymentStatus).toBe("manual_required")
    expect(saved?.priorExpiredManualInvoices).toHaveLength(1)
    expect(saved?.priorExpiredManualInvoices?.[0]?.invoice).toBe(
      before?.invoice
    )
  })

  it("refuses when the shown invoice is no longer the expired one", async () => {
    const { f, deps } = await expiredManualInvoiceOrder()
    const before = await f.saved()
    const { scope } = await renderOrder(f.context.orderId, {
      deps,
      currentView: (rendered) => ({
        ...rendered,
        invoice: invoiceFixture(42),
      }),
    })

    await expect(
      renewExpiredBuyerInvoice(scope, choose(MANUAL))
    ).rejects.toThrow("Order payment details changed. Refresh before retrying.")
    expect(f.calls.invoicesRequested).toHaveLength(0)
    expect(await f.saved()).toEqual(before)
  })
})

// --- T8 --------------------------------------------------------------------

describe("T8 report payment for an earlier expired invoice", () => {
  it("reports the earlier invoice the buyer chose, and refuses the current one", async () => {
    const { f, deps } = await expiredManualInvoiceOrder()
    const expired = (await f.saved())!.invoice!
    const renewal = await renderOrder(f.context.orderId, { deps })
    await renewExpiredBuyerInvoice(renewal.scope, choose(MANUAL))
    const renewed = (await f.saved())!

    const { scope, flags, view } = await renderOrder(f.context.orderId, {
      deps,
    })
    expect(flags.showPriorExpiredInvoiceReport).toBe(true)
    expect(flags.priorInvoiceChoices).toHaveLength(1)
    const prior = flags.priorInvoiceChoices[0]!.entry
    expect(prior.invoice).toBe(expired)

    // Choosing the current invoice is refused before anything is stored.
    await expect(
      reportPriorExpiredBuyerInvoice(scope, {
        ...prior,
        invoice: view.invoice!,
      })
    ).rejects.toThrow("The previous invoice is no longer reportable.")
    expect(await f.saved()).toEqual(renewed)

    // No signer is connected, so the real proof publish fails and is queued.
    await reportPriorExpiredBuyerInvoice(scope, prior)
    const reported = await f.saved()
    expect(reported).toMatchObject({
      paymentStatus: "paid",
      invoiceStatus: "manual_required",
      invoice: expired,
      paymentHash: prior.paymentHash,
      invoiceExpiresAt: prior.expiresAt,
      proofDeliveryStatus: "retry_needed",
      lastError: "Proof delivery failed",
    })
    expect(reported?.preimage).toBeUndefined()
    expect(reported?.priorExpiredManualInvoices).toEqual(
      renewed.priorExpiredManualInvoices
    )
    expect(await db.paymentAttempts.get(f.context.orderId)).toMatchObject({
      invoice: expired,
      proofDeliveryStatus: "retry_needed",
    })
  })
})

// --- T9 --------------------------------------------------------------------

/** A wallet throw the payment rail cannot classify leaves the outcome unclear. */
const unrecognisedWalletAnswer = async (): Promise<PayResult> => {
  throw new Error("Unrecognised wallet response.")
}

describe("T9 pay an unclear order's invoice externally", () => {
  it("offers the invoice the unclear attempt used, never a new one, and no wallet retry", async () => {
    const f = await fixture({ pay: unrecognisedWalletAnswer })
    await runOrderPayment(f.context, f.dependencies)
    const unclear = await f.saved()
    expect(unclear?.paymentStatus).toBe("ambiguous")
    expect(unclear?.invoice).toBe(f.calls.invoicesRequested[0])

    const { scope, flags, view } = await renderOrder(f.context.orderId, {
      deps: f.dependencies,
    })
    expect(flags.showAmbiguousPayment).toBe(true)
    expect(flags.showExternalWallet).toBe(true)
    expect(flags.showUnclearInvoice).toBe(true)
    expect(view.invoice).toBe(unclear!.invoice!)
    expect(flags.showRetryPayment).toBe(false)
    expect(flags.showPaymentRecoveryAction).toBe(false)
    expect(flags.showMerchantInvoiceWalletPay).toBe(false)

    // Copying or opening the invoice is allowed; a wallet retry is not.
    expect(checkMerchantInvoiceUse(scope)).toEqual({
      ok: true,
      clearError: false,
    })
    await expect(
      retryBuyerOrderPayment(scope, choose(WALLET))
    ).rejects.toThrow()
    expect(f.calls.invoicesRequested).toHaveLength(1)
    expect(f.calls.invoicesPaid).toHaveLength(1)
    expect(await f.saved()).toEqual(unclear)
  })

  it("does not offer the invoice once it has expired", async () => {
    const f = await fixture({
      lifecycle: {
        invoiceStatus: "received",
        paymentStatus: "ambiguous",
        invoice: expiredInvoice(44),
        lastError: "Unrecognised wallet response.",
      },
    })
    const { flags } = await renderOrder(f.context.orderId)
    expect(flags.showAmbiguousPayment).toBe(true)
    expect(flags.showUnclearInvoice).toBe(false)
    // The external wallet panel stays, showing the invoice expired: no QR,
    // no renewal, only the report of a payment already made (T11).
    expect(flags.showExternalWallet).toBe(true)
    expect(flags.showRetryPayment).toBe(false)
  })

  it("a pay-now zap order offers the zap invoice it used, by the same rule", async () => {
    const zapInvoice = invoiceFixture(45)
    const f = await fixture({
      lifecycle: {
        checkoutMode: "public_zap_as_shopper",
        publicZapSigner: "shopper",
        invoiceStatus: "received",
        paymentStatus: "ambiguous",
        zapReceiptStatus: "waiting",
        invoice: zapInvoice,
      },
    })
    const { flags, view } = await renderOrder(f.context.orderId)
    expect(flags.showExternalWallet).toBe(true)
    expect(flags.showUnclearInvoice).toBe(true)
    expect(view.invoice).toBe(zapInvoice)
    expect(flags.showRetryPayment).toBe(false)
  })
})

// --- T10 -------------------------------------------------------------------

/** The merchant's invoice for one order, as the buyer's inbox parses it. */
function merchantInvoice(orderId: string, invoice: string): ParsedOrderMessage {
  sequence += 1
  return parseOrderMessageRumorEvent({
    id: sequence.toString(16).padStart(64, "0"),
    pubkey: MERCHANT,
    created_at: 1_700_000_000 + sequence,
    content: JSON.stringify({ invoice, amount: 100, currency: "SATS" }),
    tags: [
      ["p", BUYER],
      ["type", "payment_request"],
      ["order", orderId],
      ["amount", "100"],
      ["currency", "SATS"],
      ["payment_method", "lightning"],
    ],
  } as never)
}

let invoiceFill = 60
/**
 * A "Send order" (pay later) order with no Lightning address saved, and the
 * merchant's invoice for it, bound as the panel does before showing it.
 */
async function invoicedPayLaterOrder(
  pay?: (invoice: string) => Promise<PayResult>
) {
  const f = await fixture({
    pay,
    lifecycle: {
      checkoutMode: "pay_later",
      paymentTarget: undefined,
      merchantLightningAddress: undefined,
    },
  })
  invoiceFill += 1
  const invoice = invoiceFixture(invoiceFill)
  const messages = [merchantInvoice(f.context.orderId, invoice)]
  const render = () =>
    renderOrder(f.context.orderId, { deps: f.dependencies, messages })
  const shown = await render()
  expect(shown.view.merchantInvoiceAction?.status).toBe("payable")
  await prepareBuyerMerchantInvoice(shown.scope)
  return { f, invoice, render, ...(await render()) }
}

describe("T10 pay a merchant invoice with a connected wallet", () => {
  it("is offered beside the external options; paying it pays that invoice and sends its proof", async () => {
    const { f, invoice, render, flags, scope } = await invoicedPayLaterOrder()
    expect(flags.showExternalWallet).toBe(true)
    expect(flags.showMerchantInvoiceWalletPay).toBe(true)

    await payBuyerMerchantInvoice(scope, choose(WALLET))

    expect(f.calls.invoicesRequested).toEqual([])
    expect(f.calls.invoicesPaid).toEqual([invoice])
    expect(f.calls.idempotencyKeys[0]).toBeDefined()
    const saved = await f.saved()
    expect(saved).toMatchObject({
      paymentStatus: "paid",
      proofDeliveryStatus: "sent",
      invoice,
      preimage: realPreimages.get(invoice),
      paymentTarget: WALLET,
    })
    expect(saved?.paymentClaimId).toBeUndefined()
    expect(f.calls.proofs).toHaveLength(1)
    expect(JSON.parse(f.calls.proofs[0]!.content)).toMatchObject({
      orderId: f.context.orderId,
      invoice,
      preimage: realPreimages.get(invoice),
    })
    const after = await render()
    expect(after.flags.showExternalWallet).toBe(false)
    expect(after.flags.showMerchantInvoiceWalletPay).toBe(false)
  })

  it("a wallet refusal is shown and the same invoice is offered again, by wallet or externally", async () => {
    let attempts = 0
    const { f, invoice, render, scope } = await invoicedPayLaterOrder(
      async (paid) => {
        attempts += 1
        return attempts === 1
          ? {
              status: "retryable_failure",
              phase: "before_publish",
              reason: "Insufficient balance.",
            }
          : {
              status: "paid",
              rail: "wallet",
              preimage: realPreimages.get(paid)!,
            }
      }
    )

    await expect(
      payBuyerMerchantInvoice(scope, choose(WALLET))
    ).rejects.toThrow("Insufficient balance.")
    const refused = await f.saved()
    expect(refused).toMatchObject({
      invoiceStatus: "manual_required",
      paymentStatus: "manual_required",
      invoice,
      lastError: "Insufficient balance.",
    })
    expect(refused?.paymentClaimId).toBeUndefined()

    const retry = await render()
    expect(retry.view.merchantInvoiceAction?.status).toBe("payable")
    expect(retry.flags.showExternalWallet).toBe(true)
    expect(retry.flags.showMerchantInvoiceWalletPay).toBe(true)
    await payBuyerMerchantInvoice(retry.scope, choose(WALLET))

    expect(f.calls.invoicesRequested).toEqual([])
    expect(f.calls.invoicesPaid).toEqual([invoice, invoice])
    expect(f.calls.idempotencyKeys[1]).toBe(f.calls.idempotencyKeys[0])
    expect((await f.saved())?.paymentStatus).toBe("paid")
  })

  it("an unknown wallet error leaves the order unclear, and then only the same invoice is offered", async () => {
    const { f, invoice, render, scope } = await invoicedPayLaterOrder(
      unrecognisedWalletAnswer
    )

    await expect(
      payBuyerMerchantInvoice(scope, choose(WALLET))
    ).rejects.toThrow("Unrecognised wallet response.")
    const unclear = await f.saved()
    expect(unclear?.paymentStatus).toBe("ambiguous")
    expect(unclear?.invoice).toBe(invoice)

    const next = await render()
    expect(next.flags.showAmbiguousPayment).toBe(true)
    expect(next.flags.showUnclearInvoice).toBe(true)
    expect(next.flags.showExternalWallet).toBe(true)
    expect(next.view.invoice).toBe(invoice)
    expect(next.flags.showMerchantInvoiceWalletPay).toBe(false)
    expect(next.flags.showRetryPayment).toBe(false)
    await expect(
      payBuyerMerchantInvoice(next.scope, choose(WALLET))
    ).rejects.toThrow("This merchant invoice is no longer payable.")
    expect(f.calls.invoicesPaid).toEqual([invoice])
  })

  it("is blocked while a payment for the order is in progress", async () => {
    let release!: (result: PayResult) => void
    let entered!: () => void
    const walletReached = new Promise<void>((resolve) => (entered = resolve))
    const { f, invoice, render, scope } = await invoicedPayLaterOrder(() => {
      entered()
      return new Promise<PayResult>((resolve) => (release = resolve))
    })

    const first = payBuyerMerchantInvoice(scope, choose(WALLET))
    await walletReached
    const paying = await f.saved()
    expect(paying?.paymentStatus).toBe("paying")
    expect(paying?.paymentClaimId).toBeDefined()
    const during = await render()
    expect(during.flags.showMerchantInvoiceWalletPay).toBe(false)
    expect(during.flags.showExternalWallet).toBe(false)

    // A button still on screen from before the payment started.
    await expect(
      payBuyerMerchantInvoice(scope, choose(WALLET))
    ).rejects.toThrow("Payment is already in progress for this order.")
    expect(f.calls.invoicesPaid).toEqual([invoice])

    release({
      status: "paid",
      rail: "wallet",
      preimage: realPreimages.get(invoice)!,
    })
    await first
    expect((await f.saved())?.paymentStatus).toBe("paid")
    expect(f.calls.invoicesPaid).toEqual([invoice])
  })

  it("is blocked while another tab holds the order's payment", async () => {
    const { f, scope } = await invoicedPayLaterOrder()
    const bound = (await f.saved())!
    await db.orderLifecycles.put({
      ...bound,
      paymentClaimId: "other-tab",
      paymentClaimLeaseExpiresAt: Date.now() + 15_000,
      invoiceStatus: "received",
      paymentStatus: "paying",
    })

    await expect(
      payBuyerMerchantInvoice(scope, choose(WALLET))
    ).rejects.toThrow(
      "The order payment state changed. Review it before paying."
    )
    expect(f.calls.invoicesPaid).toEqual([])
    expect((await f.saved())?.paymentClaimId).toBe("other-tab")
  })
})

// --- T11 -------------------------------------------------------------------

/** Run `report` with the proof publish recorded (the report takes no publish dependency). */
async function recordProofs(report: () => Promise<unknown>) {
  const { rumors, publishBuyerOrderMessage } = publishRecorder()
  const publish = spyOn(
    orderPublish,
    "publishBuyerOrderMessage"
  ).mockImplementation(publishBuyerOrderMessage)
  try {
    await report()
  } finally {
    publish.mockRestore()
  }
  return rumors.map(
    (rumor) => JSON.parse(rumor.content) as Record<string, unknown>
  )
}

/** An order left unclear by its wallet, on its first invoice. */
async function unclearOrder() {
  const f = await fixture({ pay: unrecognisedWalletAnswer })
  await runOrderPayment(f.context, f.dependencies)
  const unclear = (await f.saved())!
  expect(unclear.paymentStatus).toBe("ambiguous")
  return { f, unclear }
}

describe("T11 report a payment made to an unclear order's invoice", () => {
  it("is offered with that invoice; the report sends one external-invoice proof for it and moves the order as a manual report does", async () => {
    const { f, unclear } = await unclearOrder()
    const { scope, flags } = await renderOrder(f.context.orderId)
    expect(flags.showUnclearInvoice).toBe(true)
    expect(canSubmitExternalPaymentReport(unclear)).toBe(true)
    const proofs = await recordProofs(() => reportBuyerExternalPayment(scope))

    // An order waiting for manual payment, reported the same way.
    const manual = await fixture({
      pay: async () => ({
        status: "manual_required",
        reason: "Pay with a Lightning wallet.",
      }),
    })
    await runOrderPayment(manual.context, manual.dependencies)
    const manualScope = (await renderOrder(manual.context.orderId)).scope
    const manualProofs = await recordProofs(() =>
      reportBuyerExternalPayment(manualScope)
    )

    expect(proofs).toHaveLength(1)
    expect(proofs[0]).toMatchObject({
      orderId: f.context.orderId,
      action: "external_invoice",
      invoice: unclear.invoice,
      source: "external",
      verification: { state: "needs_merchant_verification" },
    })
    expect(proofs[0]).not.toHaveProperty("preimage")
    const sameProof = (proof: Record<string, unknown> | undefined) => ({
      ...proof,
      orderId: null,
      invoice: null,
      note: null,
    })
    expect(sameProof(proofs[0])).toEqual(sameProof(manualProofs[0]))

    const reported = (await f.saved())!
    const manualReported = (await manual.saved())!
    expect(reported).toMatchObject({
      paymentStatus: "paid",
      proofDeliveryStatus: "sent",
      invoice: unclear.invoice,
    })
    for (const key of [
      "paymentStatus",
      "proofDeliveryStatus",
      "phase",
      "preimage",
      "lastError",
      "proofDeliveryClaimId",
    ] as const) {
      expect(reported[key]).toEqual(manualReported[key])
    }
    const after = await renderOrder(f.context.orderId)
    expect(after.flags).toEqual(
      (await renderOrder(manual.context.orderId)).flags
    )
    expect(after.flags.showExternalWallet).toBe(false)
    expect(f.calls.invoicesRequested).toHaveLength(1)
    expect(f.calls.invoicesPaid).toHaveLength(1)
  })

  it("reported twice, or from two tabs, sends one proof", async () => {
    const { f } = await unclearOrder()
    const tabA = await renderOrder(f.context.orderId)
    const tabB = await renderOrder(f.context.orderId)
    const proofs = await recordProofs(async () => {
      await Promise.all([
        reportBuyerExternalPayment(tabA.scope),
        reportBuyerExternalPayment(tabB.scope),
      ])
      // The button still on screen, pressed again.
      await reportBuyerExternalPayment(tabA.scope)
    })
    expect(proofs).toHaveLength(1)
    const reported = (await f.saved())!
    expect(reported.paymentStatus).toBe("paid")

    // Another tab's claim reaches the stored order after this one.
    expect(
      (await claimExternalOrderPaymentProof(f.context.orderId, "other-tab"))
        .status
    ).toBe("preserved")
    expect(await f.saved()).toEqual(reported)
  })

  it("an expired invoice is not offered, and a report of it is accepted as an expired manual invoice's is: one proof", async () => {
    const f = await fixture({
      lifecycle: {
        invoiceStatus: "received",
        paymentStatus: "ambiguous",
        invoice: expiredInvoice(46),
        lastError: "Unrecognised wallet response.",
      },
    })
    const before = (await f.saved())!
    const { scope, flags } = await renderOrder(f.context.orderId)
    expect(flags.showUnclearInvoice).toBe(false)
    expect(flags.showExternalWallet).toBe(true)
    expect(canSubmitExternalPaymentReport(before)).toBe(true)
    const proofs = await recordProofs(() => reportBuyerExternalPayment(scope))

    // A manual invoice that expired unpaid (T7's order), reported the same
    // way: the ordinary report, accepted after expiry.
    const { f: manual } = await expiredManualInvoiceOrder()
    expect(canSubmitExternalPaymentReport((await manual.saved())!)).toBe(true)
    const manualScope = (await renderOrder(manual.context.orderId)).scope
    const manualProofs = await recordProofs(() =>
      reportBuyerExternalPayment(manualScope)
    )

    expect(proofs).toHaveLength(1)
    expect(manualProofs).toHaveLength(1)
    expect(proofs[0]).toMatchObject({
      orderId: f.context.orderId,
      action: "external_invoice",
      invoice: before.invoice,
      source: "external",
      verification: { state: "needs_merchant_verification" },
    })
    const sameProof = (proof: Record<string, unknown> | undefined) => ({
      ...proof,
      orderId: null,
      invoice: null,
      note: null,
    })
    expect(sameProof(proofs[0])).toEqual(sameProof(manualProofs[0]))
    const reported = (await f.saved())!
    const manualReported = (await manual.saved())!
    expect(reported).toMatchObject({
      paymentStatus: "paid",
      proofDeliveryStatus: "sent",
      invoice: before.invoice,
    })
    for (const key of [
      "paymentStatus",
      "proofDeliveryStatus",
      "phase",
      "preimage",
      "lastError",
      "proofDeliveryClaimId",
    ] as const) {
      expect(reported[key]).toEqual(manualReported[key])
    }
    expect(f.calls.invoicesRequested).toHaveLength(0)
    expect(f.calls.invoicesPaid).toHaveLength(0)

    // A report that reaches storage the second its invoice expires.
    const { f: late, unclear } = await unclearOrder()
    const expiresAt = decodeLightningInvoiceMetadata(
      unclear.invoice!
    ).expiresAt!
    const claim = await claimExternalOrderPaymentProof(
      late.context.orderId,
      "late",
      { nowMs: expiresAt * 1_000 }
    )
    expect(claim.status).toBe("claimed")
    expect(claim.lifecycle).toMatchObject({
      paymentStatus: "paid",
      proofDeliveryStatus: "pending",
      proofDeliveryClaimId: "late",
      invoice: unclear.invoice,
    })
  })

  it("after expiry, reported twice, or from two tabs, sends one proof", async () => {
    const f = await fixture({
      lifecycle: {
        invoiceStatus: "received",
        paymentStatus: "ambiguous",
        invoice: expiredInvoice(47),
        lastError: "Unrecognised wallet response.",
      },
    })
    const tabA = await renderOrder(f.context.orderId)
    const tabB = await renderOrder(f.context.orderId)
    const proofs = await recordProofs(async () => {
      await Promise.all([
        reportBuyerExternalPayment(tabA.scope),
        reportBuyerExternalPayment(tabB.scope),
      ])
      await reportBuyerExternalPayment(tabA.scope)
    })
    expect(proofs).toHaveLength(1)
    const reported = (await f.saved())!
    expect(reported.paymentStatus).toBe("paid")
    expect(
      (await claimExternalOrderPaymentProof(f.context.orderId, "other-tab"))
        .status
    ).toBe("preserved")
    expect(await f.saved()).toEqual(reported)
  })
})

// --- T12 -------------------------------------------------------------------

/** The merchant's paid status for one order; `evidence` as its app sends it. */
function merchantPaid(
  orderId: string,
  evidence?: "merchant_wallet" | "merchant_confirmation"
): ParsedOrderMessage {
  sequence += 1
  return parseOrderMessageRumorEvent({
    id: sequence.toString(16).padStart(64, "0"),
    pubkey: MERCHANT,
    created_at: 1_700_000_000 + sequence,
    content: JSON.stringify({ status: "paid", ...(evidence && { evidence }) }),
    tags: [
      ["p", BUYER],
      ["type", "status_update"],
      ["order", orderId],
      ["status", "paid"],
    ],
  } as never)
}

/** The Orders screen's progress rows for the order, by key. */
async function timelineOf(orderId: string, messages: ParsedOrderMessage[]) {
  const { view } = await renderOrder(orderId, { messages })
  const rows = buildOrderTimeline(view, (sats) => `${sats} sats`)
  return { view, row: (key: string) => rows.find((row) => row.key === key)! }
}

describe("T12 the order progress once the merchant's wallet confirms payment", () => {
  it("with a delivered receipt: the wallet paid the merchant invoice in the app, and the receipt step is complete", async () => {
    const { f, invoice, scope } = await invoicedPayLaterOrder()
    await payBuyerMerchantInvoice(scope, choose(WALLET))
    expect(f.calls.proofs).toHaveLength(1)

    const { view, row } = await timelineOf(f.context.orderId, [
      merchantInvoice(f.context.orderId, invoice),
      merchantPaid(f.context.orderId, "merchant_wallet"),
    ])

    expect(view.paymentEvidence).toBe("payment_secret")
    expect(row("payment")).toMatchObject({
      status: "complete",
      title: "Payment sent",
      subtitle: "Payment of 100 sats was sent over Lightning.",
    })
    expect(row("receipt")).toMatchObject({
      status: "complete",
      title: "Receipt sent to merchant",
      subtitle: "Payment proof was delivered over Nostr.",
    })
    expect(row("merchant_confirmation").status).toBe("complete")
  })

  it("without a receipt: the wallet's answer was unclear, so the app sent none; once the merchant's wallet confirms, nothing spins and no receipt or payment is claimed", async () => {
    const { f, invoice, scope } = await invoicedPayLaterOrder(async () => {
      throw new Error(
        "NWC pay_invoice response did not include a payment proof."
      )
    })
    await payBuyerMerchantInvoice(scope, choose(WALLET)).catch(() => {})
    // The app recorded no payment of its own and sent no receipt.
    expect(f.calls.invoicesPaid).toEqual([invoice])
    expect(f.calls.proofs).toHaveLength(0)
    expect(await f.saved()).toMatchObject({
      paymentStatus: "ambiguous",
      proofDeliveryStatus: "not_started",
    })

    const { view, row } = await timelineOf(f.context.orderId, [
      merchantInvoice(f.context.orderId, invoice),
      merchantPaid(f.context.orderId, "merchant_wallet"),
    ])

    expect(view.paymentEvidence).toBe("merchant_wallet")
    expect(row("receipt")).toMatchObject({
      status: "complete",
      title: "No receipt needed",
      subtitle:
        "No payment proof was sent; the merchant has confirmed the payment.",
    })
    expect(row("payment")).toMatchObject({
      status: "complete",
      title: "Payment confirmed",
      subtitle: "The merchant's wallet confirmed the payment.",
    })
    expect(row("merchant_confirmation").status).toBe("complete")
  })

  it("the buyer never paid and the merchant confirmed by hand (the mock-mode known issue): no payment sent and no receipt spinner", async () => {
    const { f, invoice } = await invoicedPayLaterOrder()
    expect(f.calls.invoicesPaid).toHaveLength(0)

    // Confirmation by hand names its evidence (known issues 29: the case
    // used an older paid message without it, which now reads apart).
    const { view, row } = await timelineOf(f.context.orderId, [
      merchantInvoice(f.context.orderId, invoice),
      merchantPaid(f.context.orderId, "merchant_confirmation"),
    ])

    expect(view.paymentEvidence).toBe("merchant_confirmation")
    expect(row("receipt")).toMatchObject({
      status: "complete",
      title: "No receipt needed",
    })
    expect(row("payment")).toMatchObject({
      status: "complete",
      title: "Payment confirmed",
      subtitle: "The merchant confirmed the payment.",
    })
  })

  it("known issues 29: an older paid message that names no evidence reads apart from a confirmation by hand, and still claims no payment or receipt", async () => {
    const { f, invoice } = await invoicedPayLaterOrder()

    const { view, row } = await timelineOf(f.context.orderId, [
      merchantInvoice(f.context.orderId, invoice),
      merchantPaid(f.context.orderId),
    ])

    expect(view.paymentEvidence).toBe("merchant_unstated")
    expect(getPaymentEvidenceLabel(view.paymentEvidence!)).toBe(
      "Paid: marked paid by the merchant, in an older message that does not say how"
    )
    expect(row("receipt")).toMatchObject({
      status: "complete",
      title: "No receipt needed",
    })
    expect(row("payment")).toMatchObject({
      status: "complete",
      title: "Payment confirmed",
      subtitle: "The merchant confirmed the payment.",
    })
  })
})

// --- T13 -------------------------------------------------------------------

describe("T13 what the order says once the merchant confirms (2026-11-25 paid-run findings)", () => {
  it("paid in the app with the receipt sent: the header waits for the merchant, then says the merchant confirmed once it marks the order paid", async () => {
    const f = await fixture()
    await runOrderPayment(f.context, f.dependencies)
    expect(await f.saved()).toMatchObject({
      paymentStatus: "paid",
      proofDeliveryStatus: "sent",
    })

    const waiting = await renderOrder(f.context.orderId, { messages: [] })
    expect(deriveOrderHeaderStatus(waiting.view)).toMatchObject({
      primaryLabel: "Merchant confirmation",
      detailLabel: "Waiting for merchant",
      showSpinner: true,
    })

    const { view, row } = await timelineOf(f.context.orderId, [
      merchantPaid(f.context.orderId),
    ])
    expect(deriveOrderHeaderStatus(view)).toEqual({
      tone: "info",
      primaryLabel: "In progress",
      detailLabel: "Merchant confirmed",
      actionNeeded: false,
      showSpinner: false,
    })
    expect(row("merchant_confirmation").status).toBe("complete")
  })

  it("known issues 23: a receipt that needs a retry, and the merchant accepted the order without confirming the payment: the header still says the receipt is incomplete, as resend is offered (was: 'Merchant confirmed')", async () => {
    const f = await fixture({
      publish: async () => {
        throw new Error("relay down")
      },
    })
    await runOrderPayment(f.context, f.dependencies)
    const accepted = await renderOrder(f.context.orderId, {
      messages: [merchantStatus(f.context.orderId, "accepted")],
    })
    expect(accepted.flags.showResendProof).toBe(true)
    expect(deriveOrderHeaderStatus(accepted.view)).toMatchObject({
      tone: "warning",
      primaryLabel: "Paid",
      detailLabel: "Receipt delivery incomplete",
      actionNeeded: true,
    })
  })

  it("a receipt that needs a retry: resend is offered until the merchant confirms the payment, then the receipt is not needed and never claimed delivered", async () => {
    const f = await fixture({
      publish: async () => {
        throw new Error("relay down")
      },
    })
    await runOrderPayment(f.context, f.dependencies)
    expect(await f.saved()).toMatchObject({
      paymentStatus: "paid",
      proofDeliveryStatus: "retry_needed",
    })

    const before = await renderOrder(f.context.orderId, { messages: [] })
    expect(before.flags.showResendProof).toBe(true)
    expect(before.view.actionNeeded).toBe(true)
    expect(deriveOrderHeaderStatus(before.view)).toMatchObject({
      primaryLabel: "Paid",
      detailLabel: "Receipt delivery incomplete",
    })

    const messages = [merchantPaid(f.context.orderId)]
    const after = await renderOrder(f.context.orderId, { messages })
    expect(after.view.proofDeliveryStatus).toBe("retry_needed")
    expect(after.flags.showResendProof).toBe(false)
    expect(after.view.actionNeeded).toBe(false)
    expect(deriveOrderHeaderStatus(after.view)).toMatchObject({
      primaryLabel: "In progress",
      detailLabel: "Merchant confirmed",
      actionNeeded: false,
    })
    const { row } = await timelineOf(f.context.orderId, messages)
    expect(row("receipt")).toEqual({
      key: "receipt",
      status: "complete",
      title: "No receipt needed",
      subtitle:
        "The merchant has confirmed the payment, so the receipt does not need to be resent.",
    })
  })

  it("the invoice step names where the invoice came from: the Lightning address provider for pay now, the merchant for pay later", async () => {
    const payNow = await fixture()
    await runOrderPayment(payNow.context, payNow.dependencies)
    expect(
      (await timelineOf(payNow.context.orderId, [])).row("invoice")
    ).toEqual({
      key: "invoice",
      status: "complete",
      title: "Invoice received",
      subtitle: "The merchant's Lightning address provider issued the invoice.",
    })

    // Pay now with an outside wallet: the invoice comes from the same place.
    const external = await fixture({
      lifecycle: {
        checkoutMode: "external_wallet",
        invoiceStatus: "manual_required",
        paymentStatus: "manual_required",
        invoice: invoiceFixture(91),
      },
    })
    expect(
      (await timelineOf(external.context.orderId, [])).row("invoice").subtitle
    ).toBe("The merchant's Lightning address provider issued the invoice.")

    const { f } = await invoicedPayLaterOrder()
    expect(
      (
        await timelineOf(f.context.orderId, [
          merchantInvoice(f.context.orderId, invoiceFixture(92)),
        ])
      ).row("invoice")
    ).toMatchObject({
      status: "complete",
      title: "Invoice received",
      subtitle: "Merchant returned a Lightning invoice.",
    })
  })
})

// --- T14 -------------------------------------------------------------------

/** The buyer's inbox right after checkout, holding the order just sent. */
function inboxAfterCheckout(
  orderId: string,
  diagnostics: Partial<CommerceInboxSnapshot["diagnostics"]>,
  rest: Partial<CommerceInboxSnapshot> = {}
): CommerceInboxSnapshot {
  sequence += 1
  const sent = parseOrderMessageRumorEvent({
    id: sequence.toString(16).padStart(64, "0"),
    pubkey: BUYER,
    created_at: 1_700_000_000 + sequence,
    content: JSON.stringify({
      id: orderId,
      merchantPubkey: MERCHANT,
      buyerPubkey: BUYER,
      items: [{ ...ORDER_ITEM, format: "digital" }],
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
    orderMessages: [sent],
    externalRecords: [],
    unreadIds: new Set(),
    pending: false,
    ...rest,
    diagnostics: {
      states: {},
      transportStates: { nip17: {}, nip04: {} },
      sources: [],
      historyRanges: [],
      received: 0,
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

/** The Orders screen's read state for the snapshot, as useBuyerOrders derives it. */
function ordersReadState(snapshot: CommerceInboxSnapshot, error?: unknown) {
  const { data, meta } = projectCommerceInbox(snapshot, BUYER).buyer
  expect(data).toHaveLength(1)
  return {
    // What the screen showed before: the read state alone.
    before: deriveProtectedReadPresentationState({
      visibleCount: data.length,
      error,
      meta,
    }),
    now: deriveProtectedReadPresentationState({
      visibleCount: data.length,
      firstReadRunning: isCommerceInboxFirstReadRunning(snapshot),
      error,
      meta,
    }),
  }
}

describe("T14 the order page right after checkout says nothing is missing while the inbox is still reading or opening (2026-11-25 paid-run finding)", () => {
  it("the inbox's first read of the session is still running: no 'may be missing' notice; a read that failed still shows it", () => {
    const reading = inboxAfterCheckout(crypto.randomUUID(), {})
    const states = ordersReadState(reading)
    expect(states.before).toBe("cached")
    expect(
      getProtectedInboxNoticePresentation({
        state: "cached",
        subject: "orders",
      })?.message
    ).toBe("Showing saved orders. Some recent order updates may be missing.")
    // The Orders screen shows no inbox notice while the state is pending.
    expect(states.now).toBe("pending")

    expect(ordersReadState(reading, new Error("relay read failed")).now).toBe(
      "cached"
    )
    const partial = inboxAfterCheckout(crypto.randomUUID(), {
      observedAt: Date.now(),
      coverage: "partial",
    })
    expect(ordersReadState(partial).now).toBe("cached")
  })

  it("the inbox is opening this tab's own sent copy: the state from before the opening stands; a failed opening still shows", () => {
    const orderId = crypto.randomUUID()
    const read = { observedAt: Date.now(), coverage: "complete" as const }
    const settled = ordersReadState(inboxAfterCheckout(orderId, read)).now
    expect(settled).toBe("complete")

    const opening = inboxAfterCheckout(
      orderId,
      { ...read, states: { opened: 1, waiting_for_signer: 1 } },
      { pending: true }
    )
    const current = ordersReadState(opening).now
    expect(current).toBe("cached")
    expect(
      holdProtectedReadStateWhileOpening({
        opening: opening.pending,
        settled,
        current,
      })
    ).toBe("complete")
    // Nothing settled yet (the opening began before the first state): pending.
    expect(
      holdProtectedReadStateWhileOpening({
        opening: true,
        settled: null,
        current,
      })
    ).toBe("pending")

    const failed = inboxAfterCheckout(
      orderId,
      { ...read, states: { opened: 1, permission_declined: 1 } },
      { decryptFailures: [{ wrapId: "f".repeat(64), reason: "nip44_failed" }] }
    )
    expect(
      holdProtectedReadStateWhileOpening({
        opening: failed.pending,
        settled,
        current: ordersReadState(failed).now,
      })
    ).toBe("cached")
  })
})
