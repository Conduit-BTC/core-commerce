import {
  DEFAULT_PRICING_RATE_MAX_AGE_MS,
  getPriceSats,
  getShippingCostSats,
  isBtcLikeCurrency,
  isMsatsLikeCurrency,
  isPricingRateQuoteFresh,
  isSatsLikeCurrency,
  isSupportedCommercePriceCurrency,
  normalizeCommercePrice,
  type BtcUsdRateQuote,
  type PricingRateInput,
  type SourcePriceQuote,
} from "../pricing"
import { buildAnonZapCheckoutContent } from "./anon-zap-checkout"
import type { AnonZapRequestDraft, SignedAnonZapRequest } from "./anon-zap"
import {
  resolveCartShippingCost,
  type ResolvedCartShippingCostSummary,
} from "../shipping/shipping-option"
import { allocateShippingPolicyCosts } from "../shipping/shipping-policy-pricing"
import type { CartItem } from "../cart/cart-model"

/**
 * How old a rate quote may be for a new sats price, by default. Apps pass
 * their store setting (`pricing.rateMaxAgeMs`); the seller's price checks
 * take theirs.
 */
export const CHECKOUT_QUOTE_MAX_AGE_MS = DEFAULT_PRICING_RATE_MAX_AGE_MS

export type CheckoutZapVisibility = "public_zap" | "private_checkout"

export type CheckoutZapMode =
  "anonymous_public_zap" | "public_zap_as_shopper" | "private_checkout"

type CheckoutPublicZapSigner = "anon" | "shopper"

export type CheckoutPaymentStage =
  | "checking_order_delivery"
  | "requesting_invoice"
  | "paying_invoice"
  | "sending_receipt"
  | "checking_receipt"

type CheckoutPricingItem = {
  productId: string
  familyProductId?: string
  selectedSpecifications?: CartItem["selectedSpecifications"]
  title?: string
  format: "physical" | "digital"
  quantity: number
  priceAtPurchase: number
  currency: "SATS"
  shippingCostSats?: number
  shippingPolicyQuote?: CartItem["shippingPolicyQuote"]
  shippingAllocatedCostSats?: number
  sourceShippingCost?: SourcePriceQuote
  shippingOptionId?: string
  shippingOptionDTag?: string
  shippingCountries?: string[]
  shippingCountryRules?: CartItem["shippingCountryRules"]
  sourcePrice?: SourcePriceQuote
  fulfillment?: CartItem["fulfillment"]
}

export type CheckoutShippingCostSummary = ResolvedCartShippingCostSummary

export type CheckoutPricingIntent =
  | {
      status: "ok"
      itemSubtotalSats: number
      totalSats: number
      totalMsats: number
      items: CheckoutPricingItem[]
      shippingCost: CheckoutShippingCostSummary
      quote?: {
        rate: number
        fetchedAt: number
        source: BtcUsdRateQuote["source"]
        fiatSource?: BtcUsdRateQuote["fiatSource"]
        fiatSources?: BtcUsdRateQuote["fiatSources"]
        fiatUsdRates?: BtcUsdRateQuote["fiatUsdRates"]
      }
      approximate: boolean
    }
  | {
      status: "error"
      reason: string
      code: "unpriced_items" | "stale_quote" | "invalid_total"
    }

function isQuoteObject(
  rateInput: PricingRateInput
): rateInput is BtcUsdRateQuote {
  return !!rateInput && typeof rateInput === "object"
}

/** The moment a price built on this rate quote turns stale; null if never. */
export function getCheckoutQuoteStaleAt(
  rateInput: PricingRateInput,
  maxAgeMs = CHECKOUT_QUOTE_MAX_AGE_MS
): number | null {
  return isQuoteObject(rateInput) &&
    rateInput.source !== "env" &&
    Number.isFinite(rateInput.fetchedAt)
    ? rateInput.fetchedAt + maxAgeMs + 1
    : null
}

function itemNeedsFreshQuote(item: CartItem, approximate: boolean): boolean {
  const sourceCurrency = item.sourcePrice?.normalizedCurrency ?? item.currency
  return (
    approximate &&
    !isSatsLikeCurrency(sourceCurrency) &&
    !isMsatsLikeCurrency(sourceCurrency) &&
    !isBtcLikeCurrency(sourceCurrency)
  )
}

function shippingCostNeedsFreshQuote(
  item: CartItem,
  approximate: boolean
): boolean {
  const sourceCurrency =
    item.shippingPolicyQuote?.currency ??
    item.sourceShippingCost?.normalizedCurrency
  return (
    approximate &&
    (item.shippingPolicyQuote
      ? item.shippingPolicyQuote.pricingRate != null
      : !!sourceCurrency &&
        !isSatsLikeCurrency(sourceCurrency) &&
        !isMsatsLikeCurrency(sourceCurrency) &&
        !isBtcLikeCurrency(sourceCurrency))
  )
}

function getKnownShippingCostSats(
  item: CartItem,
  rateInput: PricingRateInput = null
): { sats: number; approximate: boolean } | null {
  return getShippingCostSats(item, rateInput)
}

function isCheckoutShippingCostResolvable(item: CartItem): boolean {
  return (
    item.format === "digital" ||
    (item.canonicalShippingResolved === true &&
      !!item.shippingOptionId &&
      (!!item.shippingPolicyQuote ||
        (item.shippingCountryRules?.length ?? 0) > 0))
  )
}

function getCheckoutShippingResolvableItem(item: CartItem): CartItem {
  return isCheckoutShippingCostResolvable(item)
    ? item
    : {
        ...item,
        shippingCostSats: undefined,
        sourceShippingCost: undefined,
      }
}

function getCheckoutShippingResolvableItems(items: CartItem[]): CartItem[] {
  return items.map(getCheckoutShippingResolvableItem)
}

export function getCheckoutShippingCost(
  items: CartItem[],
  rateInput: PricingRateInput = null
): CheckoutShippingCostSummary {
  return resolveCartShippingCost(
    getCheckoutShippingResolvableItems(allocateShippingPolicyCosts(items)),
    rateInput
  )
}

/**
 * The sats price of a new purchase. A fiat amount needs a rate quote no
 * older than `maxAgeMs` (the app's `pricing.rateMaxAgeMs`).
 */
export function buildCheckoutPricingIntent(
  items: CartItem[],
  rateInput: PricingRateInput,
  nowMs = Date.now(),
  maxAgeMs = CHECKOUT_QUOTE_MAX_AGE_MS
): CheckoutPricingIntent {
  // This constructs a new purchase, not a replay of an existing signed order.
  // Retained table allocations must not turn a retired currency into new support.
  const unsupportedShipping = getCheckoutShippingResolvableItems(items).some(
    (item) => {
      const quote = item.shippingPolicyQuote
      const currencies = [
        item.sourceShippingCost?.currency,
        item.sourceShippingCost?.normalizedCurrency,
        quote?.currency,
        ...(quote?.items.flatMap((quotedItem) => [
          quotedItem.currency,
          ...("shippingHandling" in quotedItem && quotedItem.shippingHandling
            ? [
                quotedItem.shippingHandling.currency,
                quotedItem.shippingHandling.normalizedCurrency,
              ]
            : []),
        ]) ?? []),
      ]
      return currencies.some(
        (currency) =>
          currency !== undefined && !isSupportedCommercePriceCurrency(currency)
      )
    }
  )
  if (unsupportedShipping) {
    return {
      status: "error",
      code: "unpriced_items",
      reason: "Shipping currency is not supported for new commerce.",
    }
  }
  items = allocateShippingPolicyCosts(items)
  const pricedItems: CheckoutPricingItem[] = []
  let itemSubtotalSats = 0
  let needsFreshQuote = false

  for (const item of items) {
    const priced = getPriceSats(item, rateInput)
    if (!priced) {
      return {
        status: "error",
        code: "unpriced_items",
        reason:
          "One or more items cannot be converted to sats right now. Refresh prices before ordering.",
      }
    }

    let itemSats = priced.sats
    if (itemNeedsFreshQuote(item, priced.approximate)) {
      needsFreshQuote = true
      if (!isQuoteObject(rateInput)) {
        return {
          status: "error",
          code: "stale_quote",
          reason: "Refresh price conversion before paying.",
        }
      }

      if (!isPricingRateQuoteFresh(rateInput, nowMs, maxAgeMs)) {
        return {
          status: "error",
          code: "stale_quote",
          reason: "Refresh price conversion before paying.",
        }
      }

      const source = item.sourcePrice ?? {
        amount: item.price,
        currency: item.currency,
        normalizedCurrency: item.currency.trim().toUpperCase(),
      }
      const normalized = normalizeCommercePrice(
        source.amount,
        source.normalizedCurrency,
        rateInput
      )
      if (normalized.status !== "ok") {
        return {
          status: "error",
          code: "unpriced_items",
          reason:
            "One or more items cannot be converted to sats right now. Refresh prices before ordering.",
        }
      }
      itemSats = normalized.sats
    }

    const shippingItem = getCheckoutShippingResolvableItem(item)
    const shippingSats = shippingItem.shippingPolicyQuote
      ? typeof shippingItem.shippingAllocatedCostSats === "number"
        ? {
            sats: 0,
            approximate: shippingItem.shippingPolicyQuote.pricingRate != null,
          }
        : null
      : getKnownShippingCostSats(shippingItem, rateInput)
    if (
      !shippingSats &&
      (shippingItem.sourceShippingCost || shippingItem.shippingPolicyQuote)
    ) {
      return {
        status: "error",
        code: "unpriced_items",
        reason:
          "One or more items cannot be converted to sats right now. Refresh prices before ordering.",
      }
    }
    if (
      shippingSats &&
      shippingCostNeedsFreshQuote(shippingItem, shippingSats.approximate)
    ) {
      needsFreshQuote = true
      if (!isQuoteObject(rateInput)) {
        return {
          status: "error",
          code: "stale_quote",
          reason: "Refresh price conversion before paying.",
        }
      }

      if (!isPricingRateQuoteFresh(rateInput, nowMs, maxAgeMs)) {
        return {
          status: "error",
          code: "stale_quote",
          reason: "Refresh price conversion before paying.",
        }
      }
    }

    itemSubtotalSats += itemSats * item.quantity
    pricedItems.push({
      productId: item.productId,
      familyProductId: item.familyProductId,
      selectedSpecifications: item.selectedSpecifications?.map(
        (specification) => ({ ...specification })
      ),
      title: item.title,
      format: item.format ?? "physical",
      quantity: item.quantity,
      priceAtPurchase: itemSats,
      currency: "SATS",
      shippingCostSats: shippingSats?.sats,
      shippingPolicyQuote: shippingItem.shippingPolicyQuote,
      shippingAllocatedCostSats: shippingItem.shippingAllocatedCostSats,
      sourceShippingCost: shippingItem.sourceShippingCost,
      shippingOptionId: shippingItem.shippingOptionId,
      shippingOptionDTag: shippingItem.shippingOptionDTag,
      shippingCountries: shippingItem.shippingCountries,
      shippingCountryRules: shippingItem.shippingCountryRules,
      sourcePrice: item.sourcePrice,
      fulfillment: item.fulfillment,
    })
  }

  const shippingCost = getCheckoutShippingCost(items, rateInput)
  if (shippingCost.status === "manual") {
    // A partial table estimate is not an agreed shipping charge for an order
    // whose remaining physical items still require merchant coordination.
    for (const item of pricedItems) {
      if (!item.shippingPolicyQuote) continue
      item.shippingPolicyQuote = undefined
      item.shippingAllocatedCostSats = undefined
      item.shippingCostSats = undefined
      item.sourceShippingCost = undefined
      item.shippingOptionId = undefined
      item.shippingOptionDTag = undefined
      item.shippingCountryRules = undefined
    }
  }
  const totalSats = itemSubtotalSats + shippingCost.totalSats

  if (!Number.isSafeInteger(totalSats) || totalSats <= 0) {
    return {
      status: "error",
      code: "invalid_total",
      reason: "Order total could not be converted to sats.",
    }
  }

  return {
    status: "ok",
    itemSubtotalSats,
    totalSats,
    totalMsats: totalSats * 1000,
    items: pricedItems,
    shippingCost,
    approximate: needsFreshQuote,
    quote: isQuoteObject(rateInput)
      ? {
          rate: rateInput.rate,
          fetchedAt: rateInput.fetchedAt,
          source: rateInput.source,
          fiatSource: rateInput.fiatSource,
          ...(rateInput.fiatSources
            ? { fiatSources: { ...rateInput.fiatSources } }
            : {}),
          fiatUsdRates: rateInput.fiatUsdRates
            ? { ...rateInput.fiatUsdRates }
            : undefined,
        }
      : undefined,
  }
}

export function buildDefaultZapContent(params: {
  items: CartItem[]
  /** The shop's public origin (store setting `app.shopUrl`). */
  shopUrl?: string | null
}): string {
  const itemCount = params.items.reduce((sum, item) => sum + item.quantity, 0)
  return buildAnonZapCheckoutContent(itemCount, params.shopUrl)
}

export function isPublicZapContentEditable(
  mode: CheckoutZapMode,
  policy: "generic_only" | "custom"
): boolean {
  return mode === "public_zap_as_shopper" && policy === "custom"
}

export function sanitizePublicZapContent(content: string): string {
  return content
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 280)
}

export function getCheckoutZapVisibility(
  mode: CheckoutZapMode | CheckoutZapVisibility
): CheckoutZapVisibility {
  return mode === "private_checkout" ? "private_checkout" : "public_zap"
}

export function getCheckoutPublicZapSigner(
  mode: CheckoutZapMode | CheckoutZapVisibility
): CheckoutPublicZapSigner | null {
  if (mode === "anonymous_public_zap") return "anon"
  if (mode === "public_zap_as_shopper" || mode === "public_zap") {
    return "shopper"
  }
  return null
}

export function isCheckoutPublicZapMode(
  mode: CheckoutZapMode | CheckoutZapVisibility
): boolean {
  return getCheckoutZapVisibility(mode) === "public_zap"
}

export function getLnurlReadyForCheckoutPayment(params: {
  visibility: CheckoutZapVisibility
  lnurlPayAvailable: boolean
  lnurlAllowsNostr: boolean
}): boolean {
  return params.visibility === "public_zap"
    ? params.lnurlAllowsNostr
    : params.lnurlPayAvailable
}

export type CheckoutZapRequestDraft = AnonZapRequestDraft

export type SignedCheckoutZapRequest = SignedAnonZapRequest & {
  requestCreatedAt?: number
  lnurlCallback?: string
  lnurl?: string
  lnurlNostrPubkey?: string
  relayUrls?: string[]
}

export type CheckoutInvoiceRequestResult = {
  invoice: string
  zapRelayUrls: string[]
  zapRequestId?: string
  zapRequestCreatedAt?: number
  expectedLnurl?: string
  lnurlNostrPubkey?: string
  shouldWaitForZapReceipt: boolean
}
