/**
 * Known issues batch 19 (item 1): the hooks that wire the Orders display
 * rules had no test, only the rules behind them. Rendered here with react-dom
 * (`support/render-hook.ts`):
 *
 * - the first-read hold in the buyer and seller Orders hooks
 *   (`useBuyerOrders`, `useMerchantOrders`): no "may be missing" notice while
 *   the inbox's first read runs, and an order that arrives afterwards shows
 *   without a reload;
 * - the checkout hand-off subscription on the buyer's order
 *   (`useCheckoutHandOffRunning`);
 * - the 5 s re-read behind "Retry acceptance publication"
 *   (`useMerchantOrder`).
 *
 * The inbox is a stand-in owner the test drives; the account, the relay
 * session and every profile, rate and product read are stand-ins too, so
 * nothing reaches a relay.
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
import {
  QueryClient,
  QueryClientProvider,
  environmentManager,
} from "@tanstack/react-query"
import { createElement, type ReactElement } from "react"
import * as commerceInbox from "../src/engine/messaging/commerce-inbox"
import type { CommerceInboxSnapshot } from "../src/engine/messaging/commerce-inbox"
import * as catalog from "../src/engine/catalog/commerce"
import * as acceptance from "../src/engine/merchant/merchant-order-acceptance"
import { trackCheckoutHandOff } from "../src/engine/shop/checkout-session/order-attempt"
import * as orderTracking from "../src/engine/shop/order-tracking/index"
import * as storeProducts from "../src/engine/shop/store-products"
import { parseOrderMessageRumorEvent } from "../src/internal"
import * as localStock from "../src/platform-web/storage-dexie/local-product-stock"
import type { OrderLifecycle } from "../src/protocol/checkout/model"
import { merchantOrderAcceptanceBindings } from "../src/protocol/orders/merchant-order-acceptance-bindings"
import { buildMerchantConversationSummaries } from "../src/protocol/orders/order-conversation-projections"
import * as auth from "../src/react/AuthContext"
import * as session from "../src/react/ConduitSessionContext"
import { useBuyerOrderDetail } from "../src/react/useBuyerOrderDetail"
import {
  buyerOrderQueryKeys,
  useBuyerOrders,
} from "../src/react/useBuyerOrders"
import * as cart from "../src/react/useCart"
import * as inboxDeclaration from "../src/react/useInboxDeclaration"
import { useMerchantOrder } from "../src/react/useMerchantOrder"
import { useMerchantOrders } from "../src/react/useMerchantOrders"
import * as paymentAutomation from "../src/react/useMerchantPaymentAutomation"
import * as profile from "../src/react/useProfile"
import * as profiles from "../src/react/useProfiles"
import * as btcUsdRate from "../src/react/useBtcUsdRate"
import * as shopperPricing from "../src/react/useShopperPricing"
import * as wallets from "../src/react/useWallets"
import { installHookWindow, renderHook } from "./support/render-hook"

const BUYER = "a".repeat(64)
const MERCHANT = "b".repeat(64)
const noop = () => {}

function order(orderId: string, id: string) {
  return parseOrderMessageRumorEvent({
    id,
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
}

const SAVED_ORDER = order("saved-order", "1".padStart(64, "0"))
const NEW_ORDER = order("new-order", "2".padStart(64, "0"))

/** An inbox as the commerce inbox reports it; before its first read by default. */
function snapshot(
  orderMessages: CommerceInboxSnapshot["orderMessages"],
  diagnostics: Partial<CommerceInboxSnapshot["diagnostics"]> = {}
): CommerceInboxSnapshot {
  return {
    sourceRelays: [],
    decryptFailures: [],
    legacyDecryptFailures: [],
    directMessages: [],
    orderMessages,
    externalRecords: [],
    unreadIds: new Set(),
    pending: false,
    diagnostics: {
      states: {},
      transportStates: { nip17: {}, nip04: {} },
      sources: [],
      historyRanges: [],
      received: orderMessages.length,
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

/**
 * A commerce inbox owner whose first read the test ends: `initialize` opens
 * the saved orders, `syncRecent` waits for `finishRead` or `failRead`.
 */
function inboxOwner(saved: CommerceInboxSnapshot) {
  let current = saved
  const listeners = new Set<() => void>()
  let settle: {
    resolve: (snapshot: CommerceInboxSnapshot) => void
    reject: (error: unknown) => void
  } | null = null
  /** The reads and decode retries the hooks asked for, in order. */
  const calls: string[] = []
  const owner = {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    getSnapshot: () => current,
    initialize: async () => {},
    syncRecent: () =>
      new Promise<CommerceInboxSnapshot>((resolve, reject) => {
        settle = { resolve, reject }
      }),
    refreshRecent: async () => {
      calls.push("refreshRecent")
      return current
    },
    loadOlder: async () => {},
    retryDecode: async () => {
      calls.push("retryDecode")
    },
    retrySends: async () => {},
    attach: noop,
    reply: noop,
    associate: noop,
  }
  return {
    owner: owner as unknown as commerceInbox.CommerceInbox,
    calls,
    get reading() {
      return settle !== null
    },
    finishRead(next: CommerceInboxSnapshot) {
      current = next
      for (const listener of listeners) listener()
      settle?.resolve(next)
    },
    failRead(error: unknown) {
      settle?.reject(error)
    },
  }
}

/** The signed-in account with a ready signer, as `useAuth` gives it. */
function signedIn(pubkey: string) {
  return {
    accountPubkey: pubkey,
    pubkey,
    authGeneration: 1,
    signerReadiness: "ready",
    status: "connected",
    remoteSignerRecovery: null,
    connect: async () => {},
    isAccountIdentityCurrent: () => true,
    isAuthGenerationCurrent: () => true,
  } as unknown as ReturnType<typeof auth.useAuth>
}

const spies: Array<{ mockRestore(): void }> = []
let restoreWindow: () => void
const globals = globalThis as unknown as {
  window: Record<string, unknown>
  document?: unknown
}
const hadDocument = "document" in globalThis
beforeAll(() => {
  restoreWindow = installHookWindow()
  // The Orders hooks listen for focus, online and visibility changes.
  Object.assign(globals.window, {
    addEventListener: noop,
    removeEventListener: noop,
  })
  globals.document = {
    visibilityState: "visible",
    addEventListener: noop,
    removeEventListener: noop,
  }
  spies.push(
    spyOn(session, "useConduitSession").mockReturnValue({
      relayScope: "test",
      relaySettingsReady: false,
    } as never),
    spyOn(inboxDeclaration, "useInboxDeclaration").mockReturnValue({
      status: "ready",
    } as never),
    spyOn(profiles, "useProfiles").mockReturnValue({ data: {} } as never),
    spyOn(profile, "useProfile").mockReturnValue({ data: undefined } as never),
    spyOn(btcUsdRate, "useBtcUsdRate").mockReturnValue({
      data: null,
    } as never),
    spyOn(catalog, "getProductsByIds").mockResolvedValue({ data: [] } as never),
    spyOn(orderTracking, "loadBuyerOrderLifecycles").mockResolvedValue([]),
    spyOn(orderTracking, "resumeBuyerReceiptObservers").mockReturnValue(
      undefined as never
    ),
    spyOn(cart, "useCart").mockReturnValue({} as never),
    spyOn(wallets, "useWallets").mockReturnValue({
      wallets: [],
      nwcSnapshots: {},
    } as never),
    spyOn(shopperPricing, "useShopperPricing").mockReturnValue({
      formatSatsAmount: (sats: number) => ({ primary: `${sats} sats` }),
    } as never),
    spyOn(storeProducts, "fetchStoreProducts").mockResolvedValue({
      data: [],
    } as never)
  )
})
afterAll(() => {
  for (const spy of spies) spy.mockRestore()
  restoreWindow()
  if (!hadDocument) delete globals.document
})

let cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups = []
})

function withQueryClient() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  cleanups.push(() => client.clear())
  return (probe: ReactElement) =>
    createElement(QueryClientProvider, { client }, probe)
}

/** Lets promise chains and the renders they cause finish. */
async function settle(view: {
  run(work: () => Promise<unknown>): Promise<void>
}) {
  for (let turn = 0; turn < 5; turn += 1)
    await view.run(() => new Promise((resolve) => setTimeout(resolve, 0)))
}

/** The Orders hook of one side over a stand-in inbox, with its read state. */
async function renderOrders(side: "buyer" | "seller") {
  const principal = side === "buyer" ? BUYER : MERCHANT
  const inbox = inboxOwner(snapshot([SAVED_ORDER]))
  const useAuth = spyOn(auth, "useAuth").mockReturnValue(signedIn(principal))
  const getOwner = spyOn(commerceInbox, "getCommerceInbox").mockReturnValue(
    inbox.owner
  )
  cleanups.push(
    () => useAuth.mockRestore(),
    () => getOwner.mockRestore()
  )
  const view = await renderHook(
    () => {
      if (side === "buyer") {
        const orders = useBuyerOrders({ orderId: undefined })
        return {
          state: orders.protectedReadState,
          orders: orders.rows.map((row) => row.vm.orderId),
        }
      }
      const orders = useMerchantOrders()
      return {
        state: orders.protectedOrdersReadState,
        orders: orders.conversations.map((row) => row.orderId),
      }
    },
    undefined,
    withQueryClient()
  )
  cleanups.push(() => view.unmount())
  return { view, inbox }
}

describe.each(["buyer", "seller"] as const)(
  "the %s Orders hook while the inbox's first read runs",
  (side) => {
    it("shows no notice until the first read settles, then its result; an order that arrives meanwhile shows without a reload", async () => {
      const { view, inbox } = await renderOrders(side)
      await settle(view)
      // The saved order is open and the first read has started.
      expect(inbox.reading).toBe(true)
      expect(view.result.orders).toEqual(["saved-order"])
      // Not "cached" ("Showing saved orders. Some recent order updates may
      // be missing."), the state without the hold.
      expect(new Set(view.history.map((entry) => entry.state))).toEqual(
        new Set(["pending"])
      )

      await view.run(async () =>
        inbox.finishRead(
          snapshot([SAVED_ORDER, NEW_ORDER], {
            observedAt: Date.now(),
            coverage: "complete",
          })
        )
      )
      await settle(view)
      expect(view.result.state).toBe("complete")
      expect([...view.result.orders].sort()).toEqual([
        "new-order",
        "saved-order",
      ])
    })

    it("a failed first read shows its notice at once", async () => {
      const { view, inbox } = await renderOrders(side)
      await settle(view)
      expect(view.result.state).toBe("pending")
      await view.run(async () => inbox.failRead(new Error("relay read failed")))
      await settle(view)
      expect(view.result.state).toBe("cached")
    })
  }
)

describe.each(["buyer", "seller"] as const)(
  "the %s Orders read notice's Retry",
  (side) => {
    /** The side's Orders hook over an inbox with `failures` unopened updates. */
    async function renderRetry(failures: number) {
      const principal = side === "buyer" ? BUYER : MERCHANT
      const inbox = inboxOwner({
        ...snapshot([SAVED_ORDER]),
        decryptFailures: Array.from({ length: failures }, (_, index) => ({
          wrapId: String(index).padStart(64, "0"),
          reason: "nip44_failed" as const,
        })),
      })
      const useAuth = spyOn(auth, "useAuth").mockReturnValue(
        signedIn(principal)
      )
      const getOwner = spyOn(commerceInbox, "getCommerceInbox").mockReturnValue(
        inbox.owner
      )
      cleanups.push(
        () => useAuth.mockRestore(),
        () => getOwner.mockRestore()
      )
      const view = await renderHook(
        () => {
          const orders =
            side === "buyer"
              ? useBuyerOrders({ orderId: undefined })
              : useMerchantOrders()
          return {
            failures: orders.decryptFailureCount,
            retry: orders.retryOrdersRead,
          }
        },
        undefined,
        withQueryClient()
      )
      cleanups.push(() => view.unmount())
      await settle(view)
      return { view, inbox }
    }

    it("reads again and opens again the updates it counts as not opened (known issues batch 22)", async () => {
      const { view, inbox } = await renderRetry(1)
      expect(view.result.failures).toBe(1)
      await view.run(() => view.result.retry())
      expect(inbox.calls.sort()).toEqual(["refreshRecent", "retryDecode"])
    })

    it("only reads again when it counts none", async () => {
      const { view, inbox } = await renderRetry(0)
      await view.run(() => view.result.retry())
      expect(inbox.calls).toEqual(["refreshRecent"])
    })
  }
)

describe("the buyer's order while this tab's checkout hands it over", () => {
  /** An order first order on a relay whose checkout has not cleared its marker. */
  function savedOrder(): OrderLifecycle {
    return {
      orderId: crypto.randomUUID(),
      buyerPubkey: BUYER,
      merchantPubkey: MERCHANT,
      merchantLightningAddress: "merchant@wallet.example",
      checkoutMode: "pay_later",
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
      checkoutRecoveryPending: true,
      phase: "in_progress",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    } as OrderLifecycle
  }

  it("a hand-off that starts after the order opened holds the recovery action; when it settles the saved order is read again, then the action shows if the marker is still set", async () => {
    const lifecycle = savedOrder()
    const [row] = orderTracking.buildBuyerOrderRows(BUYER, [lifecycle], [])
    const useAuth = spyOn(auth, "useAuth").mockReturnValue(signedIn(BUYER))
    cleanups.push(() => useAuth.mockRestore())
    const client = new QueryClient()
    const reads: Array<{ queryKey: unknown; done: () => void }> = []
    const invalidate = spyOn(client, "invalidateQueries").mockImplementation(
      ((filters: { queryKey?: unknown }) =>
        new Promise<void>((done) =>
          reads.push({ queryKey: filters.queryKey, done })
        )) as never
    )
    cleanups.push(
      () => invalidate.mockRestore(),
      () => client.clear()
    )
    const view = await renderHook(
      () => {
        const detail = useBuyerOrderDetail(row!, {
          buyerPubkey: BUYER,
          accountPubkey: BUYER,
          authenticatedPubkey: BUYER,
          signerReady: true,
        })
        return detail.flags.showFinishAcceptedOrderRecovery
      },
      undefined,
      (probe) => createElement(QueryClientProvider, { client }, probe)
    )
    cleanups.push(() => view.unmount())
    await settle(view)
    expect(view.result).toBe(true)

    let finish!: () => void
    await view.run(async () =>
      trackCheckoutHandOff(
        lifecycle.orderId,
        new Promise<void>((resolve) => {
          finish = resolve
        })
      )
    )
    await settle(view)
    expect(view.result).toBe(false)
    expect(reads).toEqual([])

    // The checkout could not clear the marker (its work failed or did not
    // reach it). The saved order is read again first; the action waits.
    await view.run(async () => finish())
    await settle(view)
    expect(reads.map((read) => read.queryKey)).toEqual([
      buyerOrderQueryKeys.lifecycles(BUYER),
    ])
    expect(view.result).toBe(false)
    await view.run(async () => reads[0]!.done())
    await settle(view)
    expect(view.result).toBe(true)
  })
})

describe("the seller's accepted order while its listing revision is undelivered", () => {
  it("offers the acceptance retry and reads the publication state again every 5 s; once delivered the retry goes and the reads stop", async () => {
    const accepted = parseOrderMessageRumorEvent({
      id: "3".padStart(64, "0"),
      pubkey: MERCHANT,
      created_at: 1_700_000_001,
      content: JSON.stringify({ status: "accepted" }),
      tags: [
        ["p", BUYER],
        ["type", "status_update"],
        ["order", "saved-order"],
        ["status", "accepted"],
      ],
    } as never)
    const [selected] = buildMerchantConversationSummaries(
      [SAVED_ORDER, accepted],
      MERCHANT
    )
    if (SAVED_ORDER.type !== "order") throw new Error("not an order")
    const savedAcceptance = {
      orderId: "saved-order",
      merchantPubkey: MERCHANT,
      ...merchantOrderAcceptanceBindings(SAVED_ORDER.payload),
      acceptedAt: 1,
      items: [],
    }
    let unpublished = true
    let publicationReads = 0
    const timers: Array<{ delay: number; tick: () => void; live: boolean }> = []
    const stubs = [
      spyOn(paymentAutomation, "useMerchantPaymentAutomation").mockReturnValue(
        {} as never
      ),
      spyOn(
        localStock,
        "getLocalProductStockRecoveryForOrder"
      ).mockResolvedValue([]),
      spyOn(acceptance, "readMerchantAcceptedOrder").mockResolvedValue(
        savedAcceptance as never
      ),
      spyOn(acceptance, "hasUnpublishedAcceptedInventory").mockImplementation(
        async () => {
          publicationReads += 1
          return unpublished
        }
      ),
    ]
    cleanups.push(() => stubs.forEach((stub) => stub.mockRestore()))
    // React Query decided at import, before the test window, that it runs on
    // a server, where it keeps no refetch timers. In the browser it does.
    const wasServer = environmentManager.isServer()
    environmentManager.setIsServer(() => false)
    cleanups.push(() => environmentManager.setIsServer(() => wasServer))
    // The query's re-read timer, run by the test instead of the clock.
    const setIntervalSpy = spyOn(globalThis, "setInterval").mockImplementation(
      ((tick: () => void, delay: number) => {
        const timer = { delay, tick, live: true }
        timers.push(timer)
        return timer
      }) as never
    )
    const clearIntervalSpy = spyOn(
      globalThis,
      "clearInterval"
    ).mockImplementation(((timer: { live: boolean } | undefined) => {
      if (timer) timer.live = false
    }) as never)
    cleanups.push(
      () => setIntervalSpy.mockRestore(),
      () => clearIntervalSpy.mockRestore()
    )
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    cleanups.push(() => client.clear())
    const orders = {
      pubkey: MERCHANT,
      authenticatedPubkey: MERCHANT,
      authGeneration: 1,
      signerConnected: true,
      captureFreshOrderAuthority: () => ({
        accountPubkey: MERCHANT,
        authGeneration: 1,
      }),
      isCurrentOrderAction: () => true,
      isCurrentOrderAccount: () => true,
      queryClient: client,
      btcUsdRate: null,
      merchantProfileQuery: { profileContext: undefined },
      weblnAvailable: false,
      orderProductsQuery: { data: { data: [] } },
      invalidateProductQueries: async () => {},
    } as unknown as Parameters<typeof useMerchantOrder>[0]
    const view = await renderHook(
      () => useMerchantOrder(orders, selected!).view.acceptanceRetryNeeded,
      undefined,
      (probe) => createElement(QueryClientProvider, { client }, probe)
    )
    cleanups.push(() => view.unmount())
    await settle(view)
    const rereads = () =>
      timers.filter((timer) => timer.live && timer.delay === 5_000)

    expect(view.result).toBe(true)
    expect(publicationReads).toBe(1)
    expect(rereads()).toHaveLength(1)

    // Still undelivered at the next read: still offered, still re-read.
    await view.run(async () => rereads()[0]!.tick())
    await settle(view)
    expect(publicationReads).toBe(2)
    expect(view.result).toBe(true)
    expect(rereads()).toHaveLength(1)

    // Delivered (by the background delivery, not by this screen).
    unpublished = false
    await view.run(async () => rereads()[0]!.tick())
    await settle(view)
    expect(publicationReads).toBe(3)
    expect(view.result).toBe(false)
    expect(rereads()).toHaveLength(0)
  })
})
