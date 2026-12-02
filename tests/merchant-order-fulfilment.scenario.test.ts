/**
 * Scenario tests: the seller's order workflow in
 * `packages/core/src/engine/merchant/fulfilment` and the order view in
 * `packages/core/src/protocol/orders/merchant-order-view.ts`, copied from the
 * merchant Orders screen (`templates/sell/src/routes/orders.tsx`) ahead of the
 * screen switching to them.
 *
 * Each scenario renders the order as the screen does (conversation, accepted
 * inventory row, order view), then runs the engine function the screen's
 * button runs. Acceptance, inventory, the stock journal and the acceptance
 * evidence are real, over in-memory IndexedDB; the stock decision and pending
 * delivery stores are real, over an in-memory Storage; the invoice module is
 * real, over an in-memory store. The inventory revision is signed by the real
 * core path and handed to a fake publisher. The order message publish, the
 * product read, the storefront read and the listing delivery are fakes passed
 * in as dependencies. WebSocket and fetch throw, and `navigator.locks` is a
 * stub (bun has none). Every case uses a fresh order id. Tests whose name
 * starts with "PINNED" record behaviour that looks surprising or risky.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "bun:test"
import { createHash } from "node:crypto"
import { getEventHash } from "nostr-tools"
import {
  PendingProductStockDeliveryStore,
  ProductStockDecisionStore,
  acceptMerchantOrderForWalletPayment,
  advanceMerchantOrderStatus,
  buildLocalProductRetryNotice,
  buildMerchantOrderRumorTags,
  buildOrderStockAdjustments,
  commitMerchantOrderInventory,
  confirmMerchantOrderPayment,
  confirmMerchantPayment,
  createMerchantOrderInvoice,
  deriveMerchantOrderStockView,
  deriveMerchantOrderView,
  getLocalProductStockRecoveryForOrder,
  getMerchantInventoryAcceptedOrder,
  getMerchantInventoryProduct,
  getMerchantOrderSummary,
  getUnsettledStockDeliveries,
  isReopenConfirmationCurrent,
  matchesMerchantOrderAcceptance,
  parseOrderMessageRumorEvent,
  publishMerchantPaymentConfirmation,
  publishMerchantWalletPaymentConfirmation,
  readMerchantAcceptedOrder,
  recoverMerchantOrderStockUpdate,
  reopenMerchantOrder,
  resendMerchantOrderInvoice,
  resumeMerchantOrderAcceptancePublication,
  retireAccountSigner,
  retryMerchantAcceptancePublication,
  runMerchantOrderStockUpdate,
  sendMerchantOrderNote,
  sendMerchantShippingUpdate,
  settleMerchantOrderStockUpdate,
  updateMerchantOrderStock,
  verifyMerchantPaymentCandidates,
  type MerchantFulfilmentDependencies,
  type MerchantInvoiceForm,
  type MerchantOrderScope,
  type MerchantPaymentConfirmationTarget,
  type OrderSchema,
  type OrderStockAdjustment,
  type ParsedOrderMessage,
  type PublishMerchantOrderMessageInput,
  type SessionSigner,
  type SignedPublicNostrEvent,
  type StockDeliveryState,
  type StockDeliveryUpdate,
} from "../packages/core/src/internal"
import { buildMerchantConversationSummaries } from "../packages/core/src/protocol/orders/order-conversation-projections"
import { hasUnpublishedAcceptedInventory } from "../packages/core/src/engine/merchant/merchant-order-acceptance"
import { getSelectedOrderNotice } from "../packages/core/src/protocol/orders/merchant-order-view"
import {
  describeMerchantPaymentRefusals,
  getMerchantPaymentVerificationCandidates,
  type MerchantPaymentRefusal,
} from "../packages/core/src/protocol/orders/merchant-payment-verification"
import type { PricingRateInput } from "../packages/core/src/protocol/pricing"
import {
  SHIPPING_NOT_POLICY_PRICED,
  getOrderPolicyShipping,
} from "../packages/core/src/protocol/orders/order-price-binding"
import {
  buildCheckoutPricingIntent,
  orderSchema,
  serializeOrderRumorContent,
} from "../packages/core/src/internal"
import {
  US,
  policyListing,
  preparedPolicyCart,
} from "./support/shipping-policy-cart-fixture"
import { parsePrivateOrderProductFields } from "../packages/core/src/protocol/catalog/product-event"
import type { CommerceProductRecord } from "../packages/core/src/protocol/catalog/product-selection"
import {
  activateMerchantSigner,
  buyer,
  coordinate,
  installMerchantInventoryTestDb,
  listing,
  merchant,
  merchantKey,
  order,
  signInMerchant,
} from "./support/merchant-inventory-fixture"
import { NOW, accepted, harness } from "./support/merchant-invoice-fixture"
import { admitFixture } from "./helpers/public-event"
import { invoiceFixture, realPreimages } from "./support/order-payment-fixture"
import {
  bolt11PaymentHashField,
  bolt11PlainDescriptionField,
} from "./support/bolt11-fixture"
import {
  bolt11PaymentSecretField,
  makeSignedBolt11Fixture,
} from "./support/signed-bolt11-fixture"
import { stubFetch } from "./support/fetch-stub"

const testDb = installMerchantInventoryTestDb([
  "productListingOutbox",
  "localProductWriteIntents",
])

// --- Network guard and browser stubs --------------------------------------

const originalSocket = globalThis.WebSocket
const originalFetch = globalThis.fetch
const navigatorWithLocks = globalThis.navigator as unknown as {
  locks?: unknown
}
const originalLocks = Object.getOwnPropertyDescriptor(
  navigatorWithLocks,
  "locks"
)
let unexpectedNetwork = 0
beforeAll(() => {
  globalThis.WebSocket = class {
    constructor() {
      unexpectedNetwork++
      throw new Error("Real sockets are forbidden in seller order scenarios")
    }
  } as unknown as typeof WebSocket
  globalThis.fetch = stubFetch(async () => {
    unexpectedNetwork++
    throw new Error("Real fetch is forbidden in seller order scenarios")
  })
  // The stock lock is a Web Lock in the browser; bun has none.
  Object.defineProperty(navigatorWithLocks, "locks", {
    configurable: true,
    value: {
      request: async (
        name: string,
        callback: (lock: { name: string }) => unknown
      ) => callback({ name }),
    },
  })
})
afterEach(() => {
  expect(unexpectedNetwork).toBe(0)
})
afterAll(() => {
  globalThis.WebSocket = originalSocket
  globalThis.fetch = originalFetch
  if (originalLocks)
    Object.defineProperty(navigatorWithLocks, "locks", originalLocks)
  else delete navigatorWithLocks.locks
  if (sessionSigner) retireAccountSigner(sessionSigner)
})

/** Web Storage over a Map, for the stock decision and pending delivery stores. */
class MemoryStorage implements Storage {
  private readonly items = new Map<string, string>()
  get length() {
    return this.items.size
  }
  clear() {
    this.items.clear()
  }
  getItem(key: string) {
    return this.items.get(key) ?? null
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null
  }
  removeItem(key: string) {
    this.items.delete(key)
  }
  setItem(key: string, value: string) {
    this.items.set(key, String(value))
  }
}

// --- One mounted Orders screen ---------------------------------------------

/** Order messages by order id, as the merchant's inbox would hold them. */
const histories = new Map<string, ParsedOrderMessage[]>()
const history = (orderId: string) => {
  const messages = histories.get(orderId) ?? []
  histories.set(orderId, messages)
  return messages
}

let clock = Date.now()
/** A message time after every earlier one and after any acceptance so far. */
const tick = () => (clock = Math.max(clock + 1_000, Date.now() + 1_000))

const stockOf = (event: SignedPublicNostrEvent) =>
  event.tags.find((tag) => tag[0] === "stock")?.[1]

function newWorld() {
  const storage = new MemoryStorage()
  const world = {
    /** The screen's fences: signer ready, this action current, this account current. */
    fence: { signer: true, action: true, account: true },
    /** The one action lock of a mounted screen. */
    lock: { current: false },
    notices: [] as string[],
    flashes: [] as string[],
    refreshes: [] as string[],
    stockDeliveries: [] as StockDeliveryUpdate[],
    sessionKeys: new Set<string>(),
    /** Side effects in order: inventory revisions and order messages. */
    events: [] as string[],
    published: [] as PublishMerchantOrderMessageInput[],
    revisions: [] as SignedPublicNostrEvent[],
    /** What the product read and the storefront read return. */
    listings: new Map<string, CommerceProductRecord>(),
    publishFails: false,
    invoicePublishFails: false,
    publishProductResult: true as boolean | "superseded",
    listingDelivery: null as unknown,
    stores: null as unknown as MerchantOrderScope["stores"],
    invoiceStore: null as unknown as ReturnType<typeof harness>["store"],
    deps: {} as MerchantFulfilmentDependencies,
  }
  const publish = (async (input: PublishMerchantOrderMessageInput) => {
    if (input.shouldContinue?.() === false)
      throw new Error("Publish refused: the session changed")
    if (world.publishFails) throw new Error("Relay publish failed")
    world.published.push(input)
    world.events.push(
      `message:${input.type}:${(input.payload as { status?: string }).status ?? ""}`
    )
    echo(input)
    return accepted
  }) as NonNullable<
    MerchantFulfilmentDependencies["publishMerchantOrderMessage"]
  >
  world.deps = {
    publishMerchantOrderMessage: publish,
    getProductsByIds: (async (ids: string[]) => ({
      data: ids.flatMap((id) => world.listings.get(id) ?? []),
    })) as never,
    // What the moved wrapper does, with its listing outbox publish replaced
    // by a recorder: core still signs the inventory revision with the
    // account signer and decides the job states.
    resumeAcceptedOrderPublication: (input) =>
      resumeMerchantOrderAcceptancePublication({
        ...input,
        publishProduct: async (event) => {
          world.revisions.push(event)
          world.events.push(`revision:stock=${stockOf(event)}`)
          return world.publishProductResult
        },
      }),
    confirmMerchantPayment: (input) =>
      confirmMerchantPayment(input, {
        publishPaid: (paid) =>
          publishMerchantPaymentConfirmation(paid, publish),
      }),
    getCachedMerchantStorefront: (async () => ({
      data: [...world.listings.values()],
    })) as never,
    ensureSignedProductListingsQueued: (async (input: {
      signedEvents: SignedPublicNostrEvent[]
    }) => {
      world.events.push("queue")
      return { id: `listing-job-${input.signedEvents[0]!.id}` }
    }) as never,
    deliverQueuedProductListings: (async () => world.listingDelivery) as never,
  }
  const invoices = harness({
    publish: async (input) => {
      if (world.invoicePublishFails) throw new Error("Relay publish failed")
      await input.onRecipientDeliveryStarting?.()
      world.published.push(input)
      world.events.push(`message:${input.type}:`)
      echo(input)
      return accepted
    },
  })
  world.invoiceStore = invoices.store
  world.stores = {
    decisions: new ProductStockDecisionStore(storage),
    pending: new PendingProductStockDeliveryStore(storage),
    invoices: invoices.module,
  }
  return world
}
let world = newWorld()
let sessionSigner: SessionSigner | undefined

beforeEach(() => {
  world = newWorld()
  if (sessionSigner) retireAccountSigner(sessionSigner)
  sessionSigner = activateMerchantSigner(signInMerchant())
})

/**
 * The merchant message as it would come back from the inbox. The rumor is
 * rebuilt as the private builder in merchant-order-publish.ts assembles it.
 */
function echo(input: PublishMerchantOrderMessageInput): ParsedOrderMessage {
  const createdAt = input.inventoryAcceptanceAt ?? tick()
  const rumor = {
    pubkey: input.merchantPubkey,
    kind: 16,
    created_at: Math.floor(createdAt / 1000),
    tags: buildMerchantOrderRumorTags(input),
    content: JSON.stringify({
      ...input.payload,
      orderId: input.orderId,
      merchantPubkey: input.merchantPubkey,
      buyerPubkey: input.buyerPubkey,
      createdAt,
    }),
  }
  const message = parseOrderMessageRumorEvent({
    ...rumor,
    id: getEventHash(rumor),
  } as never)
  history(input.orderId).push(message)
  return message
}

/** A message from the buyer (the order itself, or a payment proof). */
function fromBuyer(
  orderId: string,
  type: "order" | "payment_proof",
  content: string,
  tags: string[][] = []
) {
  const rumor = {
    pubkey: buyer,
    kind: 16,
    // Well before any merchant message or acceptance.
    created_at: Math.floor(Date.now() / 1000) - 3_600 + history(orderId).length,
    tags: [["p", merchant], ["type", type], ["order", orderId], ...tags],
    content,
  }
  history(orderId).push(
    parseOrderMessageRumorEvent({ ...rumor, id: getEventHash(rumor) } as never)
  )
}

/** A listing the product read returns, as the screen's order product query does. */
async function offer(
  name: string,
  stock: number,
  type?: string[],
  revision: { price?: string[]; createdAt?: number } = {}
) {
  const event = await admitFixture(listing(name, { stock, type, ...revision }))
  const record: CommerceProductRecord = {
    product: {
      ...parsePrivateOrderProductFields(event),
      signedProductEvent: event,
    },
    eventId: event.id,
    addressId: coordinate(name),
    dTag: name,
    eventCreatedAt: event.created_at,
  }
  world.listings.set(coordinate(name), record)
  return { event, record }
}

/** A fresh order the buyer placed, with fresh product names. */
async function placeOrder(
  items: Array<{ quantity: number; stock?: number; physical?: boolean }>,
  overrides: Partial<OrderSchema> = {}
) {
  const orderId = `order-${crypto.randomUUID()}`
  const names = items.map((_, index) => `widget-${orderId}-${index}`)
  const offers = []
  for (const [index, item] of items.entries()) {
    offers.push(
      await offer(
        names[index]!,
        item.stock ?? 5,
        item.physical ? ["type", "simple", "physical"] : undefined
      )
    )
  }
  const placed = order(
    orderId,
    items.map((item, index) => ({
      name: names[index]!,
      quantity: item.quantity,
    })),
    overrides
  )
  placed.items = placed.items.map((item, index) =>
    items[index]!.physical ? { ...item, format: "physical" as const } : item
  )
  fromBuyer(orderId, "order", JSON.stringify(placed))
  return { orderId, placed, names, offers }
}

/** A merchant status message published outside the engine (another device). */
async function merchantStatus(
  orderId: string,
  status: string,
  extra: { evidence?: string } = {}
) {
  await world.deps.publishMerchantOrderMessage!({
    merchantPubkey: merchant,
    buyerPubkey: buyer,
    orderId,
    type: "status_update",
    tags: [["status", status]],
    payload: { status, ...extra },
    delivery: "buyer_and_self",
    signerInteraction: "external",
    authenticatedPubkey: merchant,
  } as PublishMerchantOrderMessageInput)
}

type RenderOptions = {
  paymentConfirmationTarget?: MerchantPaymentConfirmationTarget | null
  orderProducts?: CommerceProductRecord[]
  sessionStockDecisionKeys?: ReadonlySet<string>
  /** The account the merchant signer is ready for. */
  account?: string
  onRefreshAcceptedInventory?: () => void
  /** The screen's clock; the current time by default. */
  nowMs?: number
}

/** Build the order as the Orders screen renders it, and the scope it passes. */
async function render(orderId: string, options: RenderOptions = {}) {
  const conversations = buildMerchantConversationSummaries(
    [...history(orderId)],
    merchant
  )
  const selected = conversations.find((c) => c.orderId === orderId) ?? null
  const selectedOrderMessage = selected?.messages?.find(
    (message) => message.type === "order"
  )
  const selectedOrder =
    selectedOrderMessage?.type === "order" ? selectedOrderMessage.payload : null
  let row: Awaited<ReturnType<typeof readMerchantAcceptedOrder>> | null = null
  let readFailed = false
  try {
    row =
      (await readMerchantAcceptedOrder({
        merchantPubkey: merchant,
        orderId,
        order: selectedOrder,
      })) ?? null
  } catch {
    readFailed = true
  }
  const acceptedInventory =
    row && selectedOrder && matchesMerchantOrderAcceptance(row, selectedOrder)
      ? row
      : undefined
  const inventoryAcceptanceConflict =
    readFailed || (!!row && !acceptedInventory)
  const inventoryAcceptanceReady = !readFailed && !inventoryAcceptanceConflict
  const orderSummary = selected ? getMerchantOrderSummary(selected) : null
  // The screen's publication read for the accepted stock.
  const acceptedInventoryUnpublished = acceptedInventory
    ? await hasUnpublishedAcceptedInventory(acceptedInventory)
    : false
  const view = deriveMerchantOrderView({
    merchantPubkey: merchant,
    selected,
    orderSummary,
    acceptedInventory,
    inventoryAcceptanceConflict,
    inventoryAcceptanceReady,
    paymentConfirmationTarget: options.paymentConfirmationTarget ?? null,
    acceptedInventoryUnpublished,
    nowMs: options.nowMs ?? Date.now(),
  })
  const scope: MerchantOrderScope = {
    merchantPubkey: merchant,
    authenticatedPubkey: merchant,
    captureFreshOrderAuthority: () => {
      if (!world.fence.signer)
        throw new Error("Merchant signer is not connected")
      return { accountPubkey: options.account ?? merchant, authGeneration: 1 }
    },
    isCurrentOrderAction: () => world.fence.action,
    isCurrentOrderAccount: (owner) => world.fence.account && owner === merchant,
    selected,
    selectedOrder,
    view,
    orderProducts: options.orderProducts ?? [],
    sessionStockDecisionKeys: options.sessionStockDecisionKeys ?? new Set(),
    lock: world.lock,
    stores: world.stores,
    setInventoryNotice: (message) => world.notices.push(message),
    setStockDelivery: (update) => world.stockDeliveries.push(update),
    updateSessionStockDecisionKeys: (update) => {
      world.sessionKeys = update(world.sessionKeys)
    },
    flash: (message) => world.flashes.push(message),
    refreshAcceptedInventory: async (_merchant, id) => {
      world.refreshes.push(`accepted-inventory:${id}`)
      options.onRefreshAcceptedInventory?.()
    },
    refreshStockJournal: async (_merchant, id) => {
      world.refreshes.push(`stock-journal:${id}`)
    },
    refreshProducts: async () => {
      world.refreshes.push("products")
    },
    deps: world.deps,
  }
  return {
    selected,
    selectedOrder,
    orderSummary,
    acceptedInventory,
    view,
    scope,
  }
}

const actionsOf = (view: { orderActions: Array<{ action: string }> }) =>
  view.orderActions.map((action) => action.action)
const inventoryStock = async (name: string) =>
  (await getMerchantInventoryProduct(testDb, coordinate(name)))?.stock
const acceptedRow = (orderId: string) =>
  getMerchantInventoryAcceptedOrder(testDb, merchant, orderId)
const statusMessages = () =>
  world.published.filter((input) => input.type === "status_update")

/**
 * The error an action fails with. Bun's `expect(promise).rejects` stalls a
 * Dexie transaction the action opens after earlier awaits, so the stock
 * moving actions are awaited directly.
 */
const failureOf = (action: Promise<unknown>) =>
  action.then(
    () => null,
    (error: Error) => error.message
  )

/** Accept through the engine, as the screen's "Accept order" button does. */
async function accept(orderId: string) {
  const { scope } = await render(orderId)
  return advanceMerchantOrderStatus(scope, { nextStatus: "accepted" })
}

// --- T1 ---------------------------------------------------------------------

describe("T1 accepting an order", () => {
  it("reserves stock, republishes the listing with the new stock, then tells the buyer", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    const before = await render(orderId)
    expect(actionsOf(before.view)).toEqual(["cancel", "accept"])

    const result = await advanceMerchantOrderStatus(before.scope, {
      nextStatus: "accepted",
    })

    expect(await inventoryStock(names[0]!)).toBe(3)
    const row = await acceptedRow(orderId)
    expect(row).toBeDefined()
    expect(world.events).toEqual([
      "revision:stock=3",
      "message:status_update:accepted",
    ])
    expect(world.revisions[0]!.pubkey).toBe(merchant)
    const [status] = statusMessages()
    expect(status!.payload).toEqual({ status: "accepted" })
    expect(status!.inventoryAcceptanceAt).toBe(row!.acceptedAt)
    expect(status!.delivery).toBe("buyer_and_self")
    expect(world.notices).toEqual([
      "Accepted and inventory saved on this device. Signing and delivery may still be pending.",
    ])
    expect(world.refreshes).toEqual([`accepted-inventory:${orderId}`])
    expect(result.delivery).toBe(accepted)
    expect(result.actionConversation.orderId).toBe(orderId)
    expect(world.lock.current).toBe(false)

    // The accepted order now reads as accepted; accepting again debits nothing.
    const after = await render(orderId)
    expect(after.view.merchantOrderState.accepted).toBe(true)
    await advanceMerchantOrderStatus(after.scope, { nextStatus: "accepted" })
    expect(await inventoryStock(names[0]!)).toBe(3)
  })

  it("refuses a second order action while the first is running", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    const { scope } = await render(orderId)
    const first = advanceMerchantOrderStatus(scope, { nextStatus: "accepted" })
    await expect(
      advanceMerchantOrderStatus(scope, { nextStatus: "cancelled" })
    ).rejects.toThrow("Another order action is already in progress.")
    await first
    expect(await inventoryStock(names[0]!)).toBe(3)
    expect(statusMessages().map((input) => input.payload)).toEqual([
      { status: "accepted" },
    ])
  })

  it("when telling the buyer fails, the acceptance stands and the action resolves without a delivery", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    world.publishFails = true
    const result = await accept(orderId)
    expect(result.delivery).toBeUndefined()
    expect(await inventoryStock(names[0]!)).toBe(3)
    expect(world.revisions).toHaveLength(1)
    expect(world.notices).toEqual([
      "Accepted and inventory saved on this device. Signing and delivery may still be pending.",
      "Accepted locally. The buyer notification and inventory publication can be retried.",
    ])
  })

  it("PINNED: a session change after the stock is reserved fails the action, but the stock stays reserved", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    const { scope } = await render(orderId, {
      onRefreshAcceptedInventory: () => {
        world.fence.action = false
      },
    })
    await expect(
      advanceMerchantOrderStatus(scope, { nextStatus: "accepted" })
    ).rejects.toThrow("Merchant signer session changed")
    expect(await inventoryStock(names[0]!)).toBe(3)
    expect(await acceptedRow(orderId)).toBeDefined()
    expect(world.revisions).toHaveLength(0)
    expect(world.published).toHaveLength(0)
    expect(world.notices).toEqual([
      "Accepted and inventory saved on this device. Signing and delivery may still be pending.",
      // Money-path 36: the notice says why.
      "Accepted locally. Inventory publication needs retry. Reconnect the merchant account before changing inventory.",
      "Accepted locally. The buyer notification and inventory publication can be retried.",
    ])
  })
})

// --- T2 ---------------------------------------------------------------------

describe("T2 declining, cancelling, refund requested and reopening", () => {
  it("declining a pending order publishes cancelled and reserves nothing", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    const { view, scope } = await render(orderId)
    const decline = view.actionView.destructiveActions[0]!
    expect(decline.label).toBe("Decline order")
    await advanceMerchantOrderStatus(scope, { nextStatus: decline.status! })
    expect(statusMessages().map((input) => input.payload)).toEqual([
      { status: "cancelled" },
    ])
    expect(await acceptedRow(orderId)).toBeUndefined()
    expect(await inventoryStock(names[0]!)).toBeUndefined()
  })

  it("cancelling an accepted order releases the reserved stock, republishes the listing with it, then publishes cancelled", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    await accept(orderId)
    const { view, scope } = await render(orderId)
    expect(view.actionView.destructiveActions[0]!.label).toBe("Cancel order")
    await advanceMerchantOrderStatus(scope, { nextStatus: "cancelled" })
    expect(statusMessages().map((input) => input.payload)).toEqual([
      { status: "accepted" },
      { status: "cancelled" },
    ])
    expect(await inventoryStock(names[0]!)).toBe(5)
    expect(world.events).toEqual([
      "revision:stock=3",
      "message:status_update:accepted",
      "revision:stock=5",
      "message:status_update:cancelled",
    ])
    expect(world.notices.at(-1)).toBe(
      "Reserved stock released on this device. Signing and delivery may still be pending."
    )
    expect((await acceptedRow(orderId))!.stockMoves).toEqual([
      { kind: "released", at: expect.any(Number) },
    ])
  })

  it("a cancel releases once: a second cancel after a failed message, the acceptance retry and a reload release nothing more", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    await accept(orderId)
    world.publishFails = true
    expect(
      await failureOf(
        advanceMerchantOrderStatus((await render(orderId)).scope, {
          nextStatus: "cancelled",
        })
      )
    ).toBe("Relay publish failed")
    expect(await inventoryStock(names[0]!)).toBe(5)
    world.publishFails = false

    await advanceMerchantOrderStatus((await render(orderId)).scope, {
      nextStatus: "cancelled",
    })
    await retryMerchantAcceptancePublication((await render(orderId)).scope)
    const reloaded = await render(orderId)

    expect(reloaded.view.merchantOrderState.status).toBe("cancelled")
    expect(await inventoryStock(names[0]!)).toBe(5)
    expect(world.revisions.map(stockOf)).toEqual(["3", "5"])
    expect((await acceptedRow(orderId))!.stockMoves).toHaveLength(1)
    expect(statusMessages().map((input) => input.payload)).toEqual([
      { status: "accepted" },
      { status: "cancelled" },
    ])
  })

  it("when republishing the released stock fails, the release stands and the acceptance retry publishes it", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    await accept(orderId)
    const resume = world.deps.resumeAcceptedOrderPublication!
    world.deps.resumeAcceptedOrderPublication = async () => {
      throw new Error("Signer unavailable")
    }
    await advanceMerchantOrderStatus((await render(orderId)).scope, {
      nextStatus: "cancelled",
    })
    expect(await inventoryStock(names[0]!)).toBe(5)
    expect(world.revisions.map(stockOf)).toEqual(["3"])
    // Money-path 36: the notice says why (was: the error was dropped).
    expect(world.notices.slice(-2)).toEqual([
      "Reserved stock released on this device. Signing and delivery may still be pending.",
      "Reserved stock released locally. Inventory publication needs retry. Signer unavailable.",
    ])

    world.deps.resumeAcceptedOrderPublication = resume
    await retryMerchantAcceptancePublication((await render(orderId)).scope)
    expect(world.revisions.map(stockOf)).toEqual(["3", "5"])
    expect(await inventoryStock(names[0]!)).toBe(5)
  })

  it("reopening a cancelled accepted order reserves its stock again, once, before publishing the reopen", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    await accept(orderId)
    await advanceMerchantOrderStatus((await render(orderId)).scope, {
      nextStatus: "cancelled",
    })
    const { view, scope } = await render(orderId)
    const input = view.currentReopenInput!
    expect(input.transition.payload.status).toBe("accepted")

    await reopenMerchantOrder(scope, input)
    expect(await inventoryStock(names[0]!)).toBe(3)
    expect(world.events.slice(-2)).toEqual([
      "revision:stock=3",
      "message:status_update:accepted",
    ])
    expect(world.notices.at(-1)).toBe(
      "Stock reserved again on this device. Signing and delivery may still be pending."
    )
    expect((await render(orderId)).view.merchantOrderState.status).toBe(
      "accepted"
    )

    // The same reopen again, or the acceptance retry, reserves nothing more.
    await reopenMerchantOrder((await render(orderId)).scope, input)
    await retryMerchantAcceptancePublication((await render(orderId)).scope)
    expect(await inventoryStock(names[0]!)).toBe(3)
    expect(world.revisions.map(stockOf)).toEqual(["3", "5", "3"])
    expect(
      (await acceptedRow(orderId))!.stockMoves!.map((move) => move.kind)
    ).toEqual(["released", "reserved"])
  })

  it("reopening when the released stock was sold meanwhile is refused as acceptance is, and publishes nothing", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    await accept(orderId)
    await advanceMerchantOrderStatus((await render(orderId)).scope, {
      nextStatus: "cancelled",
    })
    const otherId = `order-${crypto.randomUUID()}`
    fromBuyer(
      otherId,
      "order",
      JSON.stringify(order(otherId, [{ name: names[0]!, quantity: 4 }]))
    )
    await accept(otherId)
    expect(await inventoryStock(names[0]!)).toBe(1)
    const sent = world.published.length
    const revisions = world.revisions.length

    const { view, scope } = await render(orderId)
    expect(
      await failureOf(reopenMerchantOrder(scope, view.currentReopenInput!))
    ).toBe("Insufficient ordinary stock")
    expect(await inventoryStock(names[0]!)).toBe(1)
    expect(world.published).toHaveLength(sent)
    expect(world.revisions).toHaveLength(revisions)
    expect((await render(orderId)).view.merchantOrderState.status).toBe(
      "cancelled"
    )
  })

  it("declining a pending order and reopening it to pending reserve and release nothing", async () => {
    const accepted = await placeOrder([{ quantity: 2 }])
    await accept(accepted.orderId)
    const name = accepted.names[0]!
    const pendingId = `order-${crypto.randomUUID()}`
    fromBuyer(
      pendingId,
      "order",
      JSON.stringify(order(pendingId, [{ name, quantity: 1 }]))
    )
    const revisions = world.revisions.length

    await advanceMerchantOrderStatus((await render(pendingId)).scope, {
      nextStatus: "cancelled",
    })
    expect(await inventoryStock(name)).toBe(3)
    const { view, scope } = await render(pendingId)
    expect(view.currentReopenInput!.transition.payload.status).toBe("pending")
    await reopenMerchantOrder(scope, view.currentReopenInput!)

    expect(await inventoryStock(name)).toBe(3)
    expect(await acceptedRow(pendingId)).toBeUndefined()
    expect(world.revisions).toHaveLength(revisions)
  })

  it("a refund-requested order offers no action and no stock adjustment", async () => {
    const { orderId, offers } = await placeOrder([{ quantity: 2 }])
    await merchantStatus(orderId, "refund_requested")
    const { selected, orderSummary, acceptedInventory, view } =
      await render(orderId)
    expect(view.orderActions).toEqual([])
    expect(view.actionView.hasNextStep).toBe(false)
    const stock = deriveMerchantOrderStockView({
      merchantPubkey: merchant,
      selected,
      orderSummary,
      acceptedInventory,
      inventoryAcceptanceReady: true,
      stockDecisionHydratedSelectionId: "same",
      selectedStockDecisionId: "same",
      localStockJournalLoaded: true,
      localStockJournal: [],
      orderProducts: offers.map((offered) => offered.record),
      stockDelivery: null,
      sessionStockDecisionKeys: new Set(),
      merchantOrderState: view.merchantOrderState,
      stockDecisionStore: world.stores.decisions,
    })
    expect(stock.stockAdjustments).toEqual([])
  })

  it("a cancelled order offers only reopen, which publishes the earlier status with the cancellation it reopens", async () => {
    const { orderId } = await placeOrder([{ quantity: 1 }])
    await merchantStatus(orderId, "cancelled")
    const cancellationId = history(orderId).at(-1)!.id
    const { view, scope } = await render(orderId)
    expect(actionsOf(view)).toEqual(["reopen"])
    const input = view.currentReopenInput!
    expect(input.transition.payload.reopens).toBe(cancellationId)
    expect(isReopenConfirmationCurrent(input, view.currentReopenInput)).toBe(
      true
    )
    expect(
      isReopenConfirmationCurrent(input, {
        ...input,
        transition: {
          ...input.transition,
          payload: { ...input.transition.payload, reopens: "f".repeat(64) },
        },
      })
    ).toBe(false)
    expect(isReopenConfirmationCurrent(input, null)).toBe(false)

    const result = await reopenMerchantOrder(scope, input)
    expect(result.delivery).toBe(accepted)
    const [reopen] = statusMessages().slice(-1)
    expect(reopen!.tags).toEqual([
      ["status", "pending"],
      ["reopens", cancellationId],
    ])
    expect((await render(orderId)).view.merchantOrderState.status).toBe(
      "pending"
    )
  })
})

// --- T3 ---------------------------------------------------------------------

/** A signed invoice for 100 sats, valid at the invoice module's clock. */
const bolt11 = (fill = 7) =>
  makeSignedBolt11Fixture({
    hrp: "lnbc1000n",
    createdAt: NOW / 1000,
    fields: [
      bolt11PaymentHashField(new Uint8Array(32).fill(fill)),
      bolt11PaymentSecretField(),
      bolt11PlainDescriptionField(),
    ],
  })

const manualForm = (invoice: string): MerchantInvoiceForm => ({
  invoice,
  invoiceNote: "  Thanks  ",
  invoiceAmountSats: 100,
  nwc: { receivingWalletId: null, connection: null },
  profileInvoiceAvailable: false,
  weblnAvailable: false,
  nwcInvoiceAvailable: false,
})
const MANUAL_ERROR =
  "Could not validate and send the pasted invoice. Check it and try again."
const invoiceRequests = () =>
  world.published.filter((input) => input.type === "payment_request")

describe("T3 sending and resending an invoice", () => {
  it("sends one payment request and saves it as sent; resending sends the same invoice again", async () => {
    const { orderId } = await placeOrder([{ quantity: 1 }])
    await accept(orderId)
    const { view, scope } = await render(orderId)
    expect(view.canSendInvoice).toBe(true)
    const invoice = bolt11()

    const created = await createMerchantOrderInvoice(
      scope,
      "manual",
      manualForm(invoice)
    )
    expect(created.invoiceScope).toEqual({
      merchantPubkey: merchant,
      buyerPubkey: buyer,
      orderId,
    })
    expect(invoiceRequests()).toHaveLength(1)
    expect(invoiceRequests()[0]!.payload).toEqual({
      invoice,
      amount: 100,
      currency: "SATS",
      note: "Thanks",
    })
    expect(await world.invoiceStore.get(merchant, orderId)).toMatchObject({
      invoice,
      deliveryState: "sent",
    })

    const resent = await resendMerchantOrderInvoice(
      (await render(orderId)).scope
    )
    expect(resent.delivery).toBe(accepted)
    expect(invoiceRequests()).toHaveLength(2)
    expect(invoiceRequests()[1]!.payload).toEqual(invoiceRequests()[0]!.payload)
    expect(world.invoiceStore.rows.size).toBe(1)
  })

  // Was PINNED as "all fail with the source's generic message" (known issues
  // batch 2): each refusal now says why; nothing is sent either way.
  it("a second invoice, a guest order and an ineligible order are refused with their own reason, and nothing is sent", async () => {
    const { orderId } = await placeOrder([{ quantity: 1 }])
    await accept(orderId)
    await createMerchantOrderInvoice(
      (await render(orderId)).scope,
      "manual",
      manualForm(bolt11())
    )
    const sent = invoiceRequests().length
    await expect(
      createMerchantOrderInvoice(
        (await render(orderId)).scope,
        "manual",
        manualForm(bolt11(8))
      )
    ).rejects.toThrow("An invoice was already sent for this order.")

    const guest = await placeOrder([{ quantity: 1 }], {
      buyerIdentityKind: "guest_ephemeral",
      guestContact: { email: "buyer@example.com" },
    })
    await merchantStatus(guest.orderId, "accepted")
    const guestView = await render(guest.orderId)
    expect(guestView.view.buyerInboxKnown).toBe(false)
    expect(guestView.view.canSendInvoice).toBe(false)
    await expect(
      createMerchantOrderInvoice(
        guestView.scope,
        "manual",
        manualForm(bolt11())
      )
    ).rejects.toThrow(
      "This order has no confirmed Nostr reply inbox. Follow up using the contact details on the order."
    )

    const pending = await placeOrder([{ quantity: 1 }])
    const pendingView = await render(pending.orderId)
    expect(pendingView.view.canSendInvoice).toBe(false)
    await expect(
      createMerchantOrderInvoice(
        pendingView.scope,
        "manual",
        manualForm(bolt11())
      )
    ).rejects.toThrow("This order is not eligible for an invoice.")

    expect(invoiceRequests()).toHaveLength(sent)
    expect(world.invoiceStore.rows.size).toBe(1)
  })

  it("after a failed first send the invoice stays pending, and resending delivers the same bytes", async () => {
    const { orderId } = await placeOrder([{ quantity: 1 }])
    await accept(orderId)
    const invoice = bolt11()
    world.invoicePublishFails = true
    await expect(
      createMerchantOrderInvoice(
        (await render(orderId)).scope,
        "manual",
        manualForm(invoice)
      )
    ).rejects.toThrow(MANUAL_ERROR)
    expect(await world.invoiceStore.get(merchant, orderId)).toMatchObject({
      invoice,
      deliveryState: "pending",
      deliveryAttempted: false,
    })

    world.invoicePublishFails = false
    await resendMerchantOrderInvoice((await render(orderId)).scope)
    expect(invoiceRequests()).toHaveLength(1)
    expect(invoiceRequests()[0]!.payload).toMatchObject({ invoice })
    expect(await world.invoiceStore.get(merchant, orderId)).toMatchObject({
      invoice,
      deliveryState: "sent",
    })
  })

  it("a failed resend shows one fixed message", async () => {
    const { orderId } = await placeOrder([{ quantity: 1 }])
    await accept(orderId)
    await expect(
      resendMerchantOrderInvoice((await render(orderId)).scope)
    ).rejects.toThrow(
      "Could not redeliver the saved invoice. Refresh and try again."
    )
  })
})

// Owner decision D1 (2026-12-02): no new invoice while the last one sent can
// still be paid; one may be made once it expires; resend keeps working. The
// rule reads the order's history, so it holds on another device too.
describe("T3b a new invoice while the last one sent can still be paid", () => {
  /** `bolt11()` is made at NOW with BOLT11's default hour of expiry. */
  const PAYABLE_UNTIL = NOW + 3_600_000

  /** The same seller on another device: the order's history, no saved invoice. */
  function onAnotherDevice() {
    const other = harness({
      publish: async (input) => {
        await input.onRecipientDeliveryStarting?.()
        world.published.push(input)
        echo(input)
        return accepted
      },
    })
    world.invoiceStore = other.store
    world.stores = { ...world.stores, invoices: other.module }
    return other
  }

  async function invoicedOrder() {
    const { orderId } = await placeOrder([{ quantity: 1 }])
    await accept(orderId)
    await createMerchantOrderInvoice(
      (await render(orderId)).scope,
      "manual",
      manualForm(bolt11())
    )
    expect(invoiceRequests()).toHaveLength(1)
    return orderId
  }

  it("on another device, an invoice sent and not expired blocks a new one, says until when, and nothing is sent", async () => {
    const orderId = await invoicedOrder()
    onAnotherDevice()

    const { view, scope } = await render(orderId, {
      nowMs: PAYABLE_UNTIL - 1,
    })
    expect(view.canSendInvoice).toBe(true)
    expect(view.canCreateInvoice).toBe(false)
    expect(view.invoicePayableUntil).toBe(PAYABLE_UNTIL)
    expect(
      await failureOf(
        createMerchantOrderInvoice(scope, "manual", manualForm(bolt11(8)))
      )
    ).toBe("An invoice was already sent for this order.")
    expect(invoiceRequests()).toHaveLength(1)
    expect(world.invoiceStore.rows.size).toBe(0)
  })

  it("from the moment it expires a new invoice can be made, and that one blocks the next", async () => {
    const orderId = await invoicedOrder()
    const other = onAnotherDevice()
    other.clock.now = PAYABLE_UNTIL

    const { view, scope } = await render(orderId, { nowMs: PAYABLE_UNTIL })
    expect(view.canCreateInvoice).toBe(true)
    expect(view.invoicePayableUntil).toBeNull()
    const next = makeSignedBolt11Fixture({
      hrp: "lnbc1000n",
      createdAt: PAYABLE_UNTIL / 1000,
      fields: [
        bolt11PaymentHashField(new Uint8Array(32).fill(9)),
        bolt11PaymentSecretField(),
        bolt11PlainDescriptionField(),
      ],
    })
    await createMerchantOrderInvoice(scope, "manual", manualForm(next))
    expect(invoiceRequests()).toHaveLength(2)
    expect(invoiceRequests()[1]!.payload).toMatchObject({ invoice: next })

    const after = await render(orderId, { nowMs: PAYABLE_UNTIL })
    expect(after.view.canCreateInvoice).toBe(false)
    expect(after.view.invoicePayableUntil).toBe(PAYABLE_UNTIL + 3_600_000)
  })

  it("on the device that sent it, the same invoice can still be resent while a new one is refused", async () => {
    const orderId = await invoicedOrder()

    const { view, scope } = await render(orderId, {
      nowMs: PAYABLE_UNTIL - 1,
    })
    expect(view.canSendInvoice).toBe(true)
    expect(view.canCreateInvoice).toBe(false)
    await resendMerchantOrderInvoice(scope)
    expect(invoiceRequests()).toHaveLength(2)
    expect(invoiceRequests()[1]!.payload).toEqual(invoiceRequests()[0]!.payload)
    expect(
      await failureOf(
        createMerchantOrderInvoice(
          (await render(orderId, { nowMs: PAYABLE_UNTIL - 1 })).scope,
          "manual",
          manualForm(bolt11(8))
        )
      )
    ).toBe("An invoice was already sent for this order.")
    expect(invoiceRequests()).toHaveLength(2)
  })

  it("paid and cancelled orders are unchanged: no invoice panel and no invoice", async () => {
    for (const status of ["paid", "cancelled"]) {
      const orderId = await invoicedOrder()
      await merchantStatus(orderId, status)
      world.published.length = 0
      for (const nowMs of [PAYABLE_UNTIL - 1, PAYABLE_UNTIL]) {
        const { view, scope } = await render(orderId, { nowMs })
        expect(view.canSendInvoice).toBe(false)
        expect(view.canCreateInvoice).toBe(false)
        expect(view.invoicePayableUntil).toBeNull()
        expect(
          await failureOf(
            createMerchantOrderInvoice(scope, "manual", manualForm(bolt11(8)))
          )
        ).toBe("This order is not eligible for an invoice.")
      }
      expect(invoiceRequests()).toHaveLength(0)
    }
  })
})

// --- T4 ---------------------------------------------------------------------

const paidMessages = () =>
  statusMessages().filter(
    (input) => (input.payload as { status?: string }).status === "paid"
  )

describe("T4 confirming payment by hand", () => {
  it("publishes paid with the merchant's confirmation and reserves nothing again", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    await accept(orderId)
    await createMerchantOrderInvoice(
      (await render(orderId)).scope,
      "manual",
      manualForm(bolt11())
    )
    const { view, selected, selectedOrder, scope } = await render(orderId)
    expect(actionsOf(view)).toEqual(["cancel", "confirm_payment"])

    const result = await confirmMerchantOrderPayment(scope, {
      merchantPubkey: merchant,
      buyerPubkey: selected!.buyerPubkey,
      orderId,
      delivery: view.operationalDelivery,
      order: selectedOrder,
    })
    expect(result.result.payment).toBe("confirmed")
    expect(paidMessages().map((input) => input.payload)).toEqual([
      { status: "paid", evidence: "merchant_confirmation" },
    ])
    expect(await inventoryStock(names[0]!)).toBe(3)
    expect(world.revisions).toHaveLength(1)
    const paid = await render(orderId)
    expect(paid.view.merchantPaid).toBe(true)
  })

  it("on an accepted order with no invoice sent, confirm payment is offered beside the invoice form and confirms as it does after an invoice", async () => {
    // Known issues batch 22 (owner, paid run): the buyer had already paid, and
    // the seller could only send an invoice or cancel.
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    await accept(orderId)
    const { view, selected, selectedOrder, scope } = await render(orderId)
    expect(view.merchantOrderState.invoiceSent).toBeFalsy()
    expect(view.buyerInboxKnown).toBe(true)
    expect(actionsOf(view)).toEqual(["cancel", "confirm_payment"])
    expect(view.actionView.primaryButtonActions.map((a) => a.label)).toEqual([
      "Confirm payment received",
    ])
    expect(view.canSendInvoice).toBe(true)
    const target: MerchantPaymentConfirmationTarget = {
      conversationId: selected!.id,
      orderId,
    }
    expect(
      (await render(orderId, { paymentConfirmationTarget: target })).view
        .paymentConfirmationSelection?.orderId
    ).toBe(orderId)

    await confirmMerchantOrderPayment(scope, {
      merchantPubkey: merchant,
      buyerPubkey: selected!.buyerPubkey,
      orderId,
      delivery: view.operationalDelivery,
      order: selectedOrder,
    })
    expect(paidMessages().map((input) => input.payload)).toEqual([
      { status: "paid", evidence: "merchant_confirmation" },
    ])
    expect(await inventoryStock(names[0]!)).toBe(3)
    expect(world.events).toEqual([
      "revision:stock=3",
      "message:status_update:accepted",
      "message:status_update:paid",
    ])
    expect((await render(orderId)).view.merchantPaid).toBe(true)
  })

  it("on an order not yet accepted, confirming payment reserves stock and republishes the listing at once, as acceptance does, but sends no acceptance", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    // A payment secret that hashes to the invoice (triage 9: the merchant
    // side checks it; a placeholder value is no longer evidence).
    const paidInvoice = invoiceFixture(51)
    fromBuyer(
      orderId,
      "payment_proof",
      JSON.stringify({
        invoice: paidInvoice,
        preimage: realPreimages.get(paidInvoice),
        action: "invoice",
      }),
      [
        ["amount", "20"],
        ["currency", "SATS"],
        ["rail", "lightning"],
      ]
    )
    const { view, selected, selectedOrder, scope } = await render(orderId)
    expect(view.merchantOrderState.accepted).toBeFalsy()
    expect(actionsOf(view)).toEqual(["cancel", "confirm_payment"])
    const target: MerchantPaymentConfirmationTarget = {
      conversationId: selected!.id,
      orderId,
    }
    expect(
      (await render(orderId, { paymentConfirmationTarget: target })).view
        .paymentConfirmationSelection?.orderId
    ).toBe(orderId)

    await confirmMerchantOrderPayment(scope, {
      merchantPubkey: merchant,
      buyerPubkey: selected!.buyerPubkey,
      orderId,
      delivery: view.operationalDelivery,
      order: selectedOrder,
    })
    expect(await inventoryStock(names[0]!)).toBe(3)
    expect(await acceptedRow(orderId)).toBeDefined()
    expect(world.revisions).toHaveLength(1)
    expect(world.revisions[0]!.pubkey).toBe(merchant)
    expect(world.events).toEqual([
      "revision:stock=3",
      "message:status_update:paid",
    ])
    expect(world.notices).toEqual([
      "Accepted and inventory saved on this device. Signing and delivery may still be pending.",
    ])
  })

  it("when that listing publish fails, the confirmation still publishes paid, the notice says it needs retry, and the acceptance retry publishes it", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    const resume = world.deps.resumeAcceptedOrderPublication!
    world.deps.resumeAcceptedOrderPublication = async () => {
      throw new Error("Signer unavailable")
    }
    const { view, selected, selectedOrder, scope } = await render(orderId)
    await confirmMerchantOrderPayment(scope, {
      merchantPubkey: merchant,
      buyerPubkey: selected!.buyerPubkey,
      orderId,
      delivery: view.operationalDelivery,
      order: selectedOrder,
    })
    expect(await inventoryStock(names[0]!)).toBe(3)
    expect(world.events).toEqual(["message:status_update:paid"])
    expect(world.notices).toEqual([
      "Accepted and inventory saved on this device. Signing and delivery may still be pending.",
      "Accepted locally. Inventory publication needs retry. Signer unavailable.",
    ])

    world.deps.resumeAcceptedOrderPublication = resume
    await retryMerchantAcceptancePublication((await render(orderId)).scope)
    expect(world.revisions.map(stockOf)).toEqual(["3"])
    // Paid already tells the buyer more than accepted would.
    expect(world.events).toEqual([
      "message:status_update:paid",
      "revision:stock=3",
    ])
  })

  it("cancelling after that confirmation releases the stock it reserved and republishes the listing", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    const { view, selected, selectedOrder, scope } = await render(orderId)
    await confirmMerchantOrderPayment(scope, {
      merchantPubkey: merchant,
      buyerPubkey: selected!.buyerPubkey,
      orderId,
      delivery: view.operationalDelivery,
      order: selectedOrder,
    })
    expect(await inventoryStock(names[0]!)).toBe(3)
    expect(world.revisions).toHaveLength(1)

    await advanceMerchantOrderStatus((await render(orderId)).scope, {
      nextStatus: "cancelled",
    })
    expect(await inventoryStock(names[0]!)).toBe(5)
    expect(world.events).toEqual([
      "revision:stock=3",
      "message:status_update:paid",
      "revision:stock=5",
      "message:status_update:cancelled",
    ])
  })

  it("on a paid order whose listing price rose since checkout, refuses without the merchant's consent, then accepts at the buyer's price with it", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    await offer(names[0]!, 5, undefined, {
      price: ["price", "20", "SATS"],
      createdAt: 1_700_000_050,
    })
    const { view, selected, selectedOrder, scope } = await render(orderId)
    const input = {
      merchantPubkey: merchant,
      buyerPubkey: selected!.buyerPubkey,
      orderId,
      delivery: view.operationalDelivery,
      order: selectedOrder,
    }
    expect(await failureOf(confirmMerchantOrderPayment(scope, input))).toBe(
      "Order line quotes less than the signed product price."
    )
    expect(await acceptedRow(orderId)).toBeUndefined()
    expect(await inventoryStock(names[0]!)).toBeUndefined()
    expect(paidMessages()).toHaveLength(0)

    await confirmMerchantOrderPayment(scope, input, {
      buyerQuoteAccepted: true,
    })
    expect(await acceptedRow(orderId)).toBeDefined()
    expect(await inventoryStock(names[0]!)).toBe(3)
    expect(paidMessages().map((message) => message.payload)).toEqual([
      { status: "paid", evidence: "merchant_confirmation" },
    ])
  })

  it("refuses a confirmation captured for another account, and stores nothing", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    const { view, selected, selectedOrder } = await render(orderId)
    const { scope } = await render(orderId, { account: "c".repeat(64) })
    await expect(
      confirmMerchantOrderPayment(scope, {
        merchantPubkey: merchant,
        buyerPubkey: selected!.buyerPubkey,
        orderId,
        delivery: view.operationalDelivery,
        order: selectedOrder,
      })
    ).rejects.toThrow("Payment confirmation belongs to another account")
    expect(await acceptedRow(orderId)).toBeUndefined()
    expect(await inventoryStock(names[0]!)).toBeUndefined()
    expect(world.published).toHaveLength(0)
  })
})

// --- T5 ---------------------------------------------------------------------

describe("T5 payment confirmed by the merchant's wallet", () => {
  async function walletPaid(physical: boolean) {
    const { orderId } = await placeOrder([{ quantity: 1, physical }])
    await merchantStatus(orderId, "accepted")
    // As the payment automation provider publishes it.
    await publishMerchantWalletPaymentConfirmation(
      {
        merchantPubkey: merchant,
        candidate: {
          buyerPubkey: buyer,
          orderId,
          invoice: bolt11(),
          expectedAmountMsats: 100_000,
          delivery: "buyer_and_self",
        } as never,
        authenticatedPubkey: merchant,
        shouldContinue: () => true,
      },
      world.deps.publishMerchantOrderMessage
    )
    return render(orderId)
  }

  it("a physical order reads as paid by the wallet and offers shipping, not confirmation", async () => {
    const { view } = await walletPaid(true)
    expect(view.merchantPaid).toBe(true)
    expect(view.merchantOrderState.paymentEvidence).toBe("merchant_wallet")
    expect(actionsOf(view)).toEqual(["cancel", "record_shipment"])
    expect(view.canRecordShipping).toBe(true)
    expect(view.actionView.nextStep).toBe("shipping")
  })

  it("a digital order reads as paid by the wallet and offers delivery confirmation", async () => {
    const { view } = await walletPaid(false)
    expect(view.merchantOrderState.paymentEvidence).toBe("merchant_wallet")
    expect(actionsOf(view)).toEqual(["cancel", "complete"])
    expect(view.actionView.primaryButtonActions[0]!.label).toBe(
      "Confirm delivery"
    )
    expect(view.canRecordShipping).toBe(false)
  })
})

// --- T5b --------------------------------------------------------------------

describe("T5b the automatic check accepts an unaccepted order before paid (known issues batch 25)", () => {
  // A pay-now order: the buyer paid an invoice for its own total, fetched
  // from the seller's Lightning address, and sent its proof. The seller's
  // wallet reports every invoice settled; acceptance, the listing signature
  // and the stock are real.
  let confirmedEvidence = new Set<string>()
  let refusedEvidence = new Map<string, MerchantPaymentRefusal>()
  let lookups: string[] = []
  beforeEach(() => {
    confirmedEvidence = new Set()
    refusedEvidence = new Map()
    lookups = []
  })

  /** The buyer's proof of a paid invoice for `sats`. */
  function payNow(orderId: string, sats: number) {
    const preimage = crypto.getRandomValues(new Uint8Array(32))
    const invoice = makeSignedBolt11Fixture({
      hrp: `lnbc${sats * 10}n`,
      createdAt: Math.floor(Date.now() / 1000),
      fields: [
        bolt11PaymentHashField(
          new Uint8Array(createHash("sha256").update(preimage).digest())
        ),
        bolt11PaymentSecretField(),
        bolt11PlainDescriptionField(),
      ],
    })
    fromBuyer(
      orderId,
      "payment_proof",
      JSON.stringify({
        invoice,
        preimage: Buffer.from(preimage).toString("hex"),
        action: "invoice",
      }),
      [
        ["amount", String(sats)],
        ["currency", "SATS"],
        ["rail", "lightning"],
      ]
    )
  }

  /** The seller's conversations as the check reads them. */
  const conversationsOf = (...orderIds: string[]) =>
    buildMerchantConversationSummaries(
      orderIds.flatMap((orderId) => [...history(orderId)]),
      merchant
    )

  /** A read time after every action so far: the clock has moved on. */
  async function readNow() {
    const start = Date.now()
    while (Date.now() === start)
      await new Promise((resolve) => setTimeout(resolve, 1))
    return Date.now()
  }

  /** One pass, as the payment automation provider runs it. */
  async function autoCheck(
    conversations: ReturnType<typeof conversationsOf>,
    {
      readAt,
      pricingRate = null,
    }: { readAt?: number; pricingRate?: PricingRateInput } = {}
  ) {
    return verifyMerchantPaymentCandidates({
      merchantPubkey: merchant,
      candidates: getMerchantPaymentVerificationCandidates(conversations),
      readAt: readAt ?? (await readNow()),
      confirmedEvidence,
      refusedEvidence,
      refusalInputs: JSON.stringify(pricingRate),
      lookupInvoice: async (candidate) => {
        lookups.push(candidate.orderId)
        return {
          type: "incoming",
          state: "settled",
          invoice: candidate.invoice,
          paymentHash: candidate.paymentHash!,
          amountMsats: candidate.expectedAmountMsats,
          settledAt: Math.floor(Date.now() / 1000),
        }
      },
      acceptOrder: (candidate) =>
        acceptMerchantOrderForWalletPayment(
          {
            merchantPubkey: merchant,
            authenticatedPubkey: merchant,
            shouldContinue: () => world.fence.action,
            order: candidate.order,
            pricingRate,
            decisions: world.stores.decisions,
          },
          world.deps
        ),
      publishConfirmation: async (candidate) => {
        await publishMerchantWalletPaymentConfirmation(
          {
            merchantPubkey: merchant,
            candidate,
            authenticatedPubkey: merchant,
            shouldContinue: () => world.fence.action,
          },
          world.deps.publishMerchantOrderMessage
        )
      },
    })
  }

  const confirmInput = async (orderId: string) => {
    const { view, selected, selectedOrder, scope } = await render(orderId)
    return {
      scope,
      input: {
        merchantPubkey: merchant,
        buyerPubkey: selected!.buyerPubkey,
        orderId,
        delivery: view.operationalDelivery,
        order: selectedOrder,
      },
    }
  }

  /** Hold the next listing publish until the returned release is called. */
  function holdListingPublish() {
    const resume = world.deps.resumeAcceptedOrderPublication!
    let release!: () => void
    const released = new Promise<void>((resolve) => (release = resolve))
    let entered!: () => void
    const reached = new Promise<void>((resolve) => (entered = resolve))
    world.deps.resumeAcceptedOrderPublication = async (input) => {
      world.deps.resumeAcceptedOrderPublication = resume
      entered()
      await released
      return resume(input)
    }
    return { reached, release }
  }

  it("an honest pay-now order with a settled invoice is accepted once, its listing published, then paid published once", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    payNow(orderId, 20)
    expect((await render(orderId)).view.merchantOrderState.accepted).toBeFalsy()

    const result = await autoCheck(conversationsOf(orderId))
    expect(result).toMatchObject({ checked: 1, verified: 1, refused: [] })
    expect(await inventoryStock(names[0]!)).toBe(3)
    expect(await acceptedRow(orderId)).toBeDefined()
    expect(world.revisions).toHaveLength(1)
    expect(world.revisions[0]!.pubkey).toBe(merchant)
    // As Confirm payment: the listing first, then paid; no acceptance message.
    expect(world.events).toEqual([
      "revision:stock=3",
      "message:status_update:paid",
    ])
    expect(paidMessages().map((input) => input.payload)).toEqual([
      { status: "paid", evidence: "merchant_wallet" },
    ])

    expect(await autoCheck(conversationsOf(orderId))).toMatchObject({
      checked: 0,
      verified: 0,
    })
    expect(world.events).toHaveLength(2)
    const paid = await render(orderId)
    expect(paid.view.merchantPaid).toBe(true)
    expect(paid.acceptedInventory).toBeDefined()
  })

  it("a quote below the listing is left for the seller, once, with the reason; the seller's Confirm payment then accepts it at the buyer's price", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 1 }])
    // The buyer quoted 10 sats for a 500,000-sat listing and paid 10.
    await offer(names[0]!, 5, undefined, {
      price: ["price", "500000", "SATS"],
      createdAt: 1_700_000_050,
    })
    payNow(orderId, 10)

    const result = await autoCheck(conversationsOf(orderId))
    expect(result).toMatchObject({ checked: 1, verified: 0, publishErrors: [] })
    expect(result.refused.map((refusal) => refusal.reason)).toEqual([
      "Order line quotes less than the signed product price.",
    ])
    expect(describeMerchantPaymentRefusals(result.refused)).toBe(
      "A settled payment was left for you to confirm in Orders: Order line quotes less than the signed product price."
    )
    expect(paidMessages()).toHaveLength(0)
    expect(await acceptedRow(orderId)).toBeUndefined()
    expect(await inventoryStock(names[0]!)).toBeUndefined()
    expect(world.revisions).toHaveLength(0)

    // The next pass does not look it up or try it again, and still says why.
    const again = await autoCheck(conversationsOf(orderId))
    expect(again).toMatchObject({ checked: 0, verified: 0 })
    expect(again.refused).toHaveLength(1)
    expect(lookups).toEqual([orderId])

    const { view } = await render(orderId)
    expect(view.merchantPaid).toBe(false)
    expect(actionsOf(view)).toEqual(["cancel", "confirm_payment"])
    const { scope, input } = await confirmInput(orderId)
    expect(await failureOf(confirmMerchantOrderPayment(scope, input))).toBe(
      "Order line quotes less than the signed product price."
    )
    await confirmMerchantOrderPayment(scope, input, {
      buyerQuoteAccepted: true,
    })
    expect(await inventoryStock(names[0]!)).toBe(4)
    expect(paidMessages().map((message) => message.payload)).toEqual([
      { status: "paid", evidence: "merchant_confirmation" },
    ])
    // Paid now: no longer a candidate, and not confirmed twice.
    expect(await autoCheck(conversationsOf(orderId))).toMatchObject({
      checked: 0,
      verified: 0,
      refused: [],
    })
    expect(paidMessages()).toHaveLength(1)
  })

  it("an order already accepted is confirmed paid alone: no second debit and no listing publish, on the replay path too", async () => {
    const accepted = await placeOrder([{ quantity: 2 }])
    await accept(accepted.orderId)
    payNow(accepted.orderId, 20)
    // Accepted on this device, but telling the buyer failed: the replay path.
    const replayed = await placeOrder([{ quantity: 2 }])
    world.publishFails = true
    await accept(replayed.orderId)
    world.publishFails = false
    payNow(replayed.orderId, 20)
    const acceptedAt = (await acceptedRow(replayed.orderId))!.acceptedAt
    world.events = []

    const result = await autoCheck(
      conversationsOf(accepted.orderId, replayed.orderId)
    )
    expect(result).toMatchObject({ checked: 2, verified: 2, refused: [] })
    expect(await inventoryStock(accepted.names[0]!)).toBe(3)
    expect(await inventoryStock(replayed.names[0]!)).toBe(3)
    expect((await acceptedRow(replayed.orderId))!.acceptedAt).toBe(acceptedAt)
    expect(world.events).toEqual([
      "message:status_update:paid",
      "message:status_update:paid",
    ])
    expect(world.revisions).toHaveLength(2)
  })

  it("insufficient stock: no acceptance and no paid message; the order is left for the seller", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2, stock: 1 }])
    payNow(orderId, 20)

    const result = await autoCheck(conversationsOf(orderId))
    expect(describeMerchantPaymentRefusals(result.refused)).toBe(
      "A settled payment was left for you to confirm in Orders: Insufficient ordinary stock."
    )
    expect(paidMessages()).toHaveLength(0)
    expect(await acceptedRow(orderId)).toBeUndefined()
    // Money-path 36: the refused acceptance keeps no first-use row (was: kept, undebited).
    expect(await inventoryStock(names[0]!)).toBeUndefined()
    expect(world.revisions).toHaveLength(0)
    expect(actionsOf((await render(orderId)).view)).toEqual([
      "cancel",
      "confirm_payment",
    ])
  })

  it("money path (issue: shipping is the buyer's figure): a pay-now order with a physical line, no shipping quote and shipping 0 is left for the seller with the reason (was: accepted and paid); Accept order by hand says it too", async () => {
    const { orderId, names } = await placeOrder(
      [{ quantity: 1, physical: true }],
      { shippingCostSats: 0, shippingCostStatus: "included" }
    )
    payNow(orderId, 10)

    const result = await autoCheck(conversationsOf(orderId))
    expect(result).toMatchObject({ checked: 1, verified: 0, publishErrors: [] })
    expect(result.refused.map((refusal) => refusal.reason)).toEqual([
      SHIPPING_NOT_POLICY_PRICED,
    ])
    expect(describeMerchantPaymentRefusals(result.refused)).toBe(
      "A settled payment was left for you to confirm in Orders: Shipping isn't priced by your shipping policy: confirm it yourself."
    )
    expect(paidMessages()).toHaveLength(0)
    expect(await acceptedRow(orderId)).toBeUndefined()
    expect(await inventoryStock(names[0]!)).toBeUndefined()
    expect(world.revisions).toHaveLength(0)

    // The seller's own Accept order is not refused, and says why shipping is theirs.
    await accept(orderId)
    expect(await acceptedRow(orderId)).toBeDefined()
    expect(world.notices.at(-1)).toBe(
      `Accepted and inventory saved on this device. Signing and delivery may still be pending. ${SHIPPING_NOT_POLICY_PRICED}`
    )
  })

  it("money path: a pay-now order whose shipped lines carry the seller's signed policy quote is still accepted and paid; a digital-only order is unchanged", async () => {
    const suffix = crypto.randomUUID()
    const kettle = await policyListing({
      dTag: `kettle-${suffix}`,
      price: 100,
      format: "physical",
      weightGrams: 300,
      stock: 5,
      key: merchantKey,
    })
    const ebook = await policyListing({
      dTag: `ebook-${suffix}`,
      price: 10,
      format: "digital",
      stock: 5,
      key: merchantKey,
    })
    for (const listing of [kettle, ebook])
      world.listings.set(listing.id, {
        product: listing,
        eventId: listing.signedProductEvent!.id,
        addressId: listing.id,
        dTag: listing.id.split(":")[2]!,
        eventCreatedAt: listing.signedProductEvent!.created_at,
      })
    // As place-order.ts and pay-now.ts write it: the checkout price, the
    // signed quote on the shipped line.
    const items = await preparedPolicyCart(
      [
        { listing: kettle, quantity: 2 },
        { listing: ebook, quantity: 1 },
      ],
      US,
      merchantKey
    )
    const pricing = buildCheckoutPricingIntent(items, null)
    if (pricing.status !== "ok") throw new Error(pricing.reason)
    const orderId = `order-${suffix}`
    const placed = orderSchema.parse({
      id: orderId,
      merchantPubkey: merchant,
      buyerPubkey: buyer,
      buyerIdentityKind: "signed_in",
      items: pricing.items,
      subtotal: pricing.totalSats,
      currency: "SATS",
      shippingCostSats: pricing.shippingCost.totalSats,
      shippingCostStatus: pricing.shippingCost.status,
      shippingAddress: {
        name: "Ada",
        street: "1 Main St",
        city: "New York",
        postalCode: "10001",
        country: "US",
      },
      createdAt: 1_700_000_100,
    })
    expect(getOrderPolicyShipping(placed)).toEqual({
      status: "policy",
      sats: 50,
    })
    expect(placed.subtotal).toBe(260)
    fromBuyer(orderId, "order", serializeOrderRumorContent(placed))
    payNow(orderId, 260)
    // Digital only: no shipping to price, accepted and paid as before.
    const digital = await placeOrder([{ quantity: 1 }])
    payNow(digital.orderId, 10)

    const result = await autoCheck(conversationsOf(orderId, digital.orderId))
    expect(result).toMatchObject({ checked: 2, verified: 2, refused: [] })
    expect(await acceptedRow(orderId)).toBeDefined()
    expect(await acceptedRow(digital.orderId)).toBeDefined()
    expect(
      paidMessages()
        .map((message) => message.orderId)
        .sort()
    ).toEqual([orderId, digital.orderId].sort())
  })

  it("a fiat line waits for the seller's rate: refused without it, not tried again until the rate changes, then accepted and paid", async () => {
    const orderId = `order-${crypto.randomUUID()}`
    const name = `camera-${orderId}`
    await offer(name, 5, undefined, { price: ["price", "100", "USD"] })
    const placed = order(orderId, [{ name, quantity: 1 }])
    // At 100,000 USD/BTC the listing is 100,000 sats.
    placed.items[0] = {
      ...placed.items[0]!,
      priceAtPurchase: 100_000,
      sourcePrice: { amount: 100, currency: "USD", normalizedCurrency: "USD" },
    }
    placed.subtotal = 100_000
    fromBuyer(orderId, "order", JSON.stringify(placed))
    payNow(orderId, 100_000)

    const first = await autoCheck(conversationsOf(orderId))
    expect(first.refused.map((refusal) => refusal.reason)).toEqual([
      "Refresh exchange rates before accepting this fiat-priced order.",
    ])
    await autoCheck(conversationsOf(orderId))
    expect(lookups).toEqual([orderId])

    const rated = await autoCheck(conversationsOf(orderId), {
      pricingRate: 100_000,
    })
    expect(rated).toMatchObject({ checked: 1, verified: 1, refused: [] })
    expect(await inventoryStock(name)).toBe(4)
    expect(paidMessages().map((input) => input.payload)).toEqual([
      { status: "paid", evidence: "merchant_wallet" },
    ])
  })

  it("a session change during acceptance is not a refusal: nothing is accepted or published, and the next pass tries again", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    payNow(orderId, 20)
    world.fence.action = false
    const result = await autoCheck(conversationsOf(orderId))
    expect(result).toMatchObject({ verified: 0, refused: [] })
    expect(result.publishErrors).toHaveLength(1)
    expect(await acceptedRow(orderId)).toBeUndefined()
    expect(paidMessages()).toHaveLength(0)

    world.fence.action = true
    expect(await autoCheck(conversationsOf(orderId))).toMatchObject({
      verified: 1,
    })
    expect(await inventoryStock(names[0]!)).toBe(3)
  })

  it("RACE: the seller's Confirm payment or Accept while the check accepts the same order is refused; one acceptance, one debit, one listing publish, one paid", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    payNow(orderId, 20)
    const { scope, input } = await confirmInput(orderId)
    const hold = holdListingPublish()
    const pass = autoCheck(conversationsOf(orderId))
    await hold.reached

    const busy =
      "The automatic payment check is confirming this order. Try again in a moment."
    expect(await failureOf(confirmMerchantOrderPayment(scope, input))).toBe(
      busy
    )
    expect(
      await failureOf(
        advanceMerchantOrderStatus(scope, { nextStatus: "accepted" })
      )
    ).toBe(busy)
    hold.release()
    expect(await pass).toMatchObject({ verified: 1 })

    // The screen has not caught up yet: confirming again is refused too.
    expect(await failureOf(confirmMerchantOrderPayment(scope, input))).toBe(
      "This order's payment is already confirmed."
    )
    expect(await inventoryStock(names[0]!)).toBe(3)
    expect(world.revisions).toHaveLength(1)
    expect(paidMessages().map((message) => message.payload)).toEqual([
      { status: "paid", evidence: "merchant_wallet" },
    ])
  })

  it("RACE: the check leaves an order alone while the seller confirms it, and after, from a list read before", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    payNow(orderId, 20)
    const stale = conversationsOf(orderId)
    const readAt = Date.now() - 1
    const { scope, input } = await confirmInput(orderId)
    const hold = holdListingPublish()
    const confirmation = confirmMerchantOrderPayment(scope, input)
    await hold.reached

    expect(await autoCheck(stale)).toMatchObject({ verified: 0, refused: [] })
    hold.release()
    await confirmation
    expect(await autoCheck(stale, { readAt })).toMatchObject({ verified: 0 })
    expect(await autoCheck(stale)).toMatchObject({ verified: 0 })

    expect(await inventoryStock(names[0]!)).toBe(3)
    expect(world.revisions).toHaveLength(1)
    expect(paidMessages().map((message) => message.payload)).toEqual([
      { status: "paid", evidence: "merchant_confirmation" },
    ])
  })

  it("RACE: an order the seller cancelled after the check read it is not accepted from that read", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    payNow(orderId, 20)
    const stale = conversationsOf(orderId)
    const readAt = Date.now() - 1
    await advanceMerchantOrderStatus((await render(orderId)).scope, {
      nextStatus: "cancelled",
    })

    expect(await autoCheck(stale, { readAt })).toMatchObject({ verified: 0 })
    expect(await autoCheck(conversationsOf(orderId))).toMatchObject({
      checked: 0,
    })
    expect(await acceptedRow(orderId)).toBeUndefined()
    expect(await inventoryStock(names[0]!)).toBeUndefined()
    expect(paidMessages()).toHaveLength(0)
  })
})

// --- T6 ---------------------------------------------------------------------

describe("T6 shipping and delivery", () => {
  const draft = {
    trackingNumber: "  1Z999  ",
    carrier: " UPS ",
    trackingUrl: "https://track.example/1Z999",
    shippingNote: " Left at the door ",
  }

  it("an unpaid order cannot be shipped or completed, and nothing is sent", async () => {
    const { orderId } = await placeOrder([{ quantity: 1, physical: true }])
    await merchantStatus(orderId, "accepted")
    const sent = world.published.length
    const { scope } = await render(orderId)
    const refusal =
      "Confirm payment before sending shipping updates or fulfilling a nonzero order."
    await expect(sendMerchantShippingUpdate(scope, draft)).rejects.toThrow(
      refusal
    )
    await expect(
      advanceMerchantOrderStatus(scope, { nextStatus: "complete" })
    ).rejects.toThrow(refusal)
    expect(world.published).toHaveLength(sent)
  })

  it("a paid order sends the trimmed tracking, then offers Mark delivered, which completes it", async () => {
    const { orderId } = await placeOrder([{ quantity: 1, physical: true }])
    await merchantStatus(orderId, "accepted")
    await merchantStatus(orderId, "paid", { evidence: "merchant_confirmation" })
    const { view, scope } = await render(orderId)
    expect(view.canRecordShipping).toBe(true)

    const result = await sendMerchantShippingUpdate(scope, draft)
    const [shipping] = world.published.filter(
      (input) => input.type === "shipping_update"
    )
    expect(shipping!.tags).toEqual([
      ["tracking", "1Z999"],
      ["carrier", "UPS"],
    ])
    expect(shipping!.payload).toEqual({
      carrier: "UPS",
      trackingNumber: "1Z999",
      trackingUrl: "https://track.example/1Z999",
      note: "Left at the door",
    })
    expect(result.draft).toEqual(draft)
    expect(result.buyerInboxKnown).toBe(true)

    const shipped = await render(orderId)
    expect(shipped.view.canRecordShipping).toBe(false)
    expect(shipped.view.actionView.primaryButtonActions[0]!.label).toBe(
      "Mark delivered"
    )
    await advanceMerchantOrderStatus(shipped.scope, { nextStatus: "complete" })
    expect(statusMessages().at(-1)!.payload).toEqual({ status: "complete" })
    expect((await render(orderId)).view.orderActions).toEqual([])
  })

  it("a message needs a reply inbox and text, then goes to the buyer", async () => {
    const { orderId } = await placeOrder([{ quantity: 1 }])
    const { scope } = await render(orderId)
    await expect(sendMerchantOrderNote(scope, "   ")).rejects.toThrow(
      "Message is required"
    )
    const result = await sendMerchantOrderNote(scope, "  On its way  ")
    expect(result.content).toBe("  On its way  ")
    expect(world.published.at(-1)!.payload).toEqual({ note: "On its way" })

    const guest = await placeOrder([{ quantity: 1 }], {
      buyerIdentityKind: "guest_ephemeral",
      guestContact: { email: "buyer@example.com" },
    })
    await expect(
      sendMerchantOrderNote((await render(guest.orderId)).scope, "Hello")
    ).rejects.toThrow("This order has no confirmed Nostr reply inbox.")
  })
})

// --- T6b --------------------------------------------------------------------

describe("T6b shipped by another client without paid (triage 7)", () => {
  const refusal =
    "Confirm payment before sending shipping updates or fulfilling a nonzero order."
  /** A shipping update published outside the engine (another client). */
  const foreignShipping = (orderId: string) =>
    world.deps.publishMerchantOrderMessage!({
      merchantPubkey: merchant,
      buyerPubkey: buyer,
      orderId,
      type: "shipping_update",
      tags: [["carrier", "UPS"]],
      payload: { carrier: "UPS" },
      delivery: "buyer_and_self",
      signerInteraction: "external",
      authenticatedPubkey: merchant,
    } as PublishMerchantOrderMessageInput)

  it("a 'shipped' status with no paid status is not paid: only payment confirmation is offered and completing is refused", async () => {
    const { orderId } = await placeOrder([{ quantity: 1, physical: true }])
    await accept(orderId)
    await merchantStatus(orderId, "shipped")
    const sent = world.published.length
    const { view, scope } = await render(orderId)
    expect(view.merchantPaid).toBe(false)
    expect(actionsOf(view)).toEqual(["confirm_payment"])
    await expect(
      advanceMerchantOrderStatus(scope, { nextStatus: "complete" })
    ).rejects.toThrow(refusal)
    expect(world.published).toHaveLength(sent)
  })

  it("confirming payment on an order shipped without paid makes it paid and offers the shipping step again, without reserving stock again", async () => {
    const { orderId, names } = await placeOrder([
      { quantity: 1, physical: true },
    ])
    await accept(orderId)
    const stockAfterAccept = await inventoryStock(names[0]!)
    await merchantStatus(orderId, "shipped")
    const { view, selected, selectedOrder, scope } = await render(orderId)
    await confirmMerchantOrderPayment(scope, {
      merchantPubkey: merchant,
      buyerPubkey: selected!.buyerPubkey,
      orderId,
      delivery: view.operationalDelivery,
      order: selectedOrder,
    })
    expect(paidMessages().map((input) => input.payload)).toEqual([
      { status: "paid", evidence: "merchant_confirmation" },
    ])
    expect(await inventoryStock(names[0]!)).toBe(stockAfterAccept)
    const after = await render(orderId)
    expect(after.view.merchantPaid).toBe(true)
    // "paid" is now the latest status, so the merchant records the shipment
    // (or cancels) before marking it delivered.
    expect(actionsOf(after.view)).toEqual(["cancel", "record_shipment"])
  })

  it("a shipping update with no paid status is not paid: no shipping form, and completing is refused", async () => {
    const { orderId } = await placeOrder([{ quantity: 1, physical: true }])
    await accept(orderId)
    await foreignShipping(orderId)
    const sent = world.published.length
    const { view, scope } = await render(orderId)
    expect(view.merchantPaid).toBe(false)
    expect(view.canRecordShipping).toBe(false)
    await expect(
      advanceMerchantOrderStatus(scope, { nextStatus: "complete" })
    ).rejects.toThrow(refusal)
    expect(world.published).toHaveLength(sent)
  })

  it("paid, then shipped from another client, stays paid and completes", async () => {
    const { orderId } = await placeOrder([{ quantity: 1, physical: true }])
    await accept(orderId)
    await merchantStatus(orderId, "paid", { evidence: "merchant_confirmation" })
    await merchantStatus(orderId, "shipped")
    const { view, scope } = await render(orderId)
    expect(view.merchantPaid).toBe(true)
    expect(actionsOf(view)).toEqual(["complete"])
    await advanceMerchantOrderStatus(scope, { nextStatus: "complete" })
    expect(statusMessages().at(-1)!.payload).toEqual({ status: "complete" })
  })
})

// --- T7 ---------------------------------------------------------------------

describe("T7 retrying the acceptance publication", () => {
  // Was PINNED as "swallowed; the notice still says saved" (known issues
  // batch 2): core keeps a refused listing publish for retry without
  // throwing, so the notice never asked for the retry.
  it("a listing publish that fails during acceptance or a cancel says it needs retry", async () => {
    const { orderId } = await placeOrder([{ quantity: 2 }])
    world.publishProductResult = false
    await accept(orderId)
    expect(world.revisions).toHaveLength(1)
    expect(world.notices).toEqual([
      "Accepted and inventory saved on this device. Signing and delivery may still be pending.",
      "Accepted locally. Inventory publication needs retry.",
    ])

    await advanceMerchantOrderStatus((await render(orderId)).scope, {
      nextStatus: "cancelled",
    })
    expect(world.notices.slice(-2)).toEqual([
      "Reserved stock released on this device. Signing and delivery may still be pending.",
      "Reserved stock released locally. Inventory publication needs retry.",
    ])
  })

  it("money-path 36: a listing publish that throws says why, at acceptance and at the retry (was: the error was dropped)", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    const resume = world.deps.resumeAcceptedOrderPublication!
    world.deps.resumeAcceptedOrderPublication = (input) =>
      resumeMerchantOrderAcceptancePublication({
        ...input,
        publishProduct: async () => {
          throw new Error("relay down")
        },
      })
    await accept(orderId)
    expect(await inventoryStock(names[0]!)).toBe(3)
    expect(world.notices).toEqual([
      "Accepted and inventory saved on this device. Signing and delivery may still be pending.",
      "Accepted locally. Inventory publication needs retry. Publishing the listing update failed: relay down.",
    ])

    await retryMerchantAcceptancePublication((await render(orderId)).scope)
    expect(world.notices.at(-1)).toBe(
      "Accepted. Some inventory publication is still pending. Publishing the listing update failed: relay down."
    )

    world.deps.resumeAcceptedOrderPublication = resume
    await retryMerchantAcceptancePublication((await render(orderId)).scope)
    expect(world.revisions.map(stockOf)).toEqual(["3"])
    expect(world.notices.at(-1)).toBe("Accepted inventory updates published.")
  })

  it("a listing publish that succeeds adds no retry notice", async () => {
    const { orderId } = await placeOrder([{ quantity: 2 }])
    await accept(orderId)
    expect(world.notices).toEqual([
      "Accepted and inventory saved on this device. Signing and delivery may still be pending.",
    ])
  })

  it("takes the order action lock: refused while another action runs, and blocks one while it runs", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    world.publishProductResult = false
    await accept(orderId)
    world.publishProductResult = true

    const busy = "Another order action is already in progress."
    let [first, second] = [await render(orderId), await render(orderId)]
    const cancelling = advanceMerchantOrderStatus(first.scope, {
      nextStatus: "cancelled",
    })
    expect(
      await failureOf(retryMerchantAcceptancePublication(second.scope))
    ).toBe(busy)
    await cancelling

    ;[first, second] = [await render(orderId), await render(orderId)]
    const retrying = retryMerchantAcceptancePublication(first.scope)
    expect(
      await failureOf(
        advanceMerchantOrderStatus(second.scope, { nextStatus: "cancelled" })
      )
    ).toBe(busy)
    await retrying
    expect(world.lock.current).toBe(false)
    expect(await inventoryStock(names[0]!)).toBe(5)
  })

  it("republishes the same signed revision, debits nothing, and sends the same acceptance again", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])
    world.publishProductResult = false
    await accept(orderId)
    const firstRevision = world.revisions[0]!
    const firstAcceptance = history(orderId).at(-1)!
    world.publishProductResult = true

    await retryMerchantAcceptancePublication((await render(orderId)).scope)

    expect(world.revisions).toHaveLength(2)
    expect(world.revisions[1]!.id).toBe(firstRevision.id)
    expect(await inventoryStock(names[0]!)).toBe(3)
    const [first, again] = statusMessages()
    expect(again!.inventoryAcceptanceAt).toBe(first!.inventoryAcceptanceAt)
    expect(history(orderId).at(-1)!.id).toBe(firstAcceptance.id)
    expect(world.notices.at(-1)).toBe("Accepted inventory updates published.")
    expect(world.lock.current).toBe(false)
  })

  it("does not tell the buyer again once the order is paid", async () => {
    const { orderId } = await placeOrder([{ quantity: 2 }])
    await accept(orderId)
    await merchantStatus(orderId, "paid", { evidence: "merchant_confirmation" })
    const sent = world.published.length
    await retryMerchantAcceptancePublication((await render(orderId)).scope)
    expect(world.published).toHaveLength(sent)
  })

  it("refuses without a saved acceptance", async () => {
    const { orderId } = await placeOrder([{ quantity: 2 }])
    await expect(
      retryMerchantAcceptancePublication((await render(orderId)).scope)
    ).rejects.toThrow("The saved acceptance is unavailable.")
  })
})

describe("T7b when the screen offers the acceptance retry (2026-11-25 paid-run finding)", () => {
  const retryOffered = async (orderId: string) =>
    (await render(orderId)).view.acceptanceRetryNeeded

  it("is not offered before acceptance, nor once the listing and the acceptance are both published", async () => {
    const { orderId } = await placeOrder([{ quantity: 2 }])
    expect(await retryOffered(orderId)).toBe(false)
    await accept(orderId)
    expect((await render(orderId)).acceptedInventory).toBeDefined()
    expect(await retryOffered(orderId)).toBe(false)
  })

  it("is offered when telling the buyer failed, and no longer once the retry told the buyer", async () => {
    const { orderId } = await placeOrder([{ quantity: 2 }])
    world.publishFails = true
    await accept(orderId)
    expect(await retryOffered(orderId)).toBe(true)

    world.publishFails = false
    await retryMerchantAcceptancePublication((await render(orderId)).scope)
    expect(await retryOffered(orderId)).toBe(false)
  })

  it("is offered while the listing revision is undelivered, and no longer once the retry delivered it", async () => {
    const { orderId } = await placeOrder([{ quantity: 2 }])
    world.publishProductResult = false
    await accept(orderId)
    expect(statusMessages()).toHaveLength(1)
    expect(await retryOffered(orderId)).toBe(true)

    world.publishProductResult = true
    await retryMerchantAcceptancePublication((await render(orderId)).scope)
    expect(await retryOffered(orderId)).toBe(false)
  })

  it("is not offered for an acceptance made by confirming payment: paid tells the buyer, and no accepted is ever sent", async () => {
    const { orderId } = await placeOrder([{ quantity: 2 }])
    const { view, selected, selectedOrder, scope } = await render(orderId)
    await confirmMerchantOrderPayment(scope, {
      merchantPubkey: merchant,
      buyerPubkey: selected!.buyerPubkey,
      orderId,
      delivery: view.operationalDelivery,
      order: selectedOrder,
    })
    expect(statusMessages().map((input) => input.payload)).toEqual([
      { status: "paid", evidence: "merchant_confirmation" },
    ])
    expect(await retryOffered(orderId)).toBe(false)
  })
})

describe("T7c the inventory notice belongs to its order (known issues batch 2)", () => {
  it("an accept's notice shows on that order only, not on the next one selected", async () => {
    const first = await placeOrder([{ quantity: 1 }])
    const second = await placeOrder([{ quantity: 1 }])
    // The screen keys a notice by the order its action ran on.
    const keyOf = async (orderId: string) =>
      `${merchant}:${(await render(orderId)).selected!.id}`
    await accept(first.orderId)
    const notice = {
      orderKey: await keyOf(first.orderId),
      message: world.notices.at(-1)!,
    }

    expect(getSelectedOrderNotice(notice, await keyOf(first.orderId))).toBe(
      notice.message
    )
    expect(getSelectedOrderNotice(notice, await keyOf(second.orderId))).toBe("")
    expect(getSelectedOrderNotice(notice, null)).toBe("")
  })
})

describe("order refreshes (known issues batch 2)", () => {
  // The Orders screen reads orders from the commerce inbox, which each
  // publish writes to. The `merchant-order-messages(-live)` queries it used
  // to refresh after every action had no reader, so the refreshes did nothing.
  it("no shipping source refreshes the order message queries nothing reads", async () => {
    const root = new URL("../", import.meta.url).pathname
    const found: string[] = []
    for (const pattern of [
      "packages/*/src/**/*.{ts,tsx}",
      "templates/*/src/**/*.{ts,tsx}",
      "conduit/*/src/**/*.{ts,tsx}",
    ]) {
      for await (const path of new Bun.Glob(pattern).scan({ cwd: root })) {
        if (
          (await Bun.file(root + path).text()).includes(
            "merchant-order-messages"
          )
        )
          found.push(path)
      }
    }
    expect(found).toEqual([])
  })
})

// --- T8 ---------------------------------------------------------------------

describe("T8 recovery after a reload", () => {
  it("an accepted inventory row without an accepted message makes the order accepted and hides stock adjustments", async () => {
    const { orderId, placed, offers } = await placeOrder([{ quantity: 2 }])
    await commitMerchantOrderInventory((await render(orderId)).scope, placed)
    expect(history(orderId).filter((m) => m.type !== "order")).toEqual([])

    const { selected, orderSummary, acceptedInventory, view } =
      await render(orderId)
    expect(acceptedInventory).toBeDefined()
    expect(view.merchantOrderState.accepted).toBe(true)
    expect(view.canSendInvoice).toBe(true)
    const stock = deriveMerchantOrderStockView({
      merchantPubkey: merchant,
      selected,
      orderSummary,
      acceptedInventory,
      inventoryAcceptanceReady: true,
      stockDecisionHydratedSelectionId: "same",
      selectedStockDecisionId: "same",
      localStockJournalLoaded: true,
      localStockJournal: [],
      orderProducts: offers.map((offered) => offered.record),
      stockDelivery: null,
      sessionStockDecisionKeys: new Set(),
      merchantOrderState: view.merchantOrderState,
      stockDecisionStore: world.stores.decisions,
    })
    expect(stock.stockAdjustments).toEqual([])

    // A manual stock update on it is refused.
    const [adjustment] = buildOrderStockAdjustments({
      orderId,
      merchantPubkey: merchant,
      items: orderSummary!.items,
      productRecords: offers.map((offered) => offered.record),
    })
    await expect(
      runMerchantOrderStockUpdate((await render(orderId)).scope, {
        action: "update",
        orderId,
        adjustment: adjustment!,
        orderItems: orderSummary!.items,
      })
    ).rejects.toThrow("This order already consumed inventory at acceptance.")
  })

  /** An order accepted by message only, with a signed stock update saved for each line. */
  async function legacyStockUpdates() {
    const { orderId, names, offers } = await placeOrder([
      { quantity: 2 },
      { quantity: 1 },
    ])
    await merchantStatus(orderId, "accepted")
    const rendered = await render(orderId)
    const adjustments = buildOrderStockAdjustments({
      orderId,
      merchantPubkey: merchant,
      items: rendered.orderSummary!.items,
      productRecords: offers.map((offered) => offered.record),
    })
    const byName = (name: string) =>
      adjustments.find(
        (adjustment) => adjustment.addressId === coordinate(name)
      )!
    const signed = (adjustment: OrderStockAdjustment, name: string) =>
      listing(name, { stock: adjustment.nextStock, createdAt: 1_700_000_500 })
    const pending = names.map((name) => {
      const adjustment = byName(name)
      const signedEvent = signed(adjustment, name)
      expect(
        world.stores.pending.set(merchant, { orderId, adjustment, signedEvent })
      ).toBe(true)
      return { adjustment, signedEvent }
    })
    return { orderId, names, offers, pending }
  }

  it("restores the unsettled pending update as the retry and shows its line locked, drops the settled one, and offers neither line for another update", async () => {
    const { orderId, offers, pending } = await legacyStockUpdates()
    const [open, settled] = pending
    world.stores.decisions.set(
      merchant,
      orderId,
      settled!.adjustment.addressId,
      "applied",
      settled!.adjustment
    )

    const unsettled = getUnsettledStockDeliveries(
      world.stores,
      merchant,
      orderId
    )
    expect(unsettled.map((delivery) => delivery.adjustment.key)).toEqual([
      open!.adjustment.key,
    ])

    // As the per-order reset after a reload restores it.
    const stockDelivery: StockDeliveryState = {
      orderId,
      adjustment: unsettled[0]!.adjustment,
      notice: buildLocalProductRetryNotice("publish"),
      signedEvent: unsettled[0]!.signedEvent,
    }
    const { selected, orderSummary, acceptedInventory, view } =
      await render(orderId)
    const stockView = (
      delivery: StockDeliveryState | null,
      sessionKeys: ReadonlySet<string>
    ) =>
      deriveMerchantOrderStockView({
        merchantPubkey: merchant,
        selected,
        orderSummary,
        acceptedInventory,
        inventoryAcceptanceReady: true,
        stockDecisionHydratedSelectionId: "same",
        selectedStockDecisionId: "same",
        localStockJournalLoaded: true,
        localStockJournal: [],
        orderProducts: offers.map((offered) => offered.record),
        stockDelivery: delivery,
        sessionStockDecisionKeys: sessionKeys,
        merchantOrderState: view.merchantOrderState,
        stockDecisionStore: world.stores.decisions,
      })
    expect(
      await getLocalProductStockRecoveryForOrder(merchant, orderId)
    ).toEqual([])
    // Without the restored retry, the open line is offered and the settled
    // one is not.
    expect(
      stockView(null, new Set()).stockAdjustments.map(
        (adjustment) => adjustment.key
      )
    ).toEqual([open!.adjustment.key])

    // Known issues 29: the restored retry's line is shown as signed and
    // locked, by its awaiting delivery alone (was: hidden, by the delivery
    // and by the session key both).
    const sessionKey = `${merchant}:${open!.adjustment.key}`
    for (const sessionKeys of [new Set([sessionKey]), new Set<string>()]) {
      const stock = stockView(stockDelivery, sessionKeys)
      expect(stock.stockAdjustments).toEqual([stockDelivery.adjustment])
      expect([...stock.pendingStockKeys]).toEqual([open!.adjustment.key])
      expect([...stock.stockMutationDisabledKeys]).toEqual([
        open!.adjustment.key,
      ])
      expect(stock.unpublishedStockKeys.size).toBe(0)
      expect(stock.selectedStockDelivery).toBe(stockDelivery)
      expect(stock.stockDeliveryCanRetry).toBe(true)
    }
    // With no delivery shown (hidden for now), the session key still hides it.
    expect(stockView(null, new Set([sessionKey])).stockAdjustments).toEqual([])
    // A delivered update no longer awaits: the line follows its saved decision.
    const delivered = stockView(
      {
        ...stockDelivery,
        notice: { ...stockDelivery.notice, state: "delivered" },
      },
      new Set()
    )
    expect(delivered.pendingStockKeys.size).toBe(0)
  })

  it("a retry every relay acknowledges saves the decision, retires the pending update and drops the session key", async () => {
    const { orderId, pending } = await legacyStockUpdates()
    const [first] = pending
    const key = `${merchant}:${first!.adjustment.key}`
    world.sessionKeys = new Set([key])
    world.listingDelivery = {
      attemptedRelayUrls: ["wss://one.example", "wss://two.example"],
      successfulRelayUrls: ["wss://one.example", "wss://two.example"],
      failedRelayUrls: [],
      rejectedRelayUrls: [],
    }
    const payload = {
      action: "retry" as const,
      orderId,
      adjustment: first!.adjustment,
      signedEvent: first!.signedEvent,
      previousNotice: buildLocalProductRetryNotice("publish"),
    }
    const { scope } = await render(orderId)
    const result = await runMerchantOrderStockUpdate(scope, payload)
    expect(result).toMatchObject({
      authority: null,
      retryOwner: merchant,
      journal: false,
      signedEvent: first!.signedEvent,
    })
    await settleMerchantOrderStockUpdate(scope, result, payload)

    expect(
      world.stores.decisions.get(merchant, orderId, first!.adjustment.addressId)
        ?.kind
    ).toBe("applied")
    expect(
      world.stores.pending
        .getForOrder(merchant, orderId)
        .map((delivery) => delivery.adjustment.key)
    ).not.toContain(first!.adjustment.key)
    expect(world.sessionKeys.has(key)).toBe(false)
    expect(world.flashes).toEqual([
      `Stock updated for ${first!.adjustment.title}`,
    ])
    // The other line's update is still pending, so it becomes the retry.
    const last = world.stockDeliveries.at(-1) as StockDeliveryState
    expect(last.adjustment.key).toBe(pending[1]!.adjustment.key)
    expect(last.notice.state).toBe("retry_needed")
    expect(world.refreshes).toEqual(["products", `stock-journal:${orderId}`])
  })

  it("a retry only some relays acknowledge keeps the pending update", async () => {
    const { orderId, pending } = await legacyStockUpdates()
    const [first] = pending
    world.listingDelivery = {
      attemptedRelayUrls: ["wss://one.example", "wss://two.example"],
      successfulRelayUrls: ["wss://one.example"],
      failedRelayUrls: ["wss://two.example"],
      rejectedRelayUrls: [],
    }
    const payload = {
      action: "retry" as const,
      orderId,
      adjustment: first!.adjustment,
      signedEvent: first!.signedEvent,
      previousNotice: buildLocalProductRetryNotice("publish"),
    }
    const { scope } = await render(orderId)
    const result = await runMerchantOrderStockUpdate(scope, payload)
    await settleMerchantOrderStockUpdate(scope, result, payload)

    expect(
      world.stores.decisions.get(merchant, orderId, first!.adjustment.addressId)
    ).toBeNull()
    expect(
      world.stores.pending
        .getForOrder(merchant, orderId)
        .map((delivery) => delivery.adjustment.key)
    ).toContain(first!.adjustment.key)
    expect(world.flashes).toEqual([
      `Stock update saved locally for ${first!.adjustment.title}; relay delivery still needs attention.`,
    ])
    expect(
      (world.stockDeliveries.at(-1) as StockDeliveryState).notice.state
    ).toBe("partial")
  })

  it("a retry that fails shows the saved update again for the next retry, for this account only", async () => {
    const { orderId, pending } = await legacyStockUpdates()
    const [first] = pending
    const payload = {
      action: "retry" as const,
      orderId,
      adjustment: first!.adjustment,
      signedEvent: first!.signedEvent,
      previousNotice: buildLocalProductRetryNotice("publish"),
    }
    world.deps.deliverQueuedProductListings = (async () => {
      throw new Error("Relay delivery failed")
    }) as never
    const { scope } = await render(orderId)
    const error = await runMerchantOrderStockUpdate(scope, payload).then(
      () => null,
      (failure: unknown) => failure
    )
    expect(error).toBeInstanceOf(Error)

    await recoverMerchantOrderStockUpdate(scope, error, payload)
    const update = world.stockDeliveries.at(-1) as (
      current: StockDeliveryState | null
    ) => StockDeliveryState | null
    expect(update(null)).toEqual({
      orderId,
      adjustment: first!.adjustment,
      signedEvent: first!.signedEvent,
      notice: buildLocalProductRetryNotice("publish"),
    })
    expect(world.refreshes).toEqual(["products"])

    world.fence.account = false
    await recoverMerchantOrderStockUpdate(scope, error, payload)
    expect(world.stockDeliveries).toHaveLength(1)
    expect(world.refreshes).toEqual(["products"])
  })
})

// --- Known issues 29 ---------------------------------------------------------

describe("known issues 29: messages and manual stock updates take the order action lock", () => {
  const busy = "Another order action is already in progress."

  /** Hold the next order message of `type` until released. */
  function holdOrderMessage(type: string) {
    const publish = world.deps.publishMerchantOrderMessage!
    let release!: () => void
    const released = new Promise<void>((resolve) => (release = resolve))
    let entered!: () => void
    const reached = new Promise<void>((resolve) => (entered = resolve))
    world.deps.publishMerchantOrderMessage = (async (input) => {
      if (input.type !== type) return publish(input)
      world.deps.publishMerchantOrderMessage = publish
      entered()
      await released
      return publish(input)
    }) as typeof publish
    return { reached, release }
  }

  /** Hold the next stock relay delivery until released. */
  function holdStockDelivery() {
    const deliver = world.deps.deliverQueuedProductListings!
    let release!: () => void
    const released = new Promise<void>((resolve) => (release = resolve))
    let entered!: () => void
    const reached = new Promise<void>((resolve) => (entered = resolve))
    world.deps.deliverQueuedProductListings = (async (
      ...args: Parameters<typeof deliver>
    ) => {
      world.deps.deliverQueuedProductListings = deliver
      entered()
      await released
      return deliver(...args)
    }) as typeof deliver
    return { reached, release }
  }

  /** A pending order with a signed stock update saved for its line, as a reload restores it. */
  async function orderWithStockRetry() {
    const { orderId, names, offers } = await placeOrder([{ quantity: 2 }])
    const { orderSummary } = await render(orderId)
    const [adjustment] = buildOrderStockAdjustments({
      orderId,
      merchantPubkey: merchant,
      items: orderSummary!.items,
      productRecords: offers.map((offered) => offered.record),
    })
    const signedEvent = listing(names[0]!, {
      stock: adjustment!.nextStock,
      createdAt: 1_700_000_500,
    })
    expect(
      world.stores.pending.set(merchant, {
        orderId,
        adjustment: adjustment!,
        signedEvent,
      })
    ).toBe(true)
    world.listingDelivery = {
      attemptedRelayUrls: ["wss://one.example", "wss://two.example"],
      successfulRelayUrls: ["wss://one.example", "wss://two.example"],
      failedRelayUrls: [],
      rejectedRelayUrls: [],
    }
    const payload = {
      action: "retry" as const,
      orderId,
      adjustment: adjustment!,
      signedEvent,
      previousNotice: buildLocalProductRetryNotice("publish"),
    }
    return { orderId, names, adjustment: adjustment!, payload }
  }

  it("a message: an accept of the order is refused while it sends, and it is refused while an accept runs (was: both ran)", async () => {
    const { orderId, names } = await placeOrder([{ quantity: 2 }])

    const message = holdOrderMessage("message")
    const sending = sendMerchantOrderNote(
      (await render(orderId)).scope,
      "On its way"
    )
    await message.reached
    expect(
      await failureOf(
        advanceMerchantOrderStatus((await render(orderId)).scope, {
          nextStatus: "accepted",
        })
      )
    ).toBe(busy)
    message.release()
    await sending
    expect(await acceptedRow(orderId)).toBeUndefined()
    expect(statusMessages()).toEqual([])

    const status = holdOrderMessage("status_update")
    const accepting = advanceMerchantOrderStatus(
      (await render(orderId)).scope,
      { nextStatus: "accepted" }
    )
    await status.reached
    expect(
      await failureOf(
        sendMerchantOrderNote((await render(orderId)).scope, "Hello")
      )
    ).toBe(busy)
    status.release()
    await accepting
    expect(await inventoryStock(names[0]!)).toBe(3)
    expect(
      world.published
        .filter((input) => input.type === "message")
        .map((input) => input.payload)
    ).toEqual([{ note: "On its way" }])
    expect(world.lock.current).toBe(false)
  })

  it("a manual stock update and its settlement hold the order: an accept or a message is refused while it runs, and it is refused while an accept runs (was: both ran)", async () => {
    const { orderId, adjustment, payload } = await orderWithStockRetry()

    const delivery = holdStockDelivery()
    const updateScope = (await render(orderId)).scope
    // The settlement's last steps see the lock still held.
    const heldWhileSettling: boolean[] = []
    updateScope.refreshStockJournal = async () => {
      heldWhileSettling.push(world.lock.current)
    }
    const updating = updateMerchantOrderStock(updateScope, payload)
    await delivery.reached
    const { scope } = await render(orderId)
    expect(
      await failureOf(
        advanceMerchantOrderStatus(scope, { nextStatus: "accepted" })
      )
    ).toBe(busy)
    expect(await failureOf(sendMerchantOrderNote(scope, "Hello"))).toBe(busy)
    delivery.release()
    await updating
    // Settled inside the same hold: the decision is saved and the merchant told.
    expect(
      world.stores.decisions.get(merchant, orderId, adjustment.addressId)?.kind
    ).toBe("applied")
    expect(world.flashes).toEqual([`Stock updated for ${adjustment.title}`])
    expect(heldWhileSettling).toEqual([true])
    expect(await acceptedRow(orderId)).toBeUndefined()
    expect(world.published).toEqual([])
    expect(world.lock.current).toBe(false)

    // The other way round, on a second order: a stock update is refused while
    // an accept of its order runs.
    const second = await orderWithStockRetry()
    const status = holdOrderMessage("status_update")
    const accepting = advanceMerchantOrderStatus(
      (await render(second.orderId)).scope,
      { nextStatus: "accepted" }
    )
    await status.reached
    const queued = world.events.filter((event) => event === "queue").length
    expect(
      await failureOf(
        updateMerchantOrderStock(
          (await render(second.orderId)).scope,
          second.payload
        )
      )
    ).toBe(busy)
    status.release()
    await accepting
    expect(world.events.filter((event) => event === "queue")).toHaveLength(
      queued
    )
    expect(world.lock.current).toBe(false)
  })
})
