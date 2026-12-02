/**
 * Scenario tests: the buyer checkout's send and pay workflow in
 * `packages/core/src/engine/shop/checkout-session`, copied from the checkout
 * screen (`templates/shop/src/routes/checkout.tsx`) ahead of the screen
 * switching to it.
 *
 * Each scenario renders the checkout the way the screen does (prepared
 * fulfillment, pricing, the saved wallet's state and the eligibility rules in
 * `protocol/checkout`), then runs the engine action the screen's button runs.
 * Listings and shipping options are signed and admitted offline
 * (`tests/support/signed-listing-fixture.ts`). The real lifecycle repository
 * and payment service run against in-memory IndexedDB and Web Storage; the
 * order publish is a fake that stages and accepts the order the way core's
 * publish does; the merchant profile read, the shipping read, the LNURL
 * provider, the wallet and the proof publish are fakes. WebSocket and fetch
 * throw, so nothing leaves the machine. Every case uses a fresh order id.
 * Tests whose name starts with "PINNED" record behaviour that looks
 * surprising or risky.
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
import {
  armHudZapIntent,
  buildCheckoutPricingIntent,
  type BtcUsdRateQuote,
  buildOrderViewModel,
  checkoutMessageText,
  consumeHudZapIntent,
  DEFAULT_CHECKOUT_SHIPPING,
  deriveBuyerOrderActions,
  deriveCheckoutAutoZapState,
  deriveCheckoutEligibility,
  deriveOrderLifecyclePhase,
  extractOrderSummary,
  findCheckoutOrderRecoveryForPurchase,
  getMerchantOrderSummary,
  getCartCommerceFingerprint,
  getCartFulfillmentLane,
  getCartProductAvailability,
  getCartPublicZapPolicy,
  getCartShippingOptionsAvailable,
  getCheckoutShippingCost,
  getCheckoutWalletState,
  getCheckoutZapVisibility,
  getHudZapAuthorizationRejection,
  getKnownWalletPaymentConstraint,
  getSessionGuestOrderSigningIdentity,
  GUEST_ORDER_LOCAL_RETENTION_MS,
  groupCartPurchases,
  hasPhysicalItemsMissingShippingZone,
  listCheckoutOrderAttemptIds,
  listSessionGuestOrderIds,
  parseOrderMessageRumorEvent,
  payCheckoutInvoice,
  payCheckoutNow,
  placeCheckoutOrder,
  prepareCartFulfillment,
  rememberCheckoutOrderAttempt,
  runOrderPayment,
  type BuyerOrderCart,
  type CartItem,
  type CartPurchaseBatches,
  type CheckoutAvailabilityRefresh,
  type CheckoutPaymentTarget,
  type CheckoutScope,
  type CheckoutSessionDependencies,
  type HudZapAuthorization,
  type MerchantConversationSummary,
  type OrderLifecycle,
  type OrderPaymentContext,
  type OrderPaymentDependencies,
  type ParsedShippingOption,
  type PrivateMessageEvent,
  type SelectedProfileContext,
  type ShippingFormState,
} from "../packages/core/src/internal"
import { db } from "../packages/core/src/platform-web/storage-dexie/database"
import { config } from "../packages/core/src/config"
import { finalizeEvent, generateSecretKey } from "nostr-tools/pure"
import {
  CHECKOUT_RELAY_TIMEOUT_MESSAGE,
  publishOrderWithinRelayTimeLimit,
} from "../packages/core/src/engine/shop/checkout-session/relay-time-limit"
import { assertStagedOrderLifecycleMatchesRumor } from "../packages/core/src/engine/shop/order-publish"
import { isCheckoutHandOffRunning } from "../packages/core/src/engine/shop/checkout-session/order-attempt"
import { stageOrderRelayDelivery } from "../packages/core/src/engine/runtime/order-relay-delivery"
import type { WalletDescriptor } from "../packages/core/src/engine/wallet/index"
import {
  BuyerOrderPublishError,
  prepareBuyerRumor,
  shouldPreserveCheckoutOrderAttempt,
} from "../packages/core/src/protocol/orders/order-publish-rules"
import type { NwcSessionSnapshot } from "../packages/core/src/wallets/nwc/buyer-nwc-session"
import {
  fixture,
  installOrderPaymentTestDb,
} from "./support/order-payment-fixture"
import {
  cartItem,
  merchant as MERCHANT,
  signedListing,
  usOnlyShippingOption,
  type SignedListing,
} from "./support/signed-listing-fixture"
import { stubFetch } from "./support/fetch-stub"
import { getCheckoutSendStatus } from "../templates/shop/src/lib/checkout-steps"

installOrderPaymentTestDb()

// --- Browser stand-ins and the network guard --------------------------------

/** Web Storage over a Map; `onRemove` sees every key removed. */
class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>()
  onRemove: ((key: string) => void) | null = null
  get length(): number {
    return this.values.size
  }
  clear(): void {
    this.values.clear()
  }
  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }
  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null
  }
  removeItem(key: string): void {
    this.onRemove?.(key)
    this.values.delete(key)
  }
  setItem(key: string, value: string): void {
    this.values.set(key, String(value))
  }
}

const localStore = new MemoryStorage()
const sessionStore = new MemoryStorage()
const SHIPPING_DRAFT_KEY = "conduit:checkout-shipping"

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window")
const originalSocket = globalThis.WebSocket
const originalFetch = globalThis.fetch
let unexpectedNetwork = 0
beforeAll(() => {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: {
      localStorage: localStore,
      sessionStorage: sessionStore,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    },
  })
  globalThis.WebSocket = class {
    constructor() {
      unexpectedNetwork++
      throw new Error("Real sockets are forbidden in checkout scenarios")
    }
  } as unknown as typeof WebSocket
  globalThis.fetch = stubFetch(async () => {
    unexpectedNetwork++
    throw new Error("Real fetch is forbidden in checkout scenarios")
  })
})
beforeEach(() => {
  localStore.clear()
  sessionStore.clear()
  sessionStore.onRemove = null
})
afterEach(() => {
  expect(unexpectedNetwork).toBe(0)
})
afterAll(() => {
  if (originalWindow)
    Object.defineProperty(globalThis, "window", originalWindow)
  else Reflect.deleteProperty(globalThis, "window")
  globalThis.WebSocket = originalSocket
  globalThis.fetch = originalFetch
})

// --- Listings ----------------------------------------------------------------

const BUYER = "c".repeat(64)
const OTHER_BUYER = "d".repeat(64)
/** The address the merchant's profile names when pay now re-reads it. */
const PROFILE_LUD16 = "merchant@wallet.example"
/** The address the screen rendered from its earlier profile read. */
const RENDERED_LUD16 = "rendered@wallet.example"
const WALLET: WalletDescriptor = {
  id: "wallet-1",
  kind: "nwc",
  providerId: "nwc",
  label: "Saved wallet",
  network: "mainnet",
  capabilities: ["pay_invoice"],
  status: "ready",
  defaultIntents: [],
  createdAt: 1,
  updatedAt: 1,
} as unknown as WalletDescriptor
const WALLET_TARGET: CheckoutPaymentTarget = {
  type: "wallet",
  walletId: "wallet-1",
  providerId: "nwc",
}
const MANUAL: CheckoutPaymentTarget = { type: "manual" }
const US_ADDRESS: Partial<ShippingFormState> = {
  firstName: "Ada",
  lastName: "Buyer",
  street: "1 Main St",
  city: "Springfield",
  state: "IL",
  postalCode: "62701",
  country: "US",
  phone: "+12175550100",
  email: "ada@example.com",
}
const DE_ADDRESS: Partial<ShippingFormState> = {
  ...US_ADDRESS,
  street: "Hauptstrasse 1",
  city: "Berlin",
  state: "",
  postalCode: "10115",
  country: "DE",
}

/** 100 sats, the amount the payment fixture's invoices carry. */
let ebook: SignedListing
let ebookSoldOut: SignedListing
let mug: SignedListing
let mugOption: ParsedShippingOption
let poster: SignedListing
let posterRepriced: SignedListing
let notebook: SignedListing
let journal: SignedListing
beforeAll(async () => {
  ebook = await signedListing({
    dTag: "ebook",
    title: "Ebook",
    price: 100,
    format: "digital",
    stock: 5,
  })
  ebookSoldOut = await signedListing({
    dTag: "ebook",
    title: "Ebook",
    price: 100,
    format: "digital",
    stock: 0,
    revision: 1,
  })
  mug = await signedListing({
    dTag: "mug",
    title: "Mug",
    price: 100,
    format: "physical",
    stock: 5,
  })
  mugOption = await usOnlyShippingOption("mug", 10)
  poster = await signedListing({
    dTag: "poster",
    title: "Poster",
    price: 10,
    format: "digital",
    stock: 5,
  })
  posterRepriced = await signedListing({
    dTag: "poster",
    title: "Poster",
    price: 12,
    format: "digital",
    stock: 5,
    revision: 1,
  })
  notebook = await signedListing({
    dTag: "notebook",
    title: "Notebook",
    price: 100,
    format: "digital",
    stock: 5,
  })
  journal = await signedListing({
    dTag: "journal",
    title: "Journal",
    price: 100,
    format: "digital",
    stock: 5,
  })
})

// --- Fakes ---------------------------------------------------------------------

/** Steps the scenario saw, in order, across fakes and screen updates. */
type Trace = string[]

/** A recording cart (`useCart()` as rendered). */
function recordingCart(items: CartItem[], trace: Trace) {
  const record = {
    captured: [] as Array<{ purchaseId: string; items: CartItem[] }>,
    consumed: [] as CartPurchaseBatches[],
  }
  const cart: BuyerOrderCart = {
    items,
    capturePurchase: async (purchaseId, purchaseItems) => {
      trace.push("capture")
      record.captured.push({ purchaseId, items: purchaseItems })
      // A purchase read from the stored cart.
      return {
        purchaseId,
        reviewFingerprint: "reviewed",
        cartMigratedAt: 1,
        allocations: [],
      }
    },
    consumePurchase: async (claim) => {
      trace.push("consume")
      record.consumed.push(claim)
    },
  }
  return { cart, record }
}

type Publish = NonNullable<
  CheckoutSessionDependencies["publishBuyerOrderMessage"]
>
type PublishCall = {
  rumor: PrivateMessageEvent
  merchantPubkey: string
  buyerPubkey: string
  options: NonNullable<Parameters<Publish>[3]>
}

/**
 * The order publish as core runs it, without relays: the rumor is prepared
 * and checked against the lifecycle snapshot, the attempt is remembered, the
 * row is staged, then a relay accepts it (`accept`). `not_staged` fails
 * before staging; `write_started` fails after staging, with nothing accepted;
 * `accepted_then_failed` fails after the relay's acceptance was saved.
 */
function orderPublisher(
  trace: Trace,
  mode:
    | "accept"
    | "not_staged"
    | "write_started"
    | "accepted_then_failed" = "accept",
  afterAccept: () => void = () => {}
) {
  const calls: PublishCall[] = []
  let postAcceptanceStarts = 0
  const publish = (async (rumor, merchantPubkey, buyer, options = {}) => {
    trace.push("publish")
    const buyerPubkey = typeof buyer === "string" ? buyer : buyer.pubkey
    prepareBuyerRumor(rumor, buyerPubkey)
    const lifecycle = options.orderLifecycle!
    assertStagedOrderLifecycleMatchesRumor(
      lifecycle,
      rumor,
      buyerPubkey,
      merchantPubkey
    )
    calls.push({
      rumor: structuredClone(rumor),
      merchantPubkey,
      buyerPubkey,
      options,
    })
    rememberCheckoutOrderAttempt(lifecycle.orderId)
    if (mode === "not_staged") {
      throw new BuyerOrderPublishError(
        "No relay could take the order.",
        "not_staged",
        null
      )
    }
    if (
      lifecycle.buyerIdentityKind === "guest_ephemeral" &&
      (lifecycle.shippingAddress !== undefined ||
        lifecycle.contactNote !== undefined ||
        lifecycle.guestContact !== undefined)
    ) {
      throw new Error("Cannot stage plaintext guest fulfillment data.")
    }
    const now = Date.now()
    const expiresAt = now + GUEST_ORDER_LOCAL_RETENTION_MS
    const staged: OrderLifecycle = {
      ...lifecycle,
      createdAt: lifecycle.createdAt ?? now,
      updatedAt: now,
      orderDeliveryStatus: "pending",
      orderDeliveryRoute: "declared_inbox",
      orderRelayDelivery: {
        wrapId: `wrap-${lifecycle.orderId}`,
        expiresAt,
      } as unknown as OrderLifecycle["orderRelayDelivery"],
      checkoutRecoveryPending: true,
      invoiceStatus: "not_requested",
      paymentStatus: "not_started",
      proofDeliveryStatus: "not_started",
      zapReceiptStatus: "not_applicable",
      phase: "pending",
    }
    await db.orderLifecycles.put(staged)
    rememberCheckoutOrderAttempt(lifecycle.orderId, expiresAt)
    if (mode === "write_started") {
      throw new BuyerOrderPublishError(
        "No relay answered the order.",
        "write_started",
        null
      )
    }
    const accepted: OrderLifecycle = {
      ...staged,
      orderDeliveryStatus: "sent",
      updatedAt: Date.now(),
    }
    await db.orderLifecycles.put({
      ...accepted,
      phase: deriveOrderLifecyclePhase(accepted),
    })
    afterAccept()
    if (mode === "accepted_then_failed") {
      throw new BuyerOrderPublishError(
        "The order's local copy could not be saved.",
        "accepted_committed",
        null
      )
    }
    return {
      buyerSelfCopyError: null,
      localCacheError: null,
      deliveryRoute: "declared_inbox",
      companionNotification: Promise.resolve("sent"),
      startPostAcceptanceWork: async () => {
        postAcceptanceStarts += 1
        return {
          buyerSelfCopyError: null,
          localCacheError: null,
          companionNotification: "sent",
        }
      },
    }
  }) as Publish
  return {
    publish,
    calls,
    get postAcceptanceStarts() {
      return postAcceptanceStarts
    },
  }
}

/** The merchant's kind-0 as a complete, just-observed payment-time read. */
function profileReader(trace: Trace, lud16 = PROFILE_LUD16) {
  const reads: Array<{ pubkeys: string[]; accountPubkey: unknown }> = []
  const getProfiles = (async (input: {
    pubkeys: string[]
    accountPubkey?: string | null
  }) => {
    trace.push("profile")
    reads.push({ pubkeys: input.pubkeys, accountPubkey: input.accountPubkey })
    const context: SelectedProfileContext = {
      profile: { pubkey: MERCHANT, lud16 },
      frontier: {
        eventId: "e".repeat(64),
        eventCreatedAt: 1_800_000_000,
        rawContent: JSON.stringify({ lud16 }),
        validity: "valid",
      },
      freshness: "observed",
      persistence: "durable",
      readComplete: true,
    }
    return {
      data: {},
      profileContexts: { [MERCHANT]: context },
      meta: { source: "relay", stale: false, degraded: false },
    }
  }) as unknown as NonNullable<CheckoutSessionDependencies["getProfiles"]>
  return { getProfiles, reads }
}

/** The payment fixture's fakes, with manual targets sent through the real rail. */
function manualRail(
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

/** Wait until `check` passes; the workflow finishes some work in the background. */
async function eventually(check: () => Promise<void> | void, ms = 2_000) {
  const deadline = Date.now() + ms
  for (;;) {
    try {
      await check()
      return
    } catch (error) {
      if (Date.now() > deadline) throw error
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
  }
}

// --- The checkout as the screen renders it -------------------------------------

type RenderOptions = {
  items: CartItem[]
  /** Where the fakes record their steps; a new list by default. */
  trace?: Trace
  /** The shipping options the screen read for the items. */
  shippingOptions?: ParsedShippingOption[]
  shipping?: Partial<ShippingFormState>
  note?: string
  guest?: boolean
  target?: CheckoutPaymentTarget
  merchantLud16?: string | undefined
  payNowOffered?: boolean
  orderFirstOffered?: boolean
  signInRequiredForCheckout?: boolean
  recoveryBlockingMessage?: string | null
  /** What the stock refresh reads; defaults to the listings in the cart. */
  refresh?: () => Promise<CheckoutAvailabilityRefresh>
  listings?: SignedListing[]
  /** Answers every buyer-session check; defaults to always current. */
  session?: () => boolean
  publisher?: ReturnType<typeof orderPublisher>
  profileLud16?: string
  runOrderPayment?: NonNullable<CheckoutSessionDependencies["runOrderPayment"]>
  /** The seller's inbox lookup started on open; done by default. */
  waitForSellerInbox?: CheckoutScope["waitForSellerInbox"]
  cart?: BuyerOrderCart
  /**
   * The saved-order lookup a send runs again before it captures the
   * purchase; by default it agrees with the screen's (nothing found), so
   * orders earlier cases left in the shared table do not stop this one.
   */
  savedOrderLookup?: NonNullable<
    CheckoutSessionDependencies["findCheckoutOrderRecoveryForPurchase"]
  >
  /** The exchange rate the screen holds; none by default. */
  rate?: BtcUsdRateQuote
}

/** A verified stock read returning `listings`. */
function verifiedRead(
  items: CartItem[],
  listings: SignedListing[]
): CheckoutAvailabilityRefresh {
  const products = listings.map((listing) => listing.product)
  return {
    availability: getCartProductAvailability(items, products),
    products,
    decision: { status: "verified_at_read", coverage: "complete" },
  }
}

const NWC_SNAPSHOT: NwcSessionSnapshot = {
  status: "reachable",
  connection: {
    walletPubkey: "f".repeat(64),
    secret: "1".repeat(64),
    relays: ["wss://relay.wallet.example"],
  },
  info: { methods: ["pay_invoice", "get_balance"], network: "mainnet" },
  balance: {
    status: "available",
    balanceMsats: 50_000_000,
    fetchedAt: 1,
    error: null,
  },
  budget: {
    status: "unavailable",
    usedMsats: null,
    totalMsats: null,
    remainingMsats: null,
    renewsAt: null,
    renewalPeriod: null,
    fetchedAt: null,
    error: null,
  },
  lastWarmAt: 1,
  error: null,
}

const LNURL_METADATA = {
  payRequestUrl: "https://wallet.example/.well-known/lnurlp/merchant",
  lnurl: "lnurl1test",
  callback: "https://wallet.example/callback",
  tag: "payRequest",
  minSendable: 1000,
  maxSendable: 1_000_000,
  metadata: "[]",
  allowsNostr: false,
}

/** Build the scope the checkout screen would pass, with recorders. */
function render(options: RenderOptions) {
  const trace: Trace = options.trace ?? []
  const events = {
    trace,
    errors: [] as Array<string | null>,
    steps: [] as string[],
    navigations: [] as Array<{
      options: Parameters<CheckoutScope["navigate"]>[0]
      locked: boolean
    }>,
    shippingRefreshes: 0,
    shippingReads: [] as Array<{
      coordinates: string[]
      accountPubkey: unknown
      authenticatedPubkey: unknown
    }>,
    lnurlReads: [] as string[],
    runs: [] as OrderPaymentContext[],
    weblnUpdates: [] as boolean[],
  }
  const guest = options.guest ?? false
  const shipping: ShippingFormState = {
    ...DEFAULT_CHECKOUT_SHIPPING,
    ...options.shipping,
  }
  const rawCheckoutItems = options.items
  const selectedPurchase = groupCartPurchases(rawCheckoutItems)[0]!
  const shippingOptions = options.shippingOptions ?? []
  const checkoutItems = prepareCartFulfillment(
    rawCheckoutItems,
    shippingOptions,
    {
      country: shipping.country,
      subdivision: shipping.state,
      postalCode: shipping.postalCode,
    },
    null
  ).items
  const isAllDigital = rawCheckoutItems.every(
    (item) => item.format === "digital"
  )
  const isShippingCheckout =
    getCartFulfillmentLane(checkoutItems) === "shipping"
  const form = {
    shipping,
    note: options.note ?? "",
    isGuestCheckout: guest,
    isShippingCheckout,
    isAllDigital,
    guestContactRequirements: { requirePhone: false },
  }
  const pricingPreview = buildCheckoutPricingIntent(
    checkoutItems,
    options.rate ?? null,
    Date.now()
  )
  const paymentPathEnabled = pricingPreview.status === "ok"
  const checkoutShippingCost = getCheckoutShippingCost(checkoutItems, null)
  const publicZapPolicy = getCartPublicZapPolicy(checkoutItems)
  const selectedPaymentTarget =
    options.target ?? (guest ? MANUAL : WALLET_TARGET)
  const selectedWallet =
    selectedPaymentTarget.type === "wallet" && !guest ? WALLET : null
  const wallet = getCheckoutWalletState({
    wallet: selectedWallet,
    nwcSnapshot: selectedWallet ? NWC_SNAPSHOT : null,
    configuredNetwork: "mainnet",
  })
  const formatSatsAmount = (sats: number) => ({ primary: `${sats} sats` })
  const walletPaymentConstraint = paymentPathEnabled
    ? getKnownWalletPaymentConstraint({
        amountMsats:
          pricingPreview.status === "ok" ? pricingPreview.totalMsats : null,
        balance: wallet.balance,
        budget: wallet.budget,
        methods: wallet.info?.methods,
        formatSatsAmount: (sats) => formatSatsAmount(sats).primary,
      })
    : null
  const merchantLud16 =
    "merchantLud16" in options ? options.merchantLud16 : RENDERED_LUD16
  const merchantTrust = { profileEvidenceState: "available" as const }
  const selectedZapMode = "private_checkout" as const
  const payNowOffered = options.payNowOffered ?? true
  const eligibility = deriveCheckoutEligibility({
    form,
    checkoutItems,
    shippingOptionsIsFetching: false,
    physicalItemsMissingShippingZone:
      isShippingCheckout && hasPhysicalItemsMissingShippingZone(checkoutItems),
    shippingOptionsAvailable:
      !isShippingCheckout || getCartShippingOptionsAvailable(checkoutItems),
    paymentPathEnabled,
    selectedWallet,
    wallet,
    walletPaymentConstraint,
    wallets: { loading: false },
    selectedPaymentTarget,
    selectedPaymentTargetIsStale: false,
    weblnAvailable: false,
    selectedZapMode,
    zapVisibility: getCheckoutZapVisibility(selectedZapMode),
    lnurlPayAvailable: !!merchantLud16,
    lnurlAllowsNostr: false,
    lnurlPayMetadata: merchantLud16 ? LNURL_METADATA : null,
    publicZapPolicy,
    pricingPreview,
    pricingPreviewIsStale: false,
    merchantLud16,
    merchantTrust,
    checkoutShippingCost,
    payNowOffered,
  })
  const listings = options.listings ?? []
  const { cart, record } = options.cart
    ? { cart: options.cart, record: null }
    : recordingCart(rawCheckoutItems, trace)
  const publisher = options.publisher ?? orderPublisher(trace)
  const profiles = profileReader(trace, options.profileLud16)
  const paymentInFlight = { current: false }
  const authGenerationRef = { current: 7 }
  const scope: CheckoutScope = {
    selectedMerchant: MERCHANT,
    selectedPurchase,
    rawCheckoutItems,
    checkoutItems,
    form,
    signedBuyerPubkey: guest ? null : BUYER,
    draftOwnerIdentity: guest ? null : BUYER,
    signer: guest ? null : ({} as CheckoutScope["signer"]),
    authSignerReadiness: guest ? "disconnected" : "ready",
    signerBlockedMessage: null,
    authMethod: guest ? null : "nip07",
    authGeneration: 7,
    authGenerationRef,
    shouldContinueBuyerSession: () => options.session?.() ?? true,
    getCheckoutReferralScope: () => undefined,
    payNowOffered,
    orderFirstOffered: options.orderFirstOffered ?? true,
    signInRequiredForCheckout: options.signInRequiredForCheckout ?? false,
    isGuestCheckout: guest,
    checkoutRecoveryIsChecking: false,
    checkoutRecoveryBlockingMessage: options.recoveryBlockingMessage ?? null,
    checkoutEvidenceIsChecking: false,
    hasUnpricedCheckoutItems: !paymentPathEnabled,
    checkoutShippingCost,
    eligibility,
    merchantTrust,
    merchantLud16,
    selectedZapMode,
    publicZapPolicy,
    zapContent: "",
    zapContentEdited: false,
    selectedPaymentTarget,
    selectedPaymentTargetIsStale: false,
    selectedWallet,
    wallet,
    weblnAvailable: false,
    shopperPricing: { formatSatsAmount },
    rateQuery: {
      data: options.rate ?? null,
      refetch: async () => ({ data: options.rate ?? null }),
    },
    availability: {
      refresh: async () => {
        trace.push("availability")
        return options.refresh
          ? options.refresh()
          : verifiedRead(rawCheckoutItems, listings)
      },
    },
    cart,
    paymentInFlight,
    setError: (message) => {
      events.errors.push(message)
    },
    setStep: (step) => {
      events.steps.push(step)
    },
    setWeblnAvailable: (value) => {
      events.weblnUpdates.push(value)
    },
    validateCheckoutDetailsForSubmit: () => true,
    ensureBuyerPrivateInbox: async () => {
      trace.push("inbox")
    },
    waitForSellerInbox: options.waitForSellerInbox ?? (async () => {}),
    getFreshLnurlMetadata: async (lud16) => {
      trace.push("lnurl")
      events.lnurlReads.push(lud16)
      return LNURL_METADATA
    },
    hasWebLN: () => false,
    refreshShippingOptions: () => {
      events.shippingRefreshes += 1
    },
    navigate: async (navigation) => {
      trace.push("navigate")
      events.navigations.push({
        options: navigation,
        locked: paymentInFlight.current,
      })
    },
    deps: {
      publishBuyerOrderMessage: publisher.publish,
      findCheckoutOrderRecoveryForPurchase:
        options.savedOrderLookup ?? (async () => null),
      getProfiles: profiles.getProfiles,
      getShippingOptionsByCoordinates: (async (
        coordinates: string[],
        read: { accountPubkey?: unknown; authenticatedPubkey?: unknown }
      ) => {
        trace.push("shipping")
        events.shippingReads.push({
          coordinates,
          accountPubkey: read.accountPubkey,
          authenticatedPubkey: read.authenticatedPubkey,
        })
        return shippingOptions
      }) as unknown as NonNullable<
        CheckoutSessionDependencies["getShippingOptionsByCoordinates"]
      >,
      runOrderPayment:
        options.runOrderPayment ??
        (async (ctx) => {
          trace.push("payment")
          events.runs.push(ctx)
          return undefined as never
        }),
    },
  }
  return { scope, events, eligibility, cart: record, publisher, profiles }
}

/** Real payment runs with the payment fixture's fakes; `run` is the latest. */
async function paymentRunner(
  trace: Trace,
  options: Parameters<typeof fixture>[0] = {},
  rail: (
    deps: Partial<OrderPaymentDependencies>
  ) => Partial<OrderPaymentDependencies> = (deps) => deps
) {
  const f = await fixture(options)
  const runs: OrderPaymentContext[] = []
  const state = { run: null as Promise<unknown> | null }
  const runOrderPaymentDep = ((ctx: OrderPaymentContext) => {
    trace.push("payment")
    runs.push(ctx)
    state.run = runOrderPayment(ctx, rail(f.dependencies))
    return state.run
  }) as NonNullable<CheckoutSessionDependencies["runOrderPayment"]>
  return { f, runs, state, runOrderPayment: runOrderPaymentDep }
}

const saved = (orderId: string) => db.orderLifecycles.get(orderId)
const attempts = () => listCheckoutOrderAttemptIds()

// --- T1 ----------------------------------------------------------------------

describe("T1 pay now with a saved wallet", () => {
  it("re-reads the profile, checks stock, sends the order, starts the payment, waits for Orders, then unlocks; the payment completes and resolves the attempt", async () => {
    const trace: Trace = []
    const payment = await paymentRunner(trace)
    const { scope, events, cart, publisher, profiles } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
      trace,
      publisher: orderPublisher(trace),
      runOrderPayment: payment.runOrderPayment,
    })
    sessionStore.setItem(SHIPPING_DRAFT_KEY, "{}")
    sessionStore.onRemove = (key) => {
      if (key === SHIPPING_DRAFT_KEY) events.trace.push("draft cleared")
    }
    expect(scope.eligibility.shippingEligibleForFastCheckout).toBe(true)

    await payCheckoutNow(scope)

    expect(events.trace).toEqual([
      "profile",
      "inbox",
      "lnurl",
      "availability",
      "capture",
      "publish",
      "draft cleared",
      "payment",
      "navigate",
      "consume",
    ])
    expect(profiles.reads).toEqual([
      { pubkeys: [MERCHANT], accountPubkey: BUYER },
    ])
    expect(events.lnurlReads).toEqual([PROFILE_LUD16])
    expect(events.steps).toEqual(["sending"])
    expect(events.errors).toEqual([null])
    expect(scope.paymentInFlight.current).toBe(false)
    expect(events.navigations).toEqual([
      {
        options: {
          to: "/orders",
          search: {
            order: publisher.calls[0]!.options.orderLifecycle!.orderId,
            counterparty: MERCHANT,
            focus: "payment",
          },
          replace: true,
        },
        locked: true,
      },
    ])

    expect(publisher.calls).toHaveLength(1)
    const { rumor, buyerPubkey, options } = publisher.calls[0]!
    const lifecycle = options.orderLifecycle!
    const orderId = lifecycle.orderId
    expect(buyerPubkey).toBe(BUYER)
    expect(rumor.pubkey).toBe(BUYER)
    // The app's NIP-89 client tag is appended only when the app names a
    // handler; the test configuration names none.
    expect(rumor.tags).toEqual([
      ["p", MERCHANT],
      ["type", "order"],
      ["order", orderId],
      ["amount", "100"],
      ["currency", "SATS"],
      ["item", ebook.product.id, "1"],
    ])
    expect(options).toMatchObject({
      accountPubkey: BUYER,
      authenticatedPubkey: BUYER,
      relayAuthMethod: "nip07",
    })
    expect(lifecycle).toMatchObject({
      buyerPubkey: BUYER,
      buyerIdentityKind: "signed_in",
      merchantPubkey: MERCHANT,
      checkoutMode: "private_checkout",
      paymentTarget: WALLET_TARGET,
      merchantLightningAddress: PROFILE_LUD16,
      totalSats: 100,
      totalMsats: 100_000,
      shippingZoneEligibility: "not_required",
      addressValidity: "not_required",
    })
    expect(lifecycle).not.toHaveProperty("pricingQuote")
    expect(lifecycle.shippingAddress).toBeUndefined()
    // Known issues 17: the order keeps the batches captured for it.
    expect(lifecycle.checkoutPurchase).toEqual({
      cartMigratedAt: 1,
      allocations: [],
    })

    expect(payment.runs).toHaveLength(1)
    expect(payment.runs[0]).toMatchObject({
      orderId,
      buyerPubkey: BUYER,
      accountPubkey: BUYER,
      merchantPubkey: MERCHANT,
      merchantLud16: PROFILE_LUD16,
      zapMode: "private_checkout",
      totalMsats: 100_000,
      paymentTarget: WALLET_TARGET,
      items: [{ productAddress: ebook.product.id, quantity: 1 }],
    })
    expect(payment.runs[0]!.buyerIdentity).toBeUndefined()
    expect(publisher.postAcceptanceStarts).toBe(1)

    await payment.state.run
    await eventually(async () => {
      expect((await saved(orderId))?.checkoutRecoveryPending).toBe(false)
    })
    const paid = await saved(orderId)
    expect(paid?.paymentStatus).toBe("paid")
    expect(payment.f.calls.proofs).toHaveLength(1)
    expect(cart!.consumed).toHaveLength(1)
    expect(attempts()).not.toContain(orderId)
  })

  it("a wallet failure leaves a failed payment Orders offers to retry, and the attempt is still resolved", async () => {
    const payment = await paymentRunner([], {
      pay: async () => ({
        status: "retryable_failure",
        phase: "before_publish",
        reason: "Insufficient balance.",
      }),
    })
    const { scope, publisher, cart } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
      runOrderPayment: payment.runOrderPayment,
    })

    await payCheckoutNow(scope)
    await payment.state.run
    const orderId = publisher.calls[0]!.options.orderLifecycle!.orderId
    await eventually(async () => {
      expect((await saved(orderId))?.checkoutRecoveryPending).toBe(false)
    })

    const failed = await saved(orderId)
    expect(failed?.paymentStatus).toBe("failed")
    expect(failed?.walletPaymentAttemptId).toBeDefined()
    expect(cart!.consumed).toHaveLength(1)
    expect(attempts()).not.toContain(orderId)
    const flags = deriveBuyerOrderActions({
      vm: buildOrderViewModel({
        orderId,
        merchantPubkey: MERCHANT,
        lifecycle: failed,
      }),
      lifecycle: failed,
      conversationMessages: undefined,
    })
    expect(flags.showRetryPayment).toBe(true)
  })

  it("refuses a second pay now while the first is running, and sends one order", async () => {
    const { scope, publisher, events } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
    })

    const first = payCheckoutNow(scope)
    await payCheckoutNow(scope)
    await first

    expect(publisher.calls).toHaveLength(1)
    expect(events.runs).toHaveLength(1)
    expect(events.steps).toEqual(["sending"])
  })

  it("when opening Orders fails after the order was sent, the cart purchase is still consumed only once", async () => {
    const trace: Trace = []
    const { scope, events, cart, publisher } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
      trace,
    })
    const navigate = scope.navigate
    let interrupted = false
    scope.navigate = async (navigation) => {
      await navigate(navigation)
      if (interrupted) return
      interrupted = true
      throw new Error("Navigation interrupted")
    }

    await payCheckoutNow(scope)

    const orderId = publisher.calls[0]!.options.orderLifecycle!.orderId
    expect(trace).toEqual([
      "profile",
      "inbox",
      "lnurl",
      "availability",
      "capture",
      "publish",
      "payment",
      "navigate",
      "consume",
      "navigate",
    ])
    expect(cart!.consumed).toHaveLength(1)
    expect(events.runs).toHaveLength(1)
    expect(events.errors).toEqual([null])
    expect(events.navigations.map((entry) => entry.options.search)).toEqual([
      { order: orderId, counterparty: MERCHANT, focus: "payment" },
      { order: orderId, counterparty: MERCHANT, focus: "payment" },
    ])
    expect(scope.paymentInFlight.current).toBe(false)
  })

  it("PINNED: when the buyer session changes right after a relay accepts the order, checkout stops: nothing is consumed or paid, the lock is released and the shipping draft is cleared (known issues 14; was kept)", async () => {
    let current = true
    const trace: Trace = []
    const publisher = orderPublisher(trace, "accept", () => {
      current = false
    })
    const { scope, events, cart } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
      publisher,
      session: () => current,
    })
    sessionStore.setItem(SHIPPING_DRAFT_KEY, "{}")

    await payCheckoutNow(scope)

    const orderId = publisher.calls[0]!.options.orderLifecycle!.orderId
    expect(events.errors).toEqual([
      null,
      "A delivery relay accepted this order, but the buyer session changed. Switch back and continue it from Orders.",
    ])
    expect(events.steps).toEqual(["sending", "payment"])
    expect(cart!.consumed).toHaveLength(0)
    expect(events.runs).toHaveLength(0)
    expect(events.navigations).toHaveLength(0)
    expect(scope.paymentInFlight.current).toBe(false)
    expect((await saved(orderId))?.checkoutRecoveryPending).toBe(true)
    expect(attempts()).toContain(orderId)
    // The next buyer session in this tab must not inherit the address.
    expect(sessionStore.getItem(SHIPPING_DRAFT_KEY)).toBeNull()
  })
})

// Owner decision D5 (2026-12-02): the exchange-rate quote goes in neither
// order flow. Pay now sent it in the order message and saved it on the order;
// no Conduit seller screen read it.
describe("D5: pay now sends no price quote", () => {
  it("with a rate quote at hand, neither the order message nor the saved order carries it", async () => {
    const rate: BtcUsdRateQuote = {
      rate: 100_000,
      fetchedAt: Date.now(),
      source: "env",
    }
    const { scope, publisher, events } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
      rate,
    })

    await payCheckoutNow(scope)

    expect(events.errors).toEqual([null])
    expect(publisher.calls).toHaveLength(1)
    const { rumor, options } = publisher.calls[0]!
    const content = JSON.parse(rumor.content) as Record<string, unknown>
    expect(content).toMatchObject({ subtotal: 100, currency: "SATS" })
    expect(content).not.toHaveProperty("pricingQuote")
    expect(options.orderLifecycle).not.toHaveProperty("pricingQuote")
    expect(
      (await saved(options.orderLifecycle!.orderId)) ?? {}
    ).not.toHaveProperty("pricingQuote")
  })

  it("an older order message that carries a quote still parses, and both apps read it as one without", () => {
    const order = {
      id: "order-with-quote",
      merchantPubkey: MERCHANT,
      buyerPubkey: BUYER,
      items: [
        {
          productId: ebook.product.id,
          quantity: 1,
          priceAtPurchase: 100,
          currency: "SATS",
        },
      ],
      subtotal: 100,
      currency: "SATS",
      createdAt: 1_700_000_000_000,
    }
    const parse = (content: object) =>
      parseOrderMessageRumorEvent({
        id: "1".repeat(64),
        pubkey: BUYER,
        kind: 16,
        created_at: 1_700_000_000,
        tags: [
          ["p", MERCHANT],
          ["type", "order"],
          ["order", order.id],
        ],
        content: JSON.stringify(content),
      } as never)
    const withQuote = parse({
      ...order,
      pricingQuote: { rate: 100_000, fetchedAt: 1, source: "mempool" },
    })
    const without = parse(order)

    expect(withQuote.type).toBe("order")
    expect(withQuote.payload).toEqual(without.payload)
    const participants = { buyerPubkey: BUYER, merchantPubkey: MERCHANT }
    expect(extractOrderSummary([withQuote], participants)).toEqual(
      extractOrderSummary([without], participants)
    )
    const conversation = (message: typeof withQuote) =>
      ({
        orderId: order.id,
        buyerPubkey: BUYER,
        merchantPubkey: MERCHANT,
        messages: [message],
      }) as unknown as MerchantConversationSummary
    expect(getMerchantOrderSummary(conversation(withQuote))).toEqual(
      getMerchantOrderSummary(conversation(without))
    )
  })
})

describe("known issues 5: a failure after a relay accepted the order", () => {
  /** A cart whose purchase cannot be consumed: it stays in the cart. */
  function unconsumableCart(items: CartItem[], trace: Trace): BuyerOrderCart {
    return {
      items,
      capturePurchase: async (purchaseId) => ({
        purchaseId,
        reviewFingerprint: "reviewed",
        allocations: [],
      }),
      consumePurchase: async () => {
        trace.push("consume failed")
        throw new Error("The cart could not be saved.")
      },
    }
  }

  it("pay now: Orders opens on the order with Continue payment, nothing is paid from checkout, the purchase is consumed once and the lock is released", async () => {
    const trace: Trace = []
    const { scope, events, cart, publisher } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
      trace,
      publisher: orderPublisher(trace, "accepted_then_failed"),
    })

    await payCheckoutNow(scope)

    const orderId = publisher.calls[0]!.options.orderLifecycle!.orderId
    expect(trace).toEqual([
      "profile",
      "inbox",
      "lnurl",
      "availability",
      "capture",
      "publish",
      "consume",
      "navigate",
    ])
    expect(cart!.consumed).toHaveLength(1)
    expect(events.runs).toHaveLength(0)
    expect(scope.paymentInFlight.current).toBe(false)
    expect(events.navigations.map((entry) => entry.options.search)).toEqual([
      { order: orderId, counterparty: MERCHANT, focus: "payment" },
    ])
    expect(await ordersRecoveryFlags(orderId)).toEqual({
      marker: true,
      finish: false,
      continuePayment: true,
    })
    expect(attempts()).toContain(orderId)
  })

  it("pay now: when consuming the purchase fails as well, the press still ends on Orders with Continue payment, and checkout finds the order for the purchase still in the cart (was: the failure escaped, the lock stayed held and Orders never opened)", async () => {
    const trace: Trace = []
    const { scope, events, publisher } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
      trace,
      publisher: orderPublisher(trace, "accepted_then_failed"),
      cart: unconsumableCart([cartItem(ebook)], trace),
    })

    await payCheckoutNow(scope)

    const orderId = publisher.calls[0]!.options.orderLifecycle!.orderId
    expect(trace.slice(-2)).toEqual(["consume failed", "navigate"])
    expect(events.runs).toHaveLength(0)
    expect(scope.paymentInFlight.current).toBe(false)
    expect(events.navigations.map((entry) => entry.options.search)).toEqual([
      { order: orderId, counterparty: MERCHANT, focus: "payment" },
    ])
    expect(await ordersRecoveryFlags(orderId)).toEqual({
      marker: true,
      finish: false,
      continuePayment: true,
    })
    const found = await findCheckoutOrderRecoveryForPurchase({
      purchase: scope.selectedPurchase,
      accountPubkey: BUYER,
      nowMs: Date.now(),
    })
    expect(found?.order.orderId).toBe(orderId)
  })

  it("order first: when consuming the purchase fails, the press ends on Orders, the marker stays and Orders offers to finish saving the order (was: the failure escaped and the lock stayed held)", async () => {
    const trace: Trace = []
    const { scope, events, publisher } = render({
      items: [cartItem(notebook)],
      listings: [notebook],
      trace,
      publisher: orderPublisher(trace, "accepted_then_failed"),
      cart: unconsumableCart([cartItem(notebook)], trace),
    })

    await placeCheckoutOrder(scope)

    const orderId = publisher.calls[0]!.options.orderLifecycle!.orderId
    expect(trace.slice(-2)).toEqual(["consume failed", "navigate"])
    expect(scope.paymentInFlight.current).toBe(false)
    expect(events.navigations.map((entry) => entry.options.search)).toEqual([
      { order: orderId, counterparty: MERCHANT },
    ])
    expect(await ordersRecoveryFlags(orderId)).toEqual({
      marker: true,
      finish: true,
      continuePayment: false,
    })
    expect(attempts()).toContain(orderId)
    const found = await findCheckoutOrderRecoveryForPurchase({
      purchase: scope.selectedPurchase,
      accountPubkey: BUYER,
      nowMs: Date.now(),
    })
    expect(found?.order.orderId).toBe(orderId)
  })
})

describe("known issues 6: pay now's shipping draft after a failure", () => {
  it("clears the draft when the failure comes after a relay accepted the order, as success does", async () => {
    const trace: Trace = []
    const { scope, events } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
      trace,
      publisher: orderPublisher(trace, "accepted_then_failed"),
    })
    sessionStore.setItem(SHIPPING_DRAFT_KEY, "{}")
    sessionStore.onRemove = (key) => {
      if (key === SHIPPING_DRAFT_KEY) trace.push("draft cleared")
    }

    await payCheckoutNow(scope)

    expect(trace.slice(-4)).toEqual([
      "publish",
      "draft cleared",
      "consume",
      "navigate",
    ])
    expect(sessionStore.getItem(SHIPPING_DRAFT_KEY)).toBeNull()
    expect(events.navigations).toHaveLength(1)
  })

  it("clears the draft when the buyer session changed as well (known issues 14; was kept)", async () => {
    let current = true
    const trace: Trace = []
    const { scope, events } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
      trace,
      publisher: orderPublisher(trace, "accepted_then_failed", () => {
        current = false
      }),
      session: () => current,
    })
    sessionStore.setItem(SHIPPING_DRAFT_KEY, "{}")

    await payCheckoutNow(scope)

    expect(events.errors.at(-1)).toBe(
      "A delivery relay accepted this order, but the buyer session changed. Switch back and continue it from Orders."
    )
    expect(sessionStore.getItem(SHIPPING_DRAFT_KEY)).toBeNull()
    expect(events.navigations).toHaveLength(0)
  })

  it("keeps the draft when no relay accepted the order", async () => {
    const trace: Trace = []
    const { scope } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
      trace,
      publisher: orderPublisher(trace, "write_started"),
    })
    sessionStore.setItem(SHIPPING_DRAFT_KEY, "{}")

    await payCheckoutNow(scope)

    expect(trace).toContain("publish")
    expect(sessionStore.getItem(SHIPPING_DRAFT_KEY)).toBe("{}")
  })
})

describe("known issues 15: order first's shipping draft after a failure, as pay now", () => {
  it("clears the draft when the failure comes after a relay accepted the order (was kept)", async () => {
    const trace: Trace = []
    const { scope, events } = render({
      items: [cartItem(notebook)],
      listings: [notebook],
      trace,
      publisher: orderPublisher(trace, "accepted_then_failed"),
    })
    sessionStore.setItem(SHIPPING_DRAFT_KEY, "{}")
    sessionStore.onRemove = (key) => {
      if (key === SHIPPING_DRAFT_KEY) trace.push("draft cleared")
    }

    await placeCheckoutOrder(scope)

    expect(trace.slice(-4)).toEqual([
      "publish",
      "draft cleared",
      "consume",
      "navigate",
    ])
    expect(sessionStore.getItem(SHIPPING_DRAFT_KEY)).toBeNull()
    expect(events.navigations).toHaveLength(1)
  })

  it("clears the draft when the buyer session changed as well (was kept)", async () => {
    let current = true
    const trace: Trace = []
    const { scope, events, cart } = render({
      items: [cartItem(notebook)],
      listings: [notebook],
      trace,
      publisher: orderPublisher(trace, "accepted_then_failed", () => {
        current = false
      }),
      session: () => current,
    })
    sessionStore.setItem(SHIPPING_DRAFT_KEY, "{}")

    await placeCheckoutOrder(scope)

    expect(events.errors.at(-1)).toBe(
      "A merchant relay accepted this order, but checkout stopped because the buyer session changed. Switch back to the original session and open Orders; do not submit another order."
    )
    expect(sessionStore.getItem(SHIPPING_DRAFT_KEY)).toBeNull()
    expect(cart!.consumed).toHaveLength(0)
    expect(events.navigations).toHaveLength(0)
  })

  it("keeps the draft when no relay accepted the order", async () => {
    const trace: Trace = []
    const { scope } = render({
      items: [cartItem(notebook)],
      listings: [notebook],
      trace,
      publisher: orderPublisher(trace, "write_started"),
    })
    sessionStore.setItem(SHIPPING_DRAFT_KEY, "{}")

    await placeCheckoutOrder(scope)

    expect(trace).toContain("publish")
    expect(sessionStore.getItem(SHIPPING_DRAFT_KEY)).toBe("{}")
  })
})

// --- T2 ----------------------------------------------------------------------

describe("T2 pay later, signed in, physical, address covered", () => {
  it("re-reads shipping as the buyer, sends pay_later with the address and contact note, unlocks before Orders, then consumes and resolves", async () => {
    const { scope, events, cart, publisher } = render({
      items: [cartItem(mug)],
      shippingOptions: [mugOption],
      listings: [mug],
      shipping: US_ADDRESS,
      note: "Leave at the door",
    })
    expect(scope.form.isShippingCheckout).toBe(true)

    await placeCheckoutOrder(scope)

    expect(events.shippingReads).toEqual([
      {
        coordinates: [mugOption.id],
        accountPubkey: BUYER,
        authenticatedPubkey: BUYER,
      },
    ])
    expect(events.steps).toEqual(["sending", "signing", "sending"])
    expect(events.errors).toEqual([null])
    expect(publisher.calls).toHaveLength(1)
    const lifecycle = publisher.calls[0]!.options.orderLifecycle!
    expect(lifecycle).toMatchObject({
      buyerIdentityKind: "signed_in",
      checkoutMode: "pay_later",
      // Known issues 28: the address read fresh, as pay now records (T1).
      merchantLightningAddress: PROFILE_LUD16,
      shippingZoneEligibility: "eligible",
      itemSubtotalSats: 100,
      shippingCostSats: 10,
      totalSats: 110,
      shippingAddress: {
        street: "1 Main St",
        city: "Springfield",
        postalCode: "62701",
        country: "US",
      },
      contactNote:
        "Leave at the door\nPhone: +12175550100\nEmail: ada@example.com",
    })
    expect(lifecycle.paymentTarget).toBeUndefined()
    // Known issues 17: the order keeps the batches captured for it.
    expect(lifecycle.checkoutPurchase).toEqual({
      cartMigratedAt: 1,
      allocations: [],
    })
    expect(publisher.calls[0]!.rumor.tags).toContainEqual([
      "shipping",
      mugOption.id,
    ])
    expect(events.navigations).toEqual([
      {
        options: {
          to: "/orders",
          search: { order: lifecycle.orderId, counterparty: MERCHANT },
          replace: true,
        },
        locked: false,
      },
    ])
    expect(events.runs).toHaveLength(0)
    await eventually(async () => {
      expect((await saved(lifecycle.orderId))?.checkoutRecoveryPending).toBe(
        false
      )
    })
    expect(cart!.consumed).toHaveLength(1)
    expect(attempts()).not.toContain(lifecycle.orderId)
  })

  it("when no relay takes the order, the attempt is forgotten, nothing is consumed and the buyer sees why", async () => {
    const trace: Trace = []
    const publisher = orderPublisher(trace, "not_staged")
    const { scope, events, cart } = render({
      items: [cartItem(mug)],
      shippingOptions: [mugOption],
      listings: [mug],
      shipping: US_ADDRESS,
      publisher,
    })

    await placeCheckoutOrder(scope)

    const orderId = publisher.calls[0]!.options.orderLifecycle!.orderId
    expect(attempts()).not.toContain(orderId)
    expect(await saved(orderId)).toBeUndefined()
    expect(events.errors).toEqual([null, "No relay could take the order."])
    expect(events.steps).toEqual(["sending", "signing", "sending", "payment"])
    expect(cart!.consumed).toHaveLength(0)
    expect(events.navigations).toHaveLength(0)
    expect(scope.paymentInFlight.current).toBe(false)
  })

  it("does nothing when the app does not offer order first", async () => {
    const { scope, events, cart, publisher } = render({
      items: [cartItem(mug)],
      shippingOptions: [mugOption],
      listings: [mug],
      shipping: US_ADDRESS,
      orderFirstOffered: false,
    })

    await placeCheckoutOrder(scope)

    expect(publisher.calls).toHaveLength(0)
    expect(cart!.captured).toHaveLength(0)
    expect(events.trace).toEqual([])
    expect(events.steps).toEqual([])
  })
})

describe("known issues 28: order first records the Lightning address pay now would", () => {
  it("the address read fresh before sending, as pay now records, not the one the screen rendered (was: the rendered one)", async () => {
    const { scope, events, publisher, profiles } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
    })
    expect(scope.merchantLud16).toBe(RENDERED_LUD16)

    await placeCheckoutOrder(scope)

    expect(events.errors).toEqual([null])
    expect(profiles.reads).toEqual([
      { pubkeys: [MERCHANT], accountPubkey: BUYER },
    ])
    expect(
      publisher.calls[0]!.options.orderLifecycle!.merchantLightningAddress
    ).toBe(PROFILE_LUD16)
  })

  it("order first needs no address: a profile read that never answers is capped, the order is sent and records the address the screen rendered", async () => {
    const { scope, events, publisher } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
    })
    // The cap (BEST_EFFORT_LOOKUP_MS, 9 s) at 30 ms; the relay limit, which
    // bounds the read itself, at 2 s.
    scope.deps = {
      ...scope.deps,
      getProfiles: never,
      bestEffortLookupMs: 30,
      relayTimeoutMs: 2_000,
    }

    const started = Date.now()
    await placeCheckoutOrder(scope)

    expect(Date.now() - started).toBeLessThan(1_000)
    expect(events.errors).toEqual([null])
    expect(publisher.calls).toHaveLength(1)
    expect(
      publisher.calls[0]!.options.orderLifecycle!.merchantLightningAddress
    ).toBe(RENDERED_LUD16)
  })
})

describe("known issues 28: the seller's inbox lookup started when checkout opened", () => {
  for (const [flow, press] of [
    ["order first", placeCheckoutOrder],
    ["pay now", payCheckoutNow],
  ] as const) {
    it(`${flow}: the order is published only once the lookup answered (was: the publish ran the lookup itself, with no message)`, async () => {
      let answer!: () => void
      const trace: Trace = []
      const { scope, publisher } = render({
        items: [cartItem(ebook)],
        listings: [ebook],
        trace,
        publisher: orderPublisher(trace),
        waitForSellerInbox: () => {
          trace.push("seller inbox")
          return new Promise<void>((resolve) => (answer = resolve))
        },
      })

      const send = press(scope)
      await eventually(() => expect(trace).toContain("seller inbox"))
      expect(publisher.calls).toHaveLength(0)
      answer()
      await send

      expect(trace.indexOf("seller inbox")).toBe(trace.indexOf("publish") - 1)
      expect(publisher.calls).toHaveLength(1)
    })
  }

  for (const [flow, press] of [
    ["order first", placeCheckoutOrder],
    ["pay now", payCheckoutNow],
  ] as const) {
    it(`${flow}: a lookup that never answers is waited for at most its own cap, then the order is sent (was: the relay limit, 60 s)`, async () => {
      const { scope, events, publisher } = render({
        items: [cartItem(ebook)],
        listings: [ebook],
        waitForSellerInbox: never,
      })
      // The cap (BEST_EFFORT_LOOKUP_MS, 9 s) at 30 ms; the relay limit far
      // above the test's time (finite: a timer past 2^31 ms fires at once).
      scope.deps = {
        ...scope.deps,
        bestEffortLookupMs: 30,
        relayTimeoutMs: 600_000,
      }

      const started = Date.now()
      await press(scope)

      expect(Date.now() - started).toBeLessThan(1_000)
      expect(events.errors).toEqual([null])
      expect(publisher.calls).toHaveLength(1)
    })
  }
})

describe("known issues 34: order first reads the seller's profile before signing (Devin, #75)", () => {
  it('while the profile read runs, checkout is not signing and asks nothing of the signer (was: "Confirm the order in your signer" during the read)', async () => {
    const trace: Trace = []
    const { scope, events, publisher } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
      trace,
    })
    const read = scope.deps!.getProfiles!
    let answer!: () => void
    scope.deps = {
      ...scope.deps,
      getProfiles: ((input) => {
        trace.push("profile held")
        return new Promise((resolve) => (answer = () => resolve(read(input))))
      }) as typeof read,
    }

    const send = placeCheckoutOrder(scope)
    await eventually(() => expect(trace).toContain("profile held"))
    expect(events.steps).toEqual(["sending"])
    // The buyer's inbox is known: no relay-list approval either.
    expect(
      getCheckoutSendStatus({
        step: events.steps.at(-1) as Parameters<
          typeof getCheckoutSendStatus
        >[0]["step"],
        privateInboxSigning: false,
        findingSellerInbox: false,
      })
    ).toBe("Sending your order to the merchant…")
    expect(trace).not.toContain("inbox")

    answer()
    await send
    expect(events.steps).toEqual(["sending", "signing", "sending"])
    expect(trace.indexOf("profile")).toBeLessThan(trace.indexOf("inbox"))
    expect(publisher.calls).toHaveLength(1)
  })
})

// --- T3 ----------------------------------------------------------------------

describe("T3 guest with an email only", () => {
  it("signs with a new guest key, keeps no plaintext contact on the device, and leaves a manual invoice without calling the wallet", async () => {
    const payment = await paymentRunner([], {}, manualRail)
    const { scope, events, publisher } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
      guest: true,
      shipping: { email: "guest@example.com", phone: "" },
      note: "Gift wrap please",
      runOrderPayment: payment.runOrderPayment,
    })
    expect(scope.eligibility.fastEligibilityInput.walletPayCapable).toBe(false)

    await payCheckoutNow(scope)

    expect(events.trace).not.toContain("inbox")
    expect(events.errors).toEqual([null])
    const { rumor, buyerPubkey, options } = publisher.calls[0]!
    const lifecycle = options.orderLifecycle!
    const guestKey = getSessionGuestOrderSigningIdentity(lifecycle.orderId)
    expect(guestKey?.pubkey).toBe(buyerPubkey)
    expect(rumor.pubkey).toBe(guestKey!.pubkey)
    expect(options.accountPubkey).toBeNull()
    const content = JSON.parse(rumor.content)
    expect(content.guestContact).toEqual({ email: "guest@example.com" })
    expect(content.note).toBe("Gift wrap please")
    expect(lifecycle).toMatchObject({
      buyerIdentityKind: "guest_ephemeral",
      checkoutMode: "external_wallet",
      paymentTarget: MANUAL,
    })
    expect(lifecycle.shippingAddress).toBeUndefined()
    expect(lifecycle.contactNote).toBeUndefined()
    expect(lifecycle.guestContact).toBeUndefined()
    expect(payment.runs[0]).toMatchObject({
      buyerPubkey: guestKey!.pubkey,
      accountPubkey: null,
      zapMode: "private_checkout",
      paymentTarget: MANUAL,
    })
    expect(payment.runs[0]!.buyerIdentity?.pubkey).toBe(guestKey!.pubkey)

    await payment.state.run
    const invoiced = await saved(lifecycle.orderId)
    expect(invoiced?.invoiceStatus).toBe("manual_required")
    expect(payment.f.calls.invoicesPaid).toEqual([])
  })

  it("when no relay takes the order, the guest key and the attempt are dropped and the buyer sees why", async () => {
    const trace: Trace = []
    const publisher = orderPublisher(trace, "not_staged")
    const { scope, events, cart } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
      guest: true,
      shipping: { email: "guest@example.com" },
      publisher,
    })
    const guestOrdersBefore = listSessionGuestOrderIds()

    await payCheckoutNow(scope)

    const orderId = publisher.calls[0]!.options.orderLifecycle!.orderId
    expect(getSessionGuestOrderSigningIdentity(orderId)).toBeNull()
    expect(listSessionGuestOrderIds()).toEqual(guestOrdersBefore)
    expect(attempts()).not.toContain(orderId)
    expect(await saved(orderId)).toBeUndefined()
    expect(events.errors).toEqual([null, "No relay could take the order."])
    expect(events.steps).toEqual(["sending", "payment"])
    expect(cart!.consumed).toHaveLength(0)
    expect(events.navigations).toHaveLength(0)
    expect(scope.paymentInFlight.current).toBe(false)
  })

  it("does nothing and creates no guest key when guest checkout is off", async () => {
    const { scope, events, publisher } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
      guest: true,
      shipping: { email: "guest@example.com" },
      signInRequiredForCheckout: true,
    })
    const guestOrdersBefore = listSessionGuestOrderIds()

    await payCheckoutNow(scope)

    expect(publisher.calls).toHaveLength(0)
    expect(events.trace).toEqual([])
    expect(listSessionGuestOrderIds()).toEqual(guestOrdersBefore)
  })

  it("known issues 15: a signed-in account whose signer is unavailable or still loading is stopped with the signer message before anything is read, captured or sent; no guest key (was: a guest key, and the order went out under it when the form carried an email)", async () => {
    const unavailable =
      "Your Nostr account is connected, but its signer is unavailable. Reconnect it before sending this order. Nothing will be sent or paid until you reconnect."
    const notReady =
      "Your signer is not ready. Reconnect it, then try again. Nothing was sent."
    const signerStates: Array<[Partial<CheckoutScope>, string]> = [
      [
        {
          authSignerReadiness: "unavailable",
          signerBlockedMessage: unavailable,
        },
        unavailable,
      ],
      [
        { authSignerReadiness: "pending", signerBlockedMessage: null },
        notReady,
      ],
    ]
    for (const [signerState, message] of signerStates) {
      for (const formShowsGuestFields of [false, true]) {
        const { scope, events, publisher, cart } = render({
          items: [cartItem(ebook)],
          listings: [ebook],
          shipping: { email: "buyer@example.com" },
        })
        const guestOrdersBefore = listSessionGuestOrderIds()

        // The screen passes no signed pubkey or signer until the signer is ready.
        await payCheckoutNow({
          ...scope,
          signedBuyerPubkey: null,
          signer: null,
          ...signerState,
          form: { ...scope.form, isGuestCheckout: formShowsGuestFields },
        })

        expect(events.errors).toEqual([message])
        expect(events.steps).toEqual([])
        expect(events.trace).toEqual([])
        expect(publisher.calls).toHaveLength(0)
        expect(cart!.captured).toHaveLength(0)
        expect(listSessionGuestOrderIds()).toEqual(guestOrdersBefore)
        expect(scope.paymentInFlight.current).toBe(false)
      }
    }
  })
})

// --- T4 ----------------------------------------------------------------------

const PRICE_CHANGED =
  "Product price or fulfillment details changed. Review the updated listing before ordering."

describe("T4 the price changed since the cart", () => {
  for (const flow of ["pay now", "order first"] as const) {
    it(`${flow}: stops before anything is captured or sent and asks to review the listing`, async () => {
      const { scope, events, cart, publisher } = render({
        items: [cartItem(poster)],
        listings: [posterRepriced],
      })

      await (flow === "pay now"
        ? payCheckoutNow(scope)
        : placeCheckoutOrder(scope))

      expect(events.errors.at(-1)).toBe(PRICE_CHANGED)
      expect(events.shippingRefreshes).toBe(1)
      expect(cart!.captured).toHaveLength(0)
      expect(publisher.calls).toHaveLength(0)
      expect(attempts()).toEqual([])
      expect(events.steps.at(-1)).toBe("payment")
      expect(scope.paymentInFlight.current).toBe(false)
    })
  }

  it("a zap out armed for another total is refused before the cart is captured", async () => {
    const { scope, events, cart, publisher } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
    })
    const armed: HudZapAuthorization = {
      merchantPubkey: MERCHANT,
      purchaseId: scope.selectedPurchase!.id,
      buyerPubkey: BUYER,
      cartFingerprint: getCartCommerceFingerprint(scope.checkoutItems),
      totalMsats: 90_000,
      createdAt: Date.now(),
    }

    await payCheckoutNow(scope, armed)

    expect(events.errors.at(-1)).toBe(
      "Cart or payment details changed after zap out was armed. Review checkout before paying."
    )
    expect(cart!.captured).toHaveLength(0)
    expect(publisher.calls).toHaveLength(0)
  })
})

// --- T5 ----------------------------------------------------------------------

describe("T5 stock gone at checkout", () => {
  for (const flow of ["pay now", "order first"] as const) {
    it(`${flow}: a sold-out read stops the order; an unanswered read stops it too`, async () => {
      const soldOut = render({
        items: [cartItem(ebook)],
        listings: [ebookSoldOut],
      })
      const unanswered = render({
        items: [cartItem(ebook)],
        refresh: async () => ({
          availability: [],
          products: [],
          decision: {
            status: "unverified",
            reason: "lookup_unavailable",
            diagnostics: [
              { productId: ebook.product.id, issue: "lookup_unavailable" },
            ] as never,
          },
        }),
      })

      for (const { scope } of [soldOut, unanswered]) {
        await (flow === "pay now"
          ? payCheckoutNow(scope)
          : placeCheckoutOrder(scope))
      }

      expect(soldOut.events.errors.at(-1)).toBe(
        "Ebook is sold out. Remove it from your cart before sending the order."
      )
      expect(unanswered.events.errors.at(-1)).toBe(
        "Product availability could not be checked because no relay responded. Check your connection and try again."
      )
      for (const { cart, publisher, scope } of [soldOut, unanswered]) {
        expect(cart!.captured).toHaveLength(0)
        expect(publisher.calls).toHaveLength(0)
        expect(scope.paymentInFlight.current).toBe(false)
      }
    })
  }
})

// --- T6 ----------------------------------------------------------------------

describe("T6 shipping does not cover the address", () => {
  it("offers neither pay now nor an invoice and says why; pay now refuses, order first sends the order marked ineligible", async () => {
    const order = () =>
      render({
        items: [cartItem(mug)],
        shippingOptions: [mugOption],
        listings: [mug],
        shipping: DE_ADDRESS,
      })
    const { eligibility } = order()
    expect(eligibility.shippingCheckoutState).toBe("country_unsupported")
    expect(eligibility.fastEligible).toBe(false)
    expect(eligibility.manualInvoiceEligible).toBe(false)
    expect(eligibility.directCheckoutEligible).toBe(false)
    expect(eligibility.firstFastUnavailableReason).toBe(
      "Merchant shipping zone does not include this country."
    )

    const payNow = order()
    await payCheckoutNow(payNow.scope)
    expect(payNow.events.errors.at(-1)).toBe(
      "Merchant shipping zone does not include this country."
    )
    expect(payNow.publisher.calls).toHaveLength(0)
    expect(payNow.events.trace).toEqual([])

    const orderFirst = order()
    await placeCheckoutOrder(orderFirst.scope)
    const lifecycle = orderFirst.publisher.calls[0]!.options.orderLifecycle!
    expect(lifecycle).toMatchObject({
      checkoutMode: "pay_later",
      shippingZoneEligibility: "ineligible",
      itemSubtotalSats: 100,
      shippingCostSats: 10,
      totalSats: 110,
    })
    expect(lifecycle.shippingAddress?.country).toBe("DE")
    const content = JSON.parse(orderFirst.publisher.calls[0]!.rumor.content)
    expect(content.shippingCostSats).toBe(10)
    expect(content.shippingCostStatus).toBe("priced")
  })
})

// --- T7 ----------------------------------------------------------------------

const SAVED_ORDER_BLOCK =
  "A saved order must be continued in Orders before creating another order."

describe("T7 an interrupted checkout found on reload", () => {
  it("finds the accepted order for this purchase, owned by this buyer and not by another account; both flows refuse to send another", async () => {
    const trace: Trace = []
    const interruptedCart: BuyerOrderCart = {
      items: [cartItem(notebook)],
      capturePurchase: async (purchaseId) => ({
        purchaseId,
        reviewFingerprint: "reviewed",
        allocations: [],
      }),
      consumePurchase: async () => {
        trace.push("consume")
        throw new Error("The tab closed.")
      },
    }
    const first = render({
      items: [cartItem(notebook)],
      listings: [notebook],
      cart: interruptedCart,
    })
    await placeCheckoutOrder(first.scope)
    const orderId = first.publisher.calls[0]!.options.orderLifecycle!.orderId
    await eventually(() => expect(trace).toEqual(["consume"]))
    const row = await saved(orderId)
    expect(row).toMatchObject({
      orderDeliveryStatus: "sent",
      checkoutRecoveryPending: true,
      paymentStatus: "not_started",
    })
    expect(attempts()).toContain(orderId)

    const purchase = first.scope.selectedPurchase
    const mine = await findCheckoutOrderRecoveryForPurchase({
      purchase,
      accountPubkey: BUYER,
      nowMs: Date.now(),
    })
    expect(mine?.order.orderId).toBe(orderId)
    expect(mine?.ownsOrder).toBe(true)
    const theirs = await findCheckoutOrderRecoveryForPurchase({
      purchase,
      accountPubkey: OTHER_BUYER,
      nowMs: Date.now(),
    })
    expect(theirs?.order.orderId).toBe(orderId)
    expect(theirs?.ownsOrder).toBe(false)

    for (const run of [payCheckoutNow, placeCheckoutOrder]) {
      const again = render({
        items: [cartItem(notebook)],
        listings: [notebook],
        recoveryBlockingMessage: SAVED_ORDER_BLOCK,
      })
      await run(again.scope)
      expect(again.events.errors).toEqual([SAVED_ORDER_BLOCK])
      expect(again.publisher.calls).toHaveLength(0)
      expect(again.events.trace).toEqual([])
    }
  })

  it("known issues 23: an order another tab saved after the screen's lookup answered still stops both flows before the purchase is captured (was: the stale all-clear let a second order go out)", async () => {
    const trace: Trace = []
    const interruptedCart: BuyerOrderCart = {
      items: [cartItem(notebook)],
      capturePurchase: async (purchaseId) => ({
        purchaseId,
        reviewFingerprint: "reviewed",
        allocations: [],
      }),
      consumePurchase: async () => {
        trace.push("consume")
        throw new Error("The tab closed.")
      },
    }
    // The other tab: its order is saved and still needs recovery.
    const other = render({
      items: [cartItem(notebook)],
      listings: [notebook],
      cart: interruptedCart,
    })
    await placeCheckoutOrder(other.scope)
    await eventually(() => expect(trace).toEqual(["consume"]))

    // This tab's screen looked before that and found nothing.
    for (const run of [payCheckoutNow, placeCheckoutOrder]) {
      const stale = render({
        items: [cartItem(notebook)],
        listings: [notebook],
        savedOrderLookup: findCheckoutOrderRecoveryForPurchase,
      })
      await run(stale.scope)
      expect(stale.events.errors.at(-1)).toBe(SAVED_ORDER_BLOCK)
      expect(stale.publisher.calls).toHaveLength(0)
      expect(stale.events.trace).not.toContain("capture")
    }
  })

  it("Triage 3: an order sent while the shipping read failed is still found for this purchase, so no second order is sent", async () => {
    const interruptedCart: BuyerOrderCart = {
      items: [cartItem(mug)],
      capturePurchase: async (purchaseId) => ({
        purchaseId,
        reviewFingerprint: "reviewed",
        allocations: [],
      }),
      consumePurchase: async () => {
        throw new Error("The tab closed.")
      },
    }
    const first = render({
      items: [cartItem(mug)],
      listings: [mug],
      shippingOptions: [mugOption],
      shipping: US_ADDRESS,
      cart: interruptedCart,
    })
    first.scope.deps!.getShippingOptionsByCoordinates = async () => {
      throw new Error("No relay answered the shipping read.")
    }

    await placeCheckoutOrder(first.scope)

    // Order first falls back to manual shipping: the saved order carries no
    // shipping option, while the cart line still names the listing's option.
    const lifecycle = first.publisher.calls[0]!.options.orderLifecycle!
    expect(lifecycle.items.map((item) => item.shippingOptionId)).toEqual([
      undefined,
    ])
    const purchase = first.scope.selectedPurchase!
    expect(purchase.items.map((item) => item.shippingOptionId)).toEqual([
      mugOption.id,
    ])
    await eventually(async () => {
      expect(await saved(lifecycle.orderId)).toMatchObject({
        orderDeliveryStatus: "sent",
        checkoutRecoveryPending: true,
      })
    })

    const found = await findCheckoutOrderRecoveryForPurchase({
      purchase,
      accountPubkey: BUYER,
      nowMs: Date.now(),
    })
    expect(found?.order.orderId).toBe(lifecycle.orderId)
    expect(found?.ownsOrder).toBe(true)
  })

  it("when the order was staged but no relay answered, the buyer is sent to it and the attempt and guest key are kept", async () => {
    const trace: Trace = []
    const publisher = orderPublisher(trace, "write_started")
    const { scope, events, cart } = render({
      items: [cartItem(journal)],
      listings: [journal],
      guest: true,
      shipping: { email: "guest@example.com" },
      publisher,
    })

    await payCheckoutNow(scope)

    const orderId = publisher.calls[0]!.options.orderLifecycle!.orderId
    expect(events.errors).toEqual([
      null,
      "Order delivery was not confirmed. The staged order remains fenced for exact recovery; do not create another order.",
    ])
    expect(events.navigations).toEqual([
      {
        options: {
          to: "/orders",
          search: { order: orderId, counterparty: MERCHANT },
          replace: true,
        },
        locked: true,
      },
    ])
    expect(attempts()).toContain(orderId)
    expect(getSessionGuestOrderSigningIdentity(orderId)).not.toBeNull()
    expect((await saved(orderId))?.orderDeliveryStatus).toBe("pending")
    expect(cart!.consumed).toHaveLength(0)
    expect(scope.paymentInFlight.current).toBe(false)
  })

  it("known issues 16: when the session changes once the cart was consumed, the marker is cleared all the same, so it never points at a purchase that left the cart (was pinned: the marker was put back)", async () => {
    let consumed = false
    const trace: Trace = []
    const cart: BuyerOrderCart = {
      items: [cartItem(ebook)],
      capturePurchase: async (purchaseId) => ({
        purchaseId,
        reviewFingerprint: "reviewed",
        allocations: [],
      }),
      consumePurchase: async () => {
        trace.push("consume")
        consumed = true
      },
    }
    const { scope, publisher } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
      cart,
      // The buyer session is current until the purchase is consumed.
      session: () => !consumed,
    })

    await placeCheckoutOrder(scope)
    const orderId = publisher.calls[0]!.options.orderLifecycle!.orderId
    await eventually(async () => {
      expect((await saved(orderId))?.checkoutRecoveryPending).toBe(false)
    })
    expect(trace).toEqual(["consume"])
    expect(attempts()).not.toContain(orderId)
    // The same lines put in the cart again are a new purchase: this order
    // does not block it, and Orders would not consume it.
    const found = await findCheckoutOrderRecoveryForPurchase({
      purchase: scope.selectedPurchase,
      accountPubkey: BUYER,
      nowMs: Date.now(),
    })
    expect(found?.order.orderId).not.toBe(orderId)
  })
})

// --- T8 ----------------------------------------------------------------------

describe("T8 checkout flows and the armed zap out", () => {
  it("pay now only, merchant without a Lightning address: checkout is blocked with the reason, and order first does nothing", async () => {
    const { scope, eligibility, events, publisher } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
      merchantLud16: undefined,
      orderFirstOffered: false,
    })
    const { checkoutFlowBlockingMessage, autoZapInputsResolving } =
      deriveCheckoutAutoZapState({
        authPending: false,
        wallets: { loading: false },
        wallet: scope.wallet,
        merchantTrust: scope.merchantTrust,
        lnurlProbing: false,
        isGuestCheckout: false,
        lnurlPayAvailable: false,
        lnurlAllowsNostr: false,
        selectedZapMode: "private_checkout",
        shippingOptionsIsFetching: false,
        shippingCheckoutState: eligibility.shippingCheckoutState,
        checkoutAvailability: { isChecking: false },
        pricingRefreshState: "ready",
        orderFirstOffered: false,
        directCheckoutEligible: eligibility.directCheckoutEligible,
        pricingOnlyFastCheckoutBlocker:
          eligibility.pricingOnlyFastCheckoutBlocker,
        firstFastUnavailableReason: eligibility.firstFastUnavailableReason,
      })
    expect(autoZapInputsResolving).toBe(false)
    expect(checkoutFlowBlockingMessage).toBe(
      "This order cannot be completed right now: payment at checkout is unavailable. Merchant has not added a Lightning Address."
    )

    await placeCheckoutOrder(scope)
    expect(publisher.calls).toHaveLength(0)
    expect(events.trace).toEqual([])
  })

  it("order first only: neither pay now nor an invoice is offered, and pay now does nothing", async () => {
    const wallet = render({
      items: [cartItem(ebook)],
      listings: [ebook],
      payNowOffered: false,
    })
    const manual = render({
      items: [cartItem(ebook)],
      listings: [ebook],
      payNowOffered: false,
      target: MANUAL,
    })
    expect(wallet.eligibility.fastEligible).toBe(false)
    expect(manual.eligibility.manualInvoiceEligible).toBe(false)
    expect(
      render({ items: [cartItem(ebook)], listings: [ebook] }).eligibility
        .fastEligible
    ).toBe(true)

    await payCheckoutNow(wallet.scope)
    expect(wallet.publisher.calls).toHaveLength(0)
    expect(wallet.events.trace).toEqual([])
  })

  it("an armed zap out is handed over once, and expires after 30 seconds", () => {
    const items = [cartItem(ebook)]
    const purchaseId = groupCartPurchases(items)[0]!.id
    const createdAt = Date.now()
    const armed: HudZapAuthorization = {
      merchantPubkey: MERCHANT,
      purchaseId,
      buyerPubkey: BUYER,
      cartFingerprint: getCartCommerceFingerprint(items),
      totalMsats: 100_000,
      createdAt,
    }
    armHudZapIntent(armed)

    expect(consumeHudZapIntent(MERCHANT, purchaseId, createdAt)).toEqual(armed)
    expect(consumeHudZapIntent(MERCHANT, purchaseId, createdAt)).toBeNull()
    const input = {
      merchantPubkey: MERCHANT,
      purchaseId,
      buyerPubkey: BUYER,
      items,
      totalMsats: 100_000,
    }
    expect(
      getHudZapAuthorizationRejection(armed, {
        ...input,
        nowMs: createdAt + 1_000,
      })
    ).toBeNull()
    expect(
      getHudZapAuthorizationRejection(armed, {
        ...input,
        nowMs: createdAt + 30_001,
      })
    ).toBe("expired")
  })
})

describe("known issues 18: pay now's pointer to order first follows the flows the app offers", () => {
  /** What pay now says when `change` stops it; nothing is sent. */
  async function said(
    orderFirstOffered: boolean,
    change: Partial<CheckoutScope>
  ): Promise<string | null | undefined> {
    const { scope, events, publisher } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
      orderFirstOffered,
    })
    await payCheckoutNow({ ...scope, ...change })
    expect(publisher.calls).toHaveLength(0)
    return events.errors.at(-1)
  }

  it("both flows: unchanged; pay now only: a blocked order says it cannot be paid at checkout, and a wait says nothing more (was: 'You can still send the order first.' from core in both, removed only by the screen matching its wording)", async () => {
    const stale = { selectedPaymentTargetIsStale: true }
    const unconfirmed = {
      merchantTrust: { profileEvidenceState: "unavailable" as const },
    }
    expect(await said(true, stale)).toBe(
      "The previously selected wallet is unavailable. Choose another payment target before zap out. You can still send the order first."
    )
    expect(await said(false, stale)).toBe(
      "The previously selected wallet is unavailable. Choose another payment target before zap out."
    )
    expect(await said(true, unconfirmed)).toBe(
      "The merchant payment profile could not be confirmed from relays. You can still send the order first."
    )
    expect(await said(false, unconfirmed)).toBe(
      "The merchant payment profile could not be confirmed from relays. This order cannot be paid at checkout until that changes."
    )
  })

  it("one renderer for the screen's messages and core's", () => {
    const reason = "Shipping needs coordination with the merchant."
    const wait = "Choose another payment target before zap out."
    expect(
      [true, false].map((orderFirstOffered) => [
        checkoutMessageText(
          { text: reason, fallback: "blocked" },
          orderFirstOffered
        ),
        checkoutMessageText(
          { text: wait, fallback: "meanwhile" },
          orderFirstOffered
        ),
        checkoutMessageText({ text: wait, fallback: null }, orderFirstOffered),
      ])
    ).toEqual([
      [
        `${reason} You can still send the order first.`,
        `${wait} You can still send the order first.`,
        wait,
      ],
      [
        `${reason} This order cannot be paid at checkout until that changes.`,
        wait,
        wait,
      ],
    ])
  })
})

describe("known issues 28: the two pay-now guards no scenario pinned (status review)", () => {
  it("PINNED: while product and fulfillment evidence is still being checked, pay now waits: nothing is read, captured or sent, and it says why", async () => {
    const { scope, events, publisher, cart, profiles } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
    })

    await payCheckoutNow({ ...scope, checkoutEvidenceIsChecking: true })

    expect(events.errors).toEqual([
      `Wait while ${config.app.name} checks current product and fulfillment evidence.`,
    ])
    expect(events.steps).toEqual([])
    expect(events.trace).toEqual([])
    expect(profiles.reads).toHaveLength(0)
    expect(cart!.captured).toHaveLength(0)
    expect(publisher.calls).toHaveLength(0)
    expect(scope.paymentInFlight.current).toBe(false)
  })

  for (const orderFirstOffered of [true, false]) {
    it(`PINNED: the fresh profile read finds no Lightning address: pay now stops before anything is captured or sent (order first ${orderFirstOffered ? "offered" : "not offered"})`, async () => {
      const { scope, events, publisher, cart, profiles } = render({
        items: [cartItem(ebook)],
        listings: [ebook],
        profileLud16: "",
        orderFirstOffered,
      })
      // The screen rendered an address from its earlier profile read.
      expect(scope.merchantLud16).toBe(RENDERED_LUD16)

      await payCheckoutNow(scope)

      expect(profiles.reads).toEqual([
        { pubkeys: [MERCHANT], accountPubkey: BUYER },
      ])
      expect(events.errors).toEqual([
        null,
        checkoutMessageText(
          {
            text: "The merchant's current profile does not include a Lightning address.",
            fallback: "blocked",
          },
          orderFirstOffered
        ),
      ])
      expect(events.trace).toEqual(["profile"])
      expect(events.lnurlReads).toEqual([])
      expect(cart!.captured).toHaveLength(0)
      expect(publisher.calls).toHaveLength(0)
      expect(events.runs).toHaveLength(0)
      expect(scope.paymentInFlight.current).toBe(false)
    })
  }
})

// --- T9 ----------------------------------------------------------------------

/** What the screen shows when an attempt stopped after the order was staged. */
const RECOVERY_MESSAGE =
  "Order delivery was not confirmed. The staged order remains fenced for exact recovery; do not create another order."
/** The relay limit the scenarios below run with, instead of 60 seconds. */
const RELAY_LIMIT_MS = 20
const never = <T>() => new Promise<T>(() => {})
const ORDER_RELAY = "wss://relay.conduit.market"

/** The exact delivery core stages for an order: a signed wrap and its relay plan. */
function preparedDelivery(
  rumorId: string
): Parameters<typeof stageOrderRelayDelivery>[0]["prepared"] {
  return {
    rumorId,
    signedRecipientWrap: finalizeEvent(
      {
        kind: 1059,
        created_at: Math.floor(Date.now() / 1000),
        tags: [["p", MERCHANT]],
        content: "sealed order",
      },
      generateSecretKey()
    ),
    route: "declared_inbox",
    routingAuthority: {
      kind: 10_050,
      eventId: "a".repeat(64),
      eventCreatedAt: 1_800_000_000,
      pubkey: MERCHANT,
      relayUrls: [ORDER_RELAY],
    },
    relayPlan: [{ relayUrl: ORDER_RELAY, source: "declared" }],
  }
}

/**
 * The order publish when the relay never answers. Core's order of steps:
 * remember the attempt, stage the exact wrap through the staging function it
 * was given (checkout's gate) or the real one, then write to the relay.
 * `before_staging` waits for `release()` before staging; it skips core's
 * session check, so only the gate can refuse. `after_staging` stages, then
 * the relay write never answers.
 */
function hangingPublisher(stopAt: "before_staging" | "after_staging") {
  const calls: PublishCall[] = []
  let release!: () => void
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  const outcome = { stageError: null as unknown }
  const publish = (async (rumor, merchantPubkey, buyer, options = {}) => {
    const buyerPubkey = typeof buyer === "string" ? buyer : buyer.pubkey
    prepareBuyerRumor(rumor, buyerPubkey)
    calls.push({
      rumor: structuredClone(rumor),
      merchantPubkey,
      buyerPubkey,
      options,
    })
    if (stopAt === "before_staging") await released
    const lifecycle = options.orderLifecycle!
    rememberCheckoutOrderAttempt(lifecycle.orderId)
    try {
      await (options.stageOrderRelayDeliveryFn ?? stageOrderRelayDelivery)({
        lifecycle,
        leaseOwner: "checkout-lease",
        prepared: preparedDelivery(rumor.id),
      })
    } catch (error) {
      outcome.stageError = error
      throw error
    }
    return never()
  }) as Publish
  // It never reaches acceptance, so it never starts the post-acceptance work.
  return { publish, calls, release, outcome, postAcceptanceStarts: 0 }
}

describe("T9 every press ends: a message, Orders, or a send that says so (paid-run finding 2)", () => {
  it("each check that used to return silently now says why, and nothing is sent", async () => {
    const gone =
      "This purchase is no longer in your cart. Go back to the cart and try again."
    const notReady =
      "Your signer is not ready. Reconnect it, then try again. Nothing was sent."
    const cases: Array<
      [typeof placeCheckoutOrder, Partial<CheckoutScope>, string]
    > = [
      [placeCheckoutOrder, { checkoutItems: [] }, gone],
      [payCheckoutNow, { selectedPurchase: undefined }, gone],
      [
        placeCheckoutOrder,
        { signedBuyerPubkey: null },
        "Connect your signer to send this order. Nothing was sent.",
      ],
      [placeCheckoutOrder, { signer: null }, notReady],
      [payCheckoutNow, { signer: null }, notReady],
    ]
    for (const [press, change, message] of cases) {
      const { scope, events, publisher, cart } = render({
        items: [cartItem(ebook)],
        listings: [ebook],
      })
      await press({ ...scope, ...change })
      expect(events.errors).toEqual([message])
      expect(events.steps).toEqual([])
      expect(publisher.calls).toHaveLength(0)
      expect(cart!.captured).toHaveLength(0)
    }

    // Still silent only while a send is running: the buttons say "Sending order…".
    const running = render({ items: [cartItem(ebook)], listings: [ebook] })
    running.scope.paymentInFlight.current = true
    await placeCheckoutOrder(running.scope)
    await payCheckoutNow(running.scope)
    expect(running.events.errors).toEqual([])
    expect(running.publisher.calls).toHaveLength(0)
  })

  it("a stock read or a merchant profile read that never answers ends with the relay message; no order exists", async () => {
    const stock = render({
      items: [cartItem(ebook)],
      listings: [ebook],
      refresh: never,
    })
    stock.scope.deps = { ...stock.scope.deps, relayTimeoutMs: RELAY_LIMIT_MS }
    await placeCheckoutOrder(stock.scope)
    expect(stock.events.errors).toEqual([null, CHECKOUT_RELAY_TIMEOUT_MESSAGE])
    expect(stock.events.steps).toEqual(["sending", "signing", "payment"])
    expect(stock.publisher.calls).toHaveLength(0)
    expect(stock.cart!.captured).toHaveLength(0)
    expect(stock.scope.paymentInFlight.current).toBe(false)

    const profile = render({ items: [cartItem(ebook)], listings: [ebook] })
    profile.scope.deps = {
      ...profile.scope.deps,
      getProfiles: never,
      relayTimeoutMs: RELAY_LIMIT_MS,
    }
    await payCheckoutNow(profile.scope)
    expect(profile.events.errors).toEqual([
      null,
      CHECKOUT_RELAY_TIMEOUT_MESSAGE,
    ])
    expect(profile.events.steps).toEqual(["sending", "payment"])
    expect(profile.publisher.calls).toHaveLength(0)
    expect(profile.events.runs).toHaveLength(0)
    expect(profile.scope.paymentInFlight.current).toBe(false)
  })

  it("an inbox setup that never answers is best effort: past the limit the order is still sent", async () => {
    const { scope, events, publisher } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
    })
    scope.deps = { ...scope.deps, relayTimeoutMs: RELAY_LIMIT_MS }
    scope.ensureBuyerPrivateInbox = never

    await placeCheckoutOrder(scope)

    expect(events.errors).toEqual([null])
    expect(publisher.calls).toHaveLength(1)
    expect(events.navigations).toHaveLength(1)
  })

  it("an order publish that never answers before staging: the relay message, and that order can never be staged or sent later", async () => {
    const publisher = hangingPublisher("before_staging")
    const { scope, events, cart } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
      publisher,
    })
    scope.deps = { ...scope.deps, relayTimeoutMs: RELAY_LIMIT_MS }

    await placeCheckoutOrder(scope)

    const orderId = publisher.calls[0]!.options.orderLifecycle!.orderId
    expect(events.errors).toEqual([null, CHECKOUT_RELAY_TIMEOUT_MESSAGE])
    expect(events.steps).toEqual(["sending", "signing", "sending", "payment"])
    expect(events.navigations).toHaveLength(0)
    expect(cart!.consumed).toHaveLength(0)
    expect(scope.paymentInFlight.current).toBe(false)

    // The abandoned publish wakes up: its session check now fails, and the
    // gate refuses to stage, so no relay ever gets this order.
    expect(publisher.calls[0]!.options.shouldContinue!()).toBe(false)
    publisher.release()
    await eventually(() => {
      expect(publisher.outcome.stageError).toBeInstanceOf(Error)
    })
    expect((publisher.outcome.stageError as Error).message).toBe(
      CHECKOUT_RELAY_TIMEOUT_MESSAGE
    )
    expect(await saved(orderId)).toBeUndefined()
    expect(attempts()).not.toContain(orderId)
  })

  it("a signer that never approves the order is inside the same limit: the message names the signer as well as the relay", async () => {
    // Core signs the order inside the publish, before staging, so a signer
    // that never answers stops the publish where this publisher waits.
    for (const press of [placeCheckoutOrder, payCheckoutNow]) {
      const publisher = hangingPublisher("before_staging")
      const { scope, events } = render({
        items: [cartItem(ebook)],
        listings: [ebook],
        publisher,
      })
      scope.deps = { ...scope.deps, relayTimeoutMs: RELAY_LIMIT_MS }

      await press(scope)

      expect(events.errors).toEqual([
        null,
        "Your signer or the relay didn't answer in time; the order was not sent. Try again.",
      ])
      expect(publisher.calls).toHaveLength(1)
      expect(events.navigations).toHaveLength(0)
      publisher.release()
    }
  })

  it("an order publish that staged the order and then never answers: the recovery message and Orders, never a fresh retry", async () => {
    for (const [press, listing] of [
      [placeCheckoutOrder, ebook],
      [payCheckoutNow, notebook],
    ] as const) {
      const publisher = hangingPublisher("after_staging")
      const { scope, events, cart } = render({
        items: [cartItem(listing)],
        listings: [listing],
        publisher,
      })
      scope.deps = { ...scope.deps, relayTimeoutMs: RELAY_LIMIT_MS }

      await press(scope)

      const orderId = publisher.calls[0]!.options.orderLifecycle!.orderId
      expect(events.errors).toEqual([null, RECOVERY_MESSAGE])
      expect(events.navigations).toEqual([
        {
          options: {
            to: "/orders",
            search: { order: orderId, counterparty: MERCHANT },
            replace: true,
          },
          locked: true,
        },
      ])
      expect(publisher.calls).toHaveLength(1)
      expect(events.runs).toHaveLength(0)
      expect(cart!.consumed).toHaveLength(0)
      expect(scope.paymentInFlight.current).toBe(false)
      // The staged order stays fenced: the checkout's recovery check finds it
      // for this purchase, so another order is refused.
      expect(attempts()).toContain(orderId)
      expect(await saved(orderId)).toMatchObject({
        orderDeliveryStatus: "pending",
        checkoutRecoveryPending: true,
      })
      const found = await findCheckoutOrderRecoveryForPurchase({
        purchase: scope.selectedPurchase,
        accountPubkey: BUYER,
        nowMs: Date.now(),
      })
      expect(found?.order.orderId).toBe(orderId)
      expect(found?.ownsOrder).toBe(true)
      // The relay write may still finish: the session check stays as it was.
      expect(publisher.calls[0]!.options.shouldContinue!()).toBe(true)
    }
  })

  it("the limit passes while the order is being staged: checkout waits for the local staging, then takes the recovery path", async () => {
    let stagingDone = false
    const slowStage = (async () => {
      await new Promise((resolve) => setTimeout(resolve, 5 * RELAY_LIMIT_MS))
      stagingDone = true
      return {} as Awaited<ReturnType<typeof stageOrderRelayDelivery>>
    }) as typeof stageOrderRelayDelivery
    const stagingStarted = publishOrderWithinRelayTimeLimit(
      async (gate) => {
        await gate.stageOrderRelayDeliveryFn(
          {} as Parameters<typeof stageOrderRelayDelivery>[0]
        )
        return never()
      },
      {
        shouldContinue: () => true,
        timeoutMs: RELAY_LIMIT_MS,
        forgetAttempt: () => {},
        stage: slowStage,
      }
    )

    const error = await stagingStarted.catch((caught: unknown) => caught)
    expect(stagingDone).toBe(true)
    expect(error).toBeInstanceOf(BuyerOrderPublishError)
    expect(shouldPreserveCheckoutOrderAttempt(error)).toBe(true)
  })

  it("known issues 5: a relay that accepts the order after the limit: the buyer's own copy and the companion notice start then (were never started)", async () => {
    const relayAccepts = gate()
    let postAcceptanceStarts = 0
    const published = publishOrderWithinRelayTimeLimit(
      async (limitGate) => {
        await limitGate.stageOrderRelayDeliveryFn(
          {} as Parameters<typeof stageOrderRelayDelivery>[0]
        )
        await relayAccepts.opened
        return {
          buyerSelfCopyError: null,
          localCacheError: null,
          deliveryRoute: "declared_inbox",
          companionNotification: Promise.resolve("sent"),
          startPostAcceptanceWork: async () => {
            postAcceptanceStarts += 1
            return {
              buyerSelfCopyError: null,
              localCacheError: null,
              companionNotification: "sent",
            }
          },
        }
      },
      {
        shouldContinue: () => true,
        timeoutMs: RELAY_LIMIT_MS,
        forgetAttempt: () => {},
        stage: (async () =>
          ({}) as Awaited<
            ReturnType<typeof stageOrderRelayDelivery>
          >) as typeof stageOrderRelayDelivery,
      }
    )

    const error = await published.catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(BuyerOrderPublishError)
    expect(postAcceptanceStarts).toBe(0)

    relayAccepts.open()
    await eventually(() => expect(postAcceptanceStarts).toBe(1))
  })
})

// --- T10 ---------------------------------------------------------------------

/** The recovery actions the Orders screen offers for a saved order right now. */
async function ordersRecoveryFlags(orderId: string) {
  const lifecycle = await saved(orderId)
  const flags = deriveBuyerOrderActions({
    vm: buildOrderViewModel({ orderId, merchantPubkey: MERCHANT, lifecycle }),
    lifecycle,
    conversationMessages: undefined,
    checkoutHandOffRunning: isCheckoutHandOffRunning(orderId),
  })
  return {
    marker: lifecycle?.checkoutRecoveryPending,
    finish: flags.showFinishAcceptedOrderRecovery,
    continuePayment: flags.showContinueAcceptedCheckout,
  }
}

/** A promise and the function that settles it. */
function gate() {
  let open!: () => void
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { opened, open }
}

describe("T10 the hand-off to Orders (2026-11-25 paid-run finding)", () => {
  it("pay later: while checkout consumes the cart and clears its marker, Orders offers no recovery; once done, none is needed", async () => {
    const consume = gate()
    const { cart: recording } = recordingCart([cartItem(mug)], [])
    const { scope, publisher } = render({
      items: [cartItem(mug)],
      shippingOptions: [mugOption],
      listings: [mug],
      shipping: US_ADDRESS,
      cart: {
        ...recording,
        consumePurchase: async (claim) => {
          await consume.opened
          await recording.consumePurchase(claim)
        },
      },
    })

    await placeCheckoutOrder(scope)
    const orderId = publisher.calls[0]!.options.orderLifecycle!.orderId

    // Orders opens on the order while checkout is still handing it over.
    expect(isCheckoutHandOffRunning(orderId)).toBe(true)
    expect(await ordersRecoveryFlags(orderId)).toEqual({
      marker: true,
      finish: false,
      continuePayment: false,
    })

    consume.open()
    await eventually(() =>
      expect(isCheckoutHandOffRunning(orderId)).toBe(false)
    )
    expect(await ordersRecoveryFlags(orderId)).toEqual({
      marker: false,
      finish: false,
      continuePayment: false,
    })
  })

  it("when the hand-off fails, the marker stays and Orders offers to finish saving the order", async () => {
    const { scope, publisher } = render({
      items: [cartItem(mug)],
      shippingOptions: [mugOption],
      listings: [mug],
      shipping: US_ADDRESS,
      cart: {
        items: [cartItem(mug)],
        capturePurchase: async (purchaseId) => ({
          purchaseId,
          reviewFingerprint: "reviewed",
          allocations: [],
        }),
        consumePurchase: async () => {
          throw new Error("The cart could not be saved.")
        },
      },
    })

    await placeCheckoutOrder(scope)
    const orderId = publisher.calls[0]!.options.orderLifecycle!.orderId

    await eventually(() =>
      expect(isCheckoutHandOffRunning(orderId)).toBe(false)
    )
    expect(await ordersRecoveryFlags(orderId)).toEqual({
      marker: true,
      finish: true,
      continuePayment: false,
    })
  })

  it("pay now: while the payment starts, Orders offers no Continue payment; a payment that never started offers it after", async () => {
    const payment = gate()
    const { scope, publisher } = render({
      items: [cartItem(ebook)],
      listings: [ebook],
      runOrderPayment: async () => {
        await payment.opened
        return undefined as never
      },
    })

    await payCheckoutNow(scope)
    const orderId = publisher.calls[0]!.options.orderLifecycle!.orderId

    expect(isCheckoutHandOffRunning(orderId)).toBe(true)
    expect(await ordersRecoveryFlags(orderId)).toEqual({
      marker: true,
      finish: false,
      continuePayment: false,
    })

    // This fake payment never asked for an invoice: no progress, so the
    // checkout leaves the marker and Orders offers to continue the payment.
    payment.open()
    await eventually(() =>
      expect(isCheckoutHandOffRunning(orderId)).toBe(false)
    )
    expect(await ordersRecoveryFlags(orderId)).toEqual({
      marker: true,
      finish: false,
      continuePayment: true,
    })
  })
})
