// The seller's selected order as the Orders screen rendered it, handed to the
// fulfilment workflow: its fences, its device stores, the screen updates the
// workflow makes, and dependency overrides for tests.
import type { CommerceProductRecord } from "../../../protocol/catalog/product-selection"
import type { MerchantConversationSummary } from "../../../protocol/orders/order-conversation-summary"
import type {
  MerchantOrderView,
  StockDeliveryState,
} from "../../../protocol/orders/merchant-order-view"
import type { OrderSchema } from "../../../protocol/orders/order-schema"
import type { PricingRateInput } from "../../../protocol/pricing"
import {
  PendingProductStockDeliveryStore,
  ProductStockDecisionStore,
} from "../../../platform-web/storage/product-stock-store"
import type {
  getCachedMerchantStorefront,
  getProductsByIds,
} from "../../catalog/commerce"
import {
  createDefaultMerchantInvoiceModule,
  type MerchantInvoiceModule,
} from "../merchant-invoice"
import type {
  deliverQueuedProductListings,
  ensureSignedProductListingsQueued,
} from "../merchant-listing-delivery"
import type { publishMerchantOrderMessage } from "../merchant-order-publish"
import type { confirmMerchantPayment } from "../order-payment-release"
import type { signAndPublishProductWriteBundle } from "../product-publishing"
import type { resumeMerchantOrderAcceptancePublication as resumeAcceptedOrderPublication } from "./acceptance-publication"

export type MerchantOrderAuthority = {
  accountPubkey: string
  authGeneration: number
}

/** One set per Orders screen mount; the stock stores share one in-memory fallback per storage. */
export interface MerchantFulfilmentStores {
  decisions: ProductStockDecisionStore
  pending: PendingProductStockDeliveryStore
  invoices: MerchantInvoiceModule
}

/** This device's saved stock decisions, as the Orders screen's store reads them. */
export function createMerchantStockDecisionStore(): ProductStockDecisionStore {
  return new ProductStockDecisionStore()
}

export function createMerchantFulfilmentStores(): MerchantFulfilmentStores {
  return {
    decisions: createMerchantStockDecisionStore(),
    pending: new PendingProductStockDeliveryStore(),
    invoices: createDefaultMerchantInvoiceModule(),
  }
}

export type StockDeliveryUpdate =
  | StockDeliveryState
  | null
  | ((current: StockDeliveryState | null) => StockDeliveryState | null)

/** The merchant's selected order as the screen rendered it, its fences and screen updates. */
export interface MerchantOrderScope {
  merchantPubkey: string | null
  authenticatedPubkey: string | null
  captureFreshOrderAuthority(): MerchantOrderAuthority
  isCurrentOrderAction(authority: MerchantOrderAuthority): boolean
  isCurrentOrderAccount(ownerPubkey: string): boolean
  selected: MerchantConversationSummary | null
  selectedOrder: OrderSchema | null
  /** The order view as rendered. */
  view: MerchantOrderView
  /** The order products the screen loaded for every listed order. */
  orderProducts: readonly CommerceProductRecord[]
  /** The merchant's current rate, for checking fiat-priced order quotes. */
  pricingRate?: PricingRateInput
  sessionStockDecisionKeys: ReadonlySet<string>
  /** The one lock object shared by the locked order actions. */
  lock: { current: boolean }
  stores: MerchantFulfilmentStores
  setInventoryNotice(message: string): void
  setStockDelivery(update: StockDeliveryUpdate): void
  updateSessionStockDecisionKeys(
    update: (current: Set<string>) => Set<string>
  ): void
  flash(message: string): void
  refreshAcceptedInventory(
    merchantPubkey: string,
    orderId: string
  ): Promise<void>
  refreshStockJournal(merchantPubkey: string, orderId: string): Promise<void>
  refreshProducts(): Promise<void>
  deps?: MerchantFulfilmentDependencies
}

/** Overrides for tests; each one replaces the call of the same name. */
export type MerchantFulfilmentDependencies = Partial<{
  publishMerchantOrderMessage: typeof publishMerchantOrderMessage
  getProductsByIds: typeof getProductsByIds
  resumeAcceptedOrderPublication: typeof resumeAcceptedOrderPublication
  confirmMerchantPayment: typeof confirmMerchantPayment
  getCachedMerchantStorefront: typeof getCachedMerchantStorefront
  signAndPublishProductWriteBundle: typeof signAndPublishProductWriteBundle
  ensureSignedProductListingsQueued: typeof ensureSignedProductListingsQueued
  deliverQueuedProductListings: typeof deliverQueuedProductListings
}>
