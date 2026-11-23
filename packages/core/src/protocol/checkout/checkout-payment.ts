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
import {
  buildAnonZapCheckoutContent,
  type AuthorizedAnonZapPricing,
} from "./anon-zap-checkout"
import type { AnonZapRequestDraft, SignedAnonZapRequest } from "./anon-zap"
import {
  getShippingDestinationEligibility,
  resolveCartShippingCost,
  type ResolvedCartShippingCostStatus,
  type ResolvedCartShippingCostSummary,
  type ShippingDestinationEligibility,
} from "../shipping/shipping-option"
import { allocateShippingPolicyCosts } from "../shipping/shipping-policy-pricing"
import type { OrderLifecycle } from "./model"
import type { Product } from "../catalog/model"
import type { CartItem } from "../cart/cart-model"

export const CHECKOUT_QUOTE_MAX_AGE_MS = DEFAULT_PRICING_RATE_MAX_AGE_MS

export type CheckoutZapVisibility = "public_zap" | "private_checkout"

export type CheckoutZapMode =
  "anonymous_public_zap" | "public_zap_as_shopper" | "private_checkout"

export type CheckoutPublicZapSigner = "anon" | "shopper"

export type CheckoutPaymentStage =
  | "checking_order_delivery"
  | "requesting_invoice"
  | "paying_invoice"
  | "sending_receipt"
  | "checking_receipt"

export type CheckoutPricingItem = {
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

export type CheckoutShippingCostStatus = ResolvedCartShippingCostStatus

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

export type FreshCartProductPricingBinding =
  | { status: "ok"; items: CartItem[] }
  | {
      status: "error"
      code: "product_missing" | "merchant_mismatch" | "pricing_mismatch"
      productId: string
      reason: string
    }

function sourcePriceMatches(
  stored: CartItem["sourcePrice"],
  current: Product["sourcePrice"]
): boolean {
  if (!stored || !current) return stored === current
  return (
    stored.amount === current.amount &&
    stored.currency === current.currency &&
    stored.normalizedCurrency === current.normalizedCurrency
  )
}

/**
 * Bind consequential checkout pricing to the freshly fetched exact signed
 * product revision. A cart price is a local snapshot, never independent price
 * authority. Exact comparison catches stale storage and coordinated tampering;
 * rebuilding the returned items prevents downstream pricing from reading the
 * untrusted outer cart fields after the check.
 */
export function bindCartItemsToFreshProductPricing(
  items: readonly CartItem[],
  freshProducts: readonly Product[]
): FreshCartProductPricingBinding {
  const productsByCoordinate = new Map(
    freshProducts.map((product) => [product.id, product])
  )

  const boundItems: CartItem[] = []
  for (const item of items) {
    const product = productsByCoordinate.get(item.productId)
    if (!product) {
      return {
        status: "error",
        code: "product_missing",
        productId: item.productId,
        reason:
          "Current signed product pricing could not be verified. Return to the catalog and add the item again.",
      }
    }
    if (product.pubkey !== item.merchantPubkey) {
      return {
        status: "error",
        code: "merchant_mismatch",
        productId: item.productId,
        reason:
          "The product merchant no longer matches this cart line. Remove the item and review the signed listing again.",
      }
    }
    if (product.priceEvidenceMalformed) {
      return {
        status: "error",
        code: "pricing_mismatch",
        productId: item.productId,
        reason:
          "The signed listing contains conflicting product price evidence. Return to the catalog and wait for the merchant to publish one canonical price.",
      }
    }
    if (
      product.price !== item.price ||
      product.currency !== item.currency ||
      product.priceSats !== item.priceSats ||
      !sourcePriceMatches(item.sourcePrice, product.sourcePrice)
    ) {
      return {
        status: "error",
        code: "pricing_mismatch",
        productId: item.productId,
        reason:
          "The signed product price changed or does not match this cart snapshot. Return to the catalog and add the item again.",
      }
    }

    boundItems.push({
      ...item,
      price: product.price,
      currency: product.currency,
      priceSats: product.priceSats,
      sourcePrice: product.sourcePrice ? { ...product.sourcePrice } : undefined,
      shippingWeightGrams: product.shippingWeightGrams,
      shippingWeightAllowanceGrams: product.shippingWeightAllowanceGrams,
      shippingHandling: product.shippingHandling
        ? { ...product.shippingHandling }
        : undefined,
      productEventId: product.sourceEventId,
      signedProductEvent: product.signedProductEvent,
      productUpdatedAt: product.updatedAt,
    })
  }

  return { status: "ok", items: boundItems }
}

function isQuoteObject(
  rateInput: PricingRateInput
): rateInput is BtcUsdRateQuote {
  return !!rateInput && typeof rateInput === "object"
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

export function buildCheckoutPricingIntent(
  items: CartItem[],
  rateInput: PricingRateInput,
  nowMs = Date.now()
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

      if (
        !isPricingRateQuoteFresh(rateInput, nowMs, CHECKOUT_QUOTE_MAX_AGE_MS)
      ) {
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

      if (
        !isPricingRateQuoteFresh(rateInput, nowMs, CHECKOUT_QUOTE_MAX_AGE_MS)
      ) {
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

export function applyAuthorizedAnonZapPricing(
  local: Extract<CheckoutPricingIntent, { status: "ok" }>,
  authorized: AuthorizedAnonZapPricing
): Extract<CheckoutPricingIntent, { status: "ok" }> {
  const lines = new Map(
    authorized.items.map((item) => [item.productAddress, item])
  )
  if (lines.size !== local.items.length) {
    throw new Error("Authorized zap pricing does not match the current cart.")
  }

  const items = local.items.map((item) => {
    const line = lines.get(item.productId)
    if (
      !line ||
      line.quantity !== item.quantity ||
      line.format !== item.format ||
      line.shippingOptionId !== item.shippingOptionId
    ) {
      throw new Error("Authorized zap pricing does not match the current cart.")
    }
    lines.delete(item.productId)
    return {
      ...item,
      priceAtPurchase: line.unitPriceSats,
      shippingCostSats: line.unitShippingSats,
      shippingOptionId: line.shippingOptionId,
      shippingOptionDTag: getShippingOptionDTag(line.shippingOptionId),
      shippingCountries: line.shippingCountryRules.map((rule) => rule.code),
      shippingCountryRules: line.shippingCountryRules.map((rule) => ({
        ...rule,
        name: rule.code,
        restrictTo: [...rule.restrictTo],
        exclude: [...rule.exclude],
      })),
    }
  })
  if (lines.size > 0) {
    throw new Error("Authorized zap pricing does not match the current cart.")
  }

  return {
    status: "ok",
    itemSubtotalSats: authorized.itemSubtotalSats,
    totalSats: authorized.totalSats,
    totalMsats: authorized.totalMsats,
    items,
    shippingCost: {
      ...local.shippingCost,
      totalSats: authorized.shippingCostSats,
    },
    quote: authorized.quote,
    approximate: !!authorized.quote,
  }
}

function getShippingOptionDTag(
  shippingOptionId: string | undefined
): string | undefined {
  if (!shippingOptionId) return undefined
  const parts = shippingOptionId.split(":")
  return parts.length >= 3 ? parts.slice(2).join(":") : undefined
}

function shippingCountryRulesMatch(
  stored: OrderLifecycle["items"][number]["shippingCountryRules"],
  authorized: AuthorizedAnonZapPricing["items"][number]["shippingCountryRules"]
): boolean {
  if (!stored) return authorized.length === 0
  return JSON.stringify(stored) === JSON.stringify(authorized)
}

export function getAuthorizedAnonZapDestinationEligibility(
  destination: { country: string; postalCode: string },
  authorized: AuthorizedAnonZapPricing
): ShippingDestinationEligibility {
  const results = authorized.items
    .filter((item) => item.format === "physical")
    .map((item) =>
      getShippingDestinationEligibility(destination, [
        {
          eventId: item.shippingOptionId ?? item.productAddress,
          id: item.shippingOptionId ?? item.productAddress,
          pubkey: item.productAddress.split(":")[1] ?? "",
          dTag: item.shippingOptionId ?? item.productAddress,
          title: "Signed listing shipping",
          currency: "SATS",
          price: item.unitShippingSats,
          countries: item.shippingCountryRules.map((rule) => rule.code),
          countryRules: item.shippingCountryRules.map((rule) => ({
            ...rule,
            name: rule.code,
          })),
          service: "standard",
          createdAt: 0,
          launchUnsupportedTags: [],
        },
      ])
    )

  if (results.length === 0) return { eligible: true }
  if (
    results.some(
      (result) =>
        result.eligible === false && result.reason === "country_unsupported"
    )
  ) {
    return { eligible: false, reason: "country_unsupported" }
  }
  if (
    results.some(
      (result) =>
        result.eligible === false && result.reason === "postal_restricted"
    )
  ) {
    return { eligible: false, reason: "postal_restricted" }
  }
  if (results.some((result) => result.eligible === null)) {
    return { eligible: null, reason: "unknown" }
  }
  return { eligible: true }
}

export function doesAuthorizedAnonZapPricingMatchOrder(
  lifecycle: Pick<
    OrderLifecycle,
    | "items"
    | "itemSubtotalSats"
    | "shippingCostSats"
    | "totalSats"
    | "totalMsats"
  >,
  authorized: AuthorizedAnonZapPricing
): boolean {
  if (
    authorized.itemSubtotalSats !== lifecycle.itemSubtotalSats ||
    authorized.shippingCostSats !== lifecycle.shippingCostSats ||
    authorized.totalSats !== lifecycle.totalSats ||
    authorized.totalMsats !== lifecycle.totalMsats ||
    authorized.items.length !== lifecycle.items.length
  ) {
    return false
  }

  const lines = new Map(
    authorized.items.map((item) => [item.productAddress, item])
  )
  if (lines.size !== lifecycle.items.length) return false

  for (const item of lifecycle.items) {
    const line = lines.get(item.productId)
    const format = item.format ?? "physical"
    if (
      !line ||
      line.quantity !== item.quantity ||
      line.format !== format ||
      line.unitPriceSats !== item.priceAtPurchase ||
      item.currency !== "SATS" ||
      typeof item.shippingCostSats !== "number" ||
      line.unitShippingSats !== item.shippingCostSats ||
      line.shippingOptionId !== item.shippingOptionId ||
      getShippingOptionDTag(line.shippingOptionId) !==
        item.shippingOptionDTag ||
      !shippingCountryRulesMatch(
        item.shippingCountryRules,
        line.shippingCountryRules
      )
    ) {
      return false
    }
    lines.delete(item.productId)
  }

  return lines.size === 0
}

export function hasAuthorizedAnonZapPricingChanged(
  local: Extract<CheckoutPricingIntent, { status: "ok" }>,
  authorized: Extract<CheckoutPricingIntent, { status: "ok" }>
): boolean {
  if (
    local.itemSubtotalSats !== authorized.itemSubtotalSats ||
    local.shippingCost.totalSats !== authorized.shippingCost.totalSats ||
    local.totalSats !== authorized.totalSats ||
    local.items.length !== authorized.items.length
  ) {
    return true
  }

  return local.items.some((item, index) => {
    const authorizedItem = authorized.items[index]
    return (
      !authorizedItem ||
      item.productId !== authorizedItem.productId ||
      item.format !== authorizedItem.format ||
      item.quantity !== authorizedItem.quantity ||
      item.priceAtPurchase !== authorizedItem.priceAtPurchase ||
      (item.shippingCostSats ?? 0) !== (authorizedItem.shippingCostSats ?? 0) ||
      item.shippingOptionId !== authorizedItem.shippingOptionId
    )
  })
}

export function buildDefaultZapContent(params: {
  items: CartItem[]
  merchantName?: string
  mode?: CheckoutZapMode
}): string {
  const itemCount = params.items.reduce((sum, item) => sum + item.quantity, 0)
  return buildAnonZapCheckoutContent(itemCount)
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
