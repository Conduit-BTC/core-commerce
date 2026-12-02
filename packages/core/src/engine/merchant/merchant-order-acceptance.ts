import {
  merchantAcceptanceStore,
  protectMerchantAcceptanceHistory,
  sealMerchantAcceptanceEvidence,
} from "../../platform-web/storage-dexie/merchant-acceptance-privacy"
import { verifySignedEventBatches } from "../../platform-web/relay/relay-reader"
import { merchantOrderAcceptanceBindings } from "../../protocol/orders/merchant-order-acceptance-bindings"
import {
  isInventoryPublicationPending,
  matchesMerchantOrderAcceptance,
} from "../../protocol/orders/merchant-order-acceptance"
import type { MerchantInventoryAcceptedOrder } from "../../db"
import type { MerchantInventoryProduct } from "../../protocol/catalog"
import {
  normalizeCurrencyIdentity,
  type PricingRateInput,
} from "../../protocol/pricing"
import {
  getOrderItemPriceBindingError,
  getOrderSubtotalBindingError,
  type OrderPriceBindingPolicy,
} from "../../protocol/orders/order-price-binding"
import { config } from "../../config"
import { checkFirstUseMerchantInventoryProduct } from "./merchant-inventory-recovery"
import {
  orderSchema,
  type OrderSchema,
} from "../../protocol/orders/order-schema"
import type { ProductSchema } from "../../protocol/catalog/product-schema"
import type { CommerceProductRecord } from "../../protocol/catalog/product-selection"
import type { ProductStockDecision } from "../../protocol/catalog/product-stock"
import { parseProductEvent } from "../../protocol/catalog/product-event"
import { getAccountSigner } from "../account/session-signer"
import { getProductsByIds } from "../catalog/commerce"
import { withMerchantStockLock } from "./product-stock"
import { waitForVisibleDocument } from "../../platform-web/signers/interactive-signer"
import {
  compareReplaceableEventFrontiers,
  isValidSignedPublicNostrEvent,
  type SignedPublicNostrEvent,
} from "../../protocol/kernel"
import {
  acceptMerchantInventoryOrder,
  moveMerchantInventoryOrderStock,
  resumeMerchantInventoryPublication,
  type MerchantInventoryOrderItem,
  type MerchantInventoryPriorStockAdjustment,
} from "../../platform-web/storage-dexie/merchant-inventory"
import {
  bulkGetMerchantInventoryProductRows,
  getMerchantInventoryAcceptedOrderRowForOrder,
  getOwnMerchantInventoryAcceptedOrderRow,
  withDefaultDatabase,
} from "../../platform-web/storage-dexie/merchant-inventory-default-database"
import {
  loadCachedProductTombstoneRowsByMerchantPubkey,
  productDeletionEvidenceKey,
} from "../../platform-web/storage-dexie/product-tombstone-repository"

export interface MerchantOrderAcceptanceSession {
  merchantPubkey: string
  authenticatedPubkey: string | null
  shouldContinue: () => boolean
}
function assertSession(input: MerchantOrderAcceptanceSession) {
  if (
    input.authenticatedPubkey !== input.merchantPubkey ||
    !input.shouldContinue()
  )
    throw new Error("Reconnect the merchant account before changing inventory.")
}

/** NIP-09 exact-event and addressable deletion rules for one signed revision. */
function isProductRevisionDeleted(
  coordinate: string,
  revision: SignedPublicNostrEvent,
  deletion: SignedPublicNostrEvent
): boolean {
  const first = coordinate.indexOf(":")
  const second = coordinate.indexOf(":", first + 1)
  if (first < 1 || second < 0) return false
  const authorPubkey = coordinate.slice(first + 1, second).toLowerCase()
  const normalized = `${coordinate.slice(0, first)}:${authorPubkey}:${coordinate.slice(second + 1)}`
  if (
    deletion.kind !== 5 ||
    // A deletion read back from storage is a new object, so it is checked by
    // its signature, not by whether this session has seen the object before.
    !isValidSignedPublicNostrEvent(deletion) ||
    deletion.pubkey.toLowerCase() !== authorPubkey
  )
    return false
  return deletion.tags.some((tag) => {
    if (tag[0] === "e")
      return tag[1]?.toLowerCase() === revision.id.toLowerCase()
    if (tag[0] !== "a" || !tag[1]) return false
    const value = tag[1].trim()
    const a = value.indexOf(":")
    const b = value.indexOf(":", a + 1)
    return (
      a >= 1 &&
      b >= 0 &&
      `${value.slice(0, a)}:${value.slice(a + 1, b).toLowerCase()}:${value.slice(b + 1)}` ===
        normalized &&
      deletion.created_at >= revision.created_at
    )
  })
}

/** Resume immutable public projections. Delivery never decides whether the sale happened. */
export async function resumeMerchantOrderAcceptancePublication(
  input: MerchantOrderAcceptanceSession & {
    publishProduct: (
      event: SignedPublicNostrEvent
    ) => Promise<boolean | "superseded">
  }
) {
  assertSession(input)
  return withDefaultDatabase(resumeMerchantInventoryPublication, {
    merchantPubkey: input.merchantPubkey,
    sign: async (draft) => {
      assertSession(input)
      const signer = getAccountSigner()
      if (!signer || (await signer.getPublicKey()) !== input.merchantPubkey)
        throw new Error("Merchant signer is unavailable.")
      await waitForVisibleDocument()
      assertSession(input)
      return signer.signEvent(draft)
    },
    publish: async (event) => {
      assertSession(input)
      return input.publishProduct(event)
    },
  })
}

export async function readMerchantAcceptedOrder(input: {
  merchantPubkey: string
  orderId: string
  order: OrderSchema | null
}): Promise<MerchantInventoryAcceptedOrder | undefined> {
  const store = merchantAcceptanceStore(input.merchantPubkey)
  await protectMerchantAcceptanceHistory(store)
  // Another merchant's acceptance under the same order id is not this one's.
  const saved = await getOwnMerchantInventoryAcceptedOrderRow(
    input.merchantPubkey,
    input.orderId
  )
  store.assertCurrent()
  if (!saved) return undefined
  if (
    !input.order ||
    input.order.merchantPubkey !== input.merchantPubkey ||
    input.order.id !== input.orderId ||
    !matchesMerchantOrderAcceptance(saved, input.order)
  )
    throw new Error("Order ID has conflicting accepted terms.")
  return saved
}

/** Whether a listing revision the accepted order's stock left is still undelivered. */
export async function hasUnpublishedAcceptedInventory(
  accepted: Pick<MerchantInventoryAcceptedOrder, "items">
): Promise<boolean> {
  const products = await bulkGetMerchantInventoryProductRows(
    accepted.items.map((item) => item.productCoordinate)
  )
  return products.some((product) =>
    product?.publicationJobs.some(isInventoryPublicationPending)
  )
}

/** Cancel releases the order's accepted stock on this device; reopen reserves it again. */
export async function moveMerchantOrderStock(
  input: MerchantOrderAcceptanceSession & {
    orderId: string
    order: OrderSchema | null
    kind: "released" | "reserved"
  }
): Promise<boolean> {
  assertSession(input)
  // Another order reusing this ID must not move the accepted order's stock.
  if (!(await readMerchantAcceptedOrder(input))) return false
  return withDefaultDatabase(moveMerchantInventoryOrderStock, {
    merchantPubkey: input.merchantPubkey,
    orderId: input.orderId,
    kind: input.kind,
    assertCurrent: () => assertSession(input),
  })
}

/** Input order is not evidence precedence; validate the signed coordinate itself. */
function strongestObservedProduct(
  products: readonly ProductSchema[],
  coordinate: string
): SignedPublicNostrEvent | undefined {
  let strongest: SignedPublicNostrEvent | undefined
  for (const product of products) {
    const event = product.signedProductEvent
    if (
      !event ||
      event.kind !== 30402 ||
      `${event.kind}:${event.pubkey}:${event.tags.find((tag) => tag[0] === "d")?.[1]}` !==
        coordinate ||
      !isValidSignedPublicNostrEvent(event)
    )
      continue
    if (
      !strongest ||
      compareReplaceableEventFrontiers(
        { createdAt: event.created_at, eventId: event.id },
        { createdAt: strongest.created_at, eventId: strongest.id }
      ) > 0
    )
      strongest = event
  }
  return strongest
}

/**
 * The seller's price checks as its store settings set them: the fiat
 * underpayment tolerance and the maximum rate age.
 */
export function getMerchantPriceBindingPolicy(): OrderPriceBindingPolicy {
  return {
    underpaymentTolerancePercent: config.checkout.underpaymentTolerancePercent,
    rateMaxAgeMs: config.pricing.rateMaxAgeMs,
  }
}

/** Local acceptance uses committed inventory and known evidence, without a mandatory relay read. */
export async function acceptMerchantOrder(
  input: MerchantOrderAcceptanceSession & {
    order: OrderSchema
    products: readonly ProductSchema[]
    priorStockAdjustments?: readonly MerchantInventoryPriorStockAdjustment[]
    /** Required to check the sats quote of fiat-priced lines. */
    pricingRate?: PricingRateInput
    /** The merchant chose to accept the buyer's price below the listing. */
    buyerQuoteAccepted?: boolean
  }
) {
  assertSession(input)
  const order = orderSchema.parse(input.order)
  if (order.merchantPubkey !== input.merchantPubkey)
    throw new Error("Order belongs to another merchant.")
  const store = merchantAcceptanceStore(input.merchantPubkey)
  await protectMerchantAcceptanceHistory(store)
  assertSession(input)
  const { identityBinding, termsBinding } =
    merchantOrderAcceptanceBindings(order)
  const previous = await getMerchantInventoryAcceptedOrderRowForOrder(order)
  if (previous) {
    assertSession(input)
    store.assertCurrent()
    if (!matchesMerchantOrderAcceptance(previous, order))
      throw new Error("Order ID has conflicting accepted terms.")
    return { replayed: true, order: previous }
  }
  const subtotalError = getOrderSubtotalBindingError(order)
  if (subtotalError) throw new Error(subtotalError)
  // The checks read each product row once (here) and the tombstones once (at
  // first use). The stock transaction reads both again and refuses a changed
  // terms baseline or deletion evidence stored meanwhile.
  const coordinates = [...new Set(order.items.map((item) => item.productId))]
  const committedRows = new Map(
    (await bulkGetMerchantInventoryProductRows(coordinates)).map(
      (row, index) => [coordinates[index]!, row]
    )
  )
  let tombstones:
    | Awaited<ReturnType<typeof loadCachedProductTombstoneRowsByMerchantPubkey>>
    | undefined
  const items: MerchantInventoryOrderItem[] = []
  // Rows first use creates; the acceptance transaction adds them, so a
  // refused acceptance keeps none.
  const firstUseProducts: MerchantInventoryProduct[] = []
  for (const item of order.items) {
    const committed = committedRows.get(item.productId)
    const observed = strongestObservedProduct(input.products, item.productId)
    if (
      committed &&
      observed &&
      isValidSignedPublicNostrEvent(observed) &&
      compareReplaceableEventFrontiers(
        { createdAt: observed.created_at, eventId: observed.id },
        {
          createdAt: committed.signedProductEvent.created_at,
          eventId: committed.signedProductEvent.id,
        }
      ) > 0 &&
      !committed.publicationJobs.some(
        (job) => job.signedEvent?.id === observed.id
      )
    )
      throw new Error(
        "A newer independent product revision needs inventory reconciliation."
      )
    tombstones ??= await loadCachedProductTombstoneRowsByMerchantPubkey(
      input.merchantPubkey
    )
    const source = committed?.signedProductEvent ?? observed
    if (!source || !isValidSignedPublicNostrEvent(source))
      throw new Error("Load the signed product before accepting this order.")
    if (
      tombstones.some(
        (entry) =>
          entry.signedEvent &&
          isProductRevisionDeleted(item.productId, source, entry.signedEvent)
      )
    )
      throw new Error("Known deletion evidence blocks this product.")
    const productTermsEventId = committed?.sourceProductEvent.id ?? source.id
    const product = parseProductEvent(
      (await verifySignedEventBatches([source]))[0]!
    )
    if (
      product.pubkey !== input.merchantPubkey ||
      product.type === "variable" ||
      product.visibility !== "public"
    )
      throw new Error("The product is not currently sellable.")
    if (
      item.sourcePrice &&
      normalizeCurrencyIdentity(item.sourcePrice.currency) !==
        normalizeCurrencyIdentity(item.sourcePrice.normalizedCurrency)
    )
      throw new Error(
        "Order source currency does not match its normalized currency."
      )
    // The buyer's quote is honored only at or above the signed listing price,
    // unless the merchant explicitly accepts it; it is never repriced.
    const priceBindingError = getOrderItemPriceBindingError(
      item,
      product,
      input.pricingRate ?? null,
      getMerchantPriceBindingPolicy(),
      { buyerQuoteAccepted: input.buyerQuoteAccepted }
    )
    if (priceBindingError) throw new Error(priceBindingError)
    if (!committed) {
      const firstUse = await checkFirstUseMerchantInventoryProduct({
        productCoordinate: product.id,
        merchantPubkey: input.merchantPubkey,
        signedProductEvent: source,
        authenticatedPubkey: input.authenticatedPubkey,
        shouldContinue: input.shouldContinue,
      })
      if (firstUse.state === "unsafe_conflict")
        throw new Error(
          "Known inventory evidence needs reconciliation before accepting this product."
        )
      committedRows.set(item.productId, firstUse.product)
      firstUseProducts.push(firstUse.product)
    }
    items.push({
      productCoordinate: item.productId,
      method: "ordinary",
      quantity: item.quantity,
      admission: {
        kind: "validated-ordinary-product",
        productEventId: source.id,
        productTermsEventId,
      },
    })
  }
  const sealed = await sealMerchantAcceptanceEvidence(
    store,
    order.id,
    JSON.stringify(order)
  )
  assertSession(input)
  return withDefaultDatabase(acceptMerchantInventoryOrder, {
    orderId: order.id,
    merchantPubkey: input.merchantPubkey,
    identityBinding,
    termsBinding,
    ...sealed,
    assertCurrent: () => {
      assertSession(input)
      store.assertCurrent()
    },
    items,
    priorStockAdjustments: input.priorStockAdjustments,
    deletionEvidence: productDeletionEvidenceKey(tombstones ?? []),
    firstUseProducts,
  })
}

/** Reads listings by coordinate; `getProductsByIds` and its test overrides fit. */
type ReadProducts = (
  productIds: string[],
  options: NonNullable<Parameters<typeof getProductsByIds>[1]>
) => Promise<{ data: readonly CommerceProductRecord[] }>

/**
 * Accept the order on this device, as Accept order, Confirm payment and the
 * automatic payment check do: a product with no inventory row here is read
 * again for its freshest listing, the stock decisions saved for the order
 * count, and acceptance runs under the stock lock.
 */
export async function acceptMerchantOrderOnDevice(
  input: MerchantOrderAcceptanceSession & {
    order: OrderSchema
    /** The order's listings already read. */
    orderProducts: readonly CommerceProductRecord[]
    pricingRate?: PricingRateInput
    decisions: {
      getPersisted(
        merchantPubkey: string,
        orderId: string,
        productAddressId: string
      ): ProductStockDecision | null
    }
    buyerQuoteAccepted?: boolean
    getProductsByIds?: ReadProducts
  }
) {
  const { merchantPubkey: pubkey, authenticatedPubkey, order } = input
  const productIds = [...new Set(order.items.map((item) => item.productId))]
  const inventory = await bulkGetMerchantInventoryProductRows(productIds)
  const unresolved = productIds.filter((_, index) => !inventory[index])
  const resolved = unresolved.length
    ? await (input.getProductsByIds ?? getProductsByIds)(unresolved, {
        includeMarketHidden: true,
        accountPubkey: pubkey,
        authenticatedPubkey,
        shouldContinue: input.shouldContinue,
      })
    : null
  return withMerchantStockLock(pubkey, () => {
    const priorStockAdjustments = productIds.flatMap((productCoordinate) => {
      const decision = input.decisions.getPersisted(
        pubkey,
        order.id,
        productCoordinate
      )
      if (!decision || decision.kind === "declined") return []
      if (!decision.adjustment)
        throw new Error("The saved order stock decision needs review.")
      return [
        {
          productCoordinate,
          quantity: decision.adjustment.quantity,
          shortfall: decision.adjustment.shortfall,
          targetMode: decision.adjustment.targetMode,
        },
      ]
    })
    return acceptMerchantOrder({
      merchantPubkey: pubkey,
      authenticatedPubkey,
      shouldContinue: input.shouldContinue,
      order,
      products: [...input.orderProducts, ...(resolved?.data ?? [])].map(
        (record) => record.product
      ),
      priorStockAdjustments,
      pricingRate: input.pricingRate,
      buyerQuoteAccepted: input.buyerQuoteAccepted,
    })
  })
}
