// Kind-30406 shipping option rules: addresses, the option event parser, cart shipping cost, fulfilment resolution and destination eligibility.
import {
  canonicalizeShippingCost,
  getShippingCostSats,
  isSupportedCommercePriceCurrency,
  normalizeCurrencyCode,
  normalizeCurrencyIdentity,
  type CommerceShippingCostLike,
  type PricingRateInput,
} from "../pricing"
import type { ProductSchema } from "../catalog/product-schema"
import { EVENT_KINDS } from "../kernel"
import type { SignedPublicNostrEvent } from "../kernel"
import { isVerifiedNostrEvent, type VerifiedNostrEvent } from "../kernel"

import {
  SHIPPING_POLICY_EXTENSION_TAG,
  parsePrivateOrderShippingPolicyTags,
  shippingMinorUnitsToAmount,
  type ShippingPolicy,
} from "./shipping-policy-model"
import type { ShippingPolicyQuote } from "./shipping-policy-quote"

export const CONDUIT_DEFAULT_SHIPPING_OPTION_D_TAG = "conduit-default"
export const FIXED_PRODUCT_SHIPPING_D_TAG_SUFFIX = "-shipping-standard"
export const SHIPPING_OPTION_READ_BATCH_SIZE = 50

export interface ShippingDeletionFallbackStorage {
  readonly length: number
  key(index: number): string | null
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

const FIXED_STANDARD_SUPPORTED_TAGS = new Set([
  "d",
  "title",
  "price",
  "country",
  "service",
  "client",
])
const FIXED_STANDARD_PRICE_AMOUNT = /^\d+(?:\.\d+)?$/

export function getShippingOptionAddress(
  pubkey: string,
  dTag = CONDUIT_DEFAULT_SHIPPING_OPTION_D_TAG
): string {
  return `${EVENT_KINDS.SHIPPING_OPTION}:${pubkey}:${dTag}`
}

export function getProductShippingOptionDTag(productDTag: string): string {
  const normalized = productDTag.trim()
  if (!normalized) throw new Error("Product d tag is required")
  return `${normalized}${FIXED_PRODUCT_SHIPPING_D_TAG_SUFFIX}`
}

export function getProductShippingOptionAddress(
  pubkey: string,
  productDTag: string
): string {
  return getShippingOptionAddress(
    pubkey,
    getProductShippingOptionDTag(productDTag)
  )
}

export type ProductFulfillmentIntent =
  | { kind: "digital" }
  | { kind: "coordinate_after_order" }
  | { kind: "weight_table"; policyCoordinate: string; policyEventId: string }
  | {
      kind: "fixed_standard"
      amount: number
      currency: string
      countries: string[]
    }

export function compileProductFulfillmentIntent(input: {
  format: "physical" | "digital"
  shippingPricingMode: "fixed" | "coordinate_after_order"
  amount?: number
  currency: string
  destinations: readonly ShippingCountryConfig[]
}): ProductFulfillmentIntent {
  if (input.format === "digital") return { kind: "digital" }
  if (input.shippingPricingMode === "coordinate_after_order") {
    return { kind: "coordinate_after_order" }
  }

  if (
    typeof input.amount !== "number" ||
    !Number.isFinite(input.amount) ||
    input.amount < 0
  ) {
    throw new Error("Fixed shipping requires a non-negative amount")
  }

  const currency = normalizeCurrencyCode(input.currency)
  if (!currency) throw new Error("Fixed shipping currency is required")
  if (!isSupportedCommercePriceCurrency(currency)) {
    throw new Error("Fixed shipping currency is not supported for new commerce")
  }

  const countries = Array.from(
    new Set(
      input.destinations.map((destination) =>
        destination.code.trim().toUpperCase()
      )
    )
  ).sort()
  if (
    countries.length === 0 ||
    countries.some((country) => !/^[A-Z]{2}$/.test(country))
  ) {
    throw new Error(
      "Fixed shipping requires at least one valid country destination"
    )
  }
  if (
    input.destinations.some(
      (destination) =>
        destination.restrictTo.length > 0 || destination.exclude.length > 0
    )
  ) {
    throw new Error(
      "Fixed checkout supports country destinations only. Remove postal restrictions or coordinate shipping after the order."
    )
  }

  return {
    kind: "fixed_standard",
    amount: input.amount,
    currency,
    countries,
  }
}

export type ShippingOptionAddress = {
  pubkey: string
  dTag: string
  coordinate: string
}

export function parseShippingOptionAddress(
  coordinate: string
): ShippingOptionAddress | null {
  const firstColon = coordinate.indexOf(":")
  const secondColon = coordinate.indexOf(":", firstColon + 1)
  if (
    firstColon <= 0 ||
    secondColon <= firstColon + 1 ||
    coordinate.slice(0, firstColon) !== String(EVENT_KINDS.SHIPPING_OPTION)
  ) {
    return null
  }
  const pubkey = coordinate.slice(firstColon + 1, secondColon)
  const dTag = coordinate.slice(secondColon + 1)
  if (!pubkey || !dTag) return null
  return {
    pubkey,
    dTag,
    coordinate: getShippingOptionAddress(pubkey, dTag),
  }
}

export interface ShippingOptionDeletionEventDraft {
  kind: typeof EVENT_KINDS.DELETION
  content: string
  tags: string[][]
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ShippingCountryConfig {
  /** ISO-3166-1 alpha-2 country code */
  code: string
  /** Human-readable country name */
  name: string
  /** Postal code / prefix patterns that are allowed (empty = all) */
  restrictTo: string[]
  /** Postal code / prefix patterns that are excluded */
  exclude: string[]
}

export interface ShippingConfig {
  countries: ShippingCountryConfig[]
  shipsFrom?: { location: string; geohash: string } | null
}

/** Parsed representation of a kind-30406 event */
export interface ParsedShippingOption {
  eventId: string
  /** Exact validated revision selected by the authoritative coordinate read. */
  sourceEvent?: SignedPublicNostrEvent
  /** Addressable id: "30406:<pubkey>:<d>" */
  id: string
  pubkey: string
  dTag: string
  title: string
  /** ISO-4217 currency code */
  currency: string
  /** Price in smallest unit (sats for BTC, cents for USD, etc.) */
  price: number
  /** ISO-3166-1 alpha-2 country codes this option covers */
  countries: string[]
  /** Country-specific postal include/exclude rules from CND-7. */
  countryRules: ShippingCountryConfig[]
  /** Service label (e.g. "standard", "express") */
  service: string
  createdAt: number
  /** Fields outside Conduit's narrow fixed-standard launch slice. */
  launchUnsupportedTags: string[]
  shippingPolicy?: ShippingPolicy
  signedEvent?: SignedPublicNostrEvent
  readSource?: "relay" | "retained"
  readCoverage?: "complete" | "partial" | "unavailable"
  /** The option lookup hit its event budget; observed terms may be truncated. */
  optionReadSaturated?: boolean
}

/** A retained policy is display/recovery evidence, not authority for new terms.
 * Partial reads may authorize when the selected revision was observed now;
 * missing deletion coverage alone does not veto that positive evidence.
 * A capped option lookup cannot establish current terms. */
export function hasCurrentShippingPolicyEvidence(
  option: ParsedShippingOption
): boolean {
  return (
    !!option.shippingPolicy &&
    !!option.signedEvent &&
    option.readSource === "relay" &&
    option.optionReadSaturated !== true
  )
}

export type ProductFulfillmentResolutionReason =
  | "missing_reference"
  | "invalid_reference"
  | "provider_unsupported"
  | "legacy_inline"
  | "unresolved"
  | "conflicting"
  | "unsupported"
  | "currency_mismatch"
  | "stale"

export type PreparedProductFulfillment = {
  intent:
    "digital" | "coordinate_after_order" | "fixed_standard" | "weight_table"
  status: "ready" | "order_first"
  reason?: ProductFulfillmentResolutionReason
  option?: ParsedShippingOption
}

export type ResolvableProductFulfillment = Pick<
  ProductSchema,
  | "id"
  | "pubkey"
  | "format"
  | "currency"
  | "sourcePrice"
  | "shippingCostSats"
  | "sourceShippingCost"
  | "shippingOptionId"
  | "shippingOptionDTag"
  | "shippingOptionLaunchUnsupported"
  | "shippingCountries"
  | "shippingCountryRules"
  | "updatedAt"
>

export type ResolvedCartShippingCostStatus =
  "not_required" | "included" | "priced" | "manual"

export interface CartShippingCostLine extends CommerceShippingCostLike {
  productId: string
  quantity: number
  format?: "physical" | "digital"
  shippingPolicyQuote?: ShippingPolicyQuote
  shippingAllocatedCostSats?: number
}

export interface ResolvedCartShippingCostSummary {
  status: ResolvedCartShippingCostStatus
  totalSats: number
  missingProductIds: string[]
}

export function resolveCartShippingCost(
  items: CartShippingCostLine[],
  rateInput: PricingRateInput = null
): ResolvedCartShippingCostSummary {
  const physicalItems = items.filter((item) => item.format !== "digital")
  if (physicalItems.length === 0) {
    return {
      status: "not_required",
      totalSats: 0,
      missingProductIds: [],
    }
  }

  const missingProductIds: string[] = []
  let totalSats = 0

  for (const item of physicalItems) {
    if (item.shippingPolicyQuote) {
      if (
        !Number.isSafeInteger(item.shippingAllocatedCostSats) ||
        item.shippingAllocatedCostSats! < 0
      ) {
        missingProductIds.push(item.productId)
      } else {
        totalSats += item.shippingAllocatedCostSats!
      }
      continue
    }
    const shippingCost = getShippingCostSats(item, rateInput)
    if (!shippingCost) {
      missingProductIds.push(item.productId)
      continue
    }

    const quantity = Number.isFinite(item.quantity)
      ? Math.max(1, Math.floor(item.quantity))
      : 1
    totalSats += shippingCost.sats * quantity
  }

  if (missingProductIds.length > 0) {
    return {
      status: "manual",
      totalSats: 0,
      missingProductIds,
    }
  }

  return {
    status: totalSats === 0 ? "included" : "priced",
    totalSats,
    missingProductIds: [],
  }
}

// ---------------------------------------------------------------------------
// Parse
// ---------------------------------------------------------------------------

export function parseShippingOptionEvent(
  event: VerifiedNostrEvent
): ParsedShippingOption | null {
  if (
    !isVerifiedNostrEvent(event) ||
    event.kind !== EVENT_KINDS.SHIPPING_OPTION
  )
    return null
  return parseShippingOptionFieldsForPrivateOrder(event)
}

/** Internal historical terms only, after the private owner's signature check. */
export function parseShippingOptionFieldsForPrivateOrder(
  event: SignedPublicNostrEvent
): ParsedShippingOption | null {
  if (event.kind !== EVENT_KINDS.SHIPPING_OPTION) return null
  const tags = event.tags
  const hasPolicyMarker = tags.some(
    (tag) => tag[0] === SHIPPING_POLICY_EXTENSION_TAG
  )
  const shippingPolicy = hasPolicyMarker
    ? parsePrivateOrderShippingPolicyTags(event.tags)
    : undefined
  if (hasPolicyMarker && !shippingPolicy) return null

  const getUniqueTag = (name: string): readonly string[] | null => {
    const matches = tags.filter((tag) => tag[0] === name)
    return matches.length === 1 ? matches[0]! : null
  }

  const dTagEntry = getUniqueTag("d")
  const titleTag = getUniqueTag("title")
  const priceTag = getUniqueTag("price")
  const serviceTag = getUniqueTag("service")
  const clientTags = tags.filter((tag) => tag[0] === "client")
  if (
    dTagEntry?.length !== 2 ||
    titleTag?.length !== 2 ||
    (!shippingPolicy && priceTag?.length !== 3) ||
    serviceTag?.length !== 2 ||
    clientTags.length > 1 ||
    clientTags.some(
      (tag) => tag.length !== 4 || tag.slice(1).some((value) => !value.trim())
    )
  ) {
    return null
  }

  const dTag = dTagEntry[1] ?? ""
  const title = titleTag[1]?.trim() ?? ""
  const serviceValue = serviceTag[1] ?? ""
  const service = serviceValue.toLowerCase()
  if (dTag !== dTag.trim() || serviceValue !== serviceValue.trim()) return null

  // ["price", amount, currency]
  const priceAmount = priceTag?.[1] ?? ""
  const priceCurrency = shippingPolicy?.currency ?? priceTag?.[2] ?? ""
  if (!shippingPolicy && !FIXED_STANDARD_PRICE_AMOUNT.test(priceAmount))
    return null
  if (!priceCurrency || priceCurrency !== priceCurrency.trim()) return null
  // This display summary is never a fixed shipping quote. Table fulfillment
  // always prices the full signed policy for the actual shipment.
  const firstRule =
    shippingPolicy?.domestic?.rules[0] ??
    shippingPolicy?.international?.rules[0]
  const price = shippingPolicy
    ? shippingMinorUnitsToAmount(
        firstRule!.bands[0]!.priceMinor,
        shippingPolicy.currency
      )
    : Number(priceAmount)
  const currency = normalizeCurrencyCode(priceCurrency)
  if (
    !Number.isFinite(price) ||
    price < 0 ||
    (price === 0 && /[1-9]/.test(priceAmount)) ||
    !currency
  ) {
    return null
  }

  // ["country", code1, code2, ...] or repeated ["country", code]
  const countryTags = tags.filter((tag) => tag[0] === "country")
  const countryValues = countryTags.flatMap((tag) => tag.slice(1))
  if (
    countryTags.length === 0 ||
    countryTags.some((tag) => tag.length < 2) ||
    countryValues.some((country) => !/^[A-Za-z]{2}$/.test(country))
  ) {
    return null
  }
  const countries = Array.from(
    new Set(countryValues.map((country) => country.toUpperCase()))
  )

  if (
    !event.id ||
    !event.pubkey ||
    !dTag ||
    !title ||
    !service ||
    countries.length === 0 ||
    countries.some((country) => !/^[A-Z]{2}$/.test(country))
  ) {
    return null
  }

  const countryRules = countries.map((code) => ({
    code,
    name: code,
    restrictTo:
      tags
        .find((t) => t[0] === "restrict" && t[1]?.toUpperCase() === code)
        ?.slice(2)
        .filter(Boolean) ?? [],
    exclude:
      tags
        .find((t) => t[0] === "exclude" && t[1]?.toUpperCase() === code)
        ?.slice(2)
        .filter(Boolean) ?? [],
  }))

  return {
    eventId: event.id,
    id: getShippingOptionAddress(event.pubkey, dTag),
    pubkey: event.pubkey,
    dTag,
    title,
    currency,
    price,
    countries,
    countryRules,
    service,
    createdAt: (event.created_at ?? 0) * 1000,
    ...(shippingPolicy ? { shippingPolicy } : {}),
    signedEvent: event,
    launchUnsupportedTags: Array.from(
      new Set(
        tags
          .map((tag) => tag[0] ?? "")
          .filter((name) => !FIXED_STANDARD_SUPPORTED_TAGS.has(name))
      )
    ).sort(),
  }
}

export function selectLatestShippingOptions(
  events: readonly VerifiedNostrEvent[],
  deletionEvents: readonly VerifiedNostrEvent[] = []
): ParsedShippingOption[] {
  const candidatesByCoordinate = new Map<string, VerifiedNostrEvent[]>()
  for (const event of events) {
    if (!isVerifiedNostrEvent(event)) continue
    const dTag = event.tags?.find((tag) => tag[0] === "d")?.[1]?.trim()
    if (!event.pubkey || !dTag) continue
    const coordinate = getShippingOptionAddress(event.pubkey, dTag)
    const candidates = candidatesByCoordinate.get(coordinate) ?? []
    candidates.push(event)
    candidatesByCoordinate.set(coordinate, candidates)
  }

  const latest: ParsedShippingOption[] = []
  for (const [coordinate, candidates] of candidatesByCoordinate) {
    const newestCreatedAt = Math.max(
      ...candidates.map((candidate) => candidate.created_at ?? 0)
    )
    const newest = candidates.filter(
      (candidate) => (candidate.created_at ?? 0) === newestCreatedAt
    )
    // Payment terms need an unambiguous revision. A relay's NIP-01 ID
    // tie-break must not erase a known conflict in the retained frontier.
    if (new Set(newest.map((candidate) => candidate.id)).size !== 1) {
      continue
    }
    const event = [...newest].sort((a, b) => a.id.localeCompare(b.id))[0]!
    const deleted = deletionEvents.some(
      (deletion) =>
        isVerifiedNostrEvent(deletion) &&
        deletion.pubkey === event.pubkey &&
        deletion.tags.some(
          (tag) =>
            (tag[0] === "e" && tag[1] === event.id) ||
            (tag[0] === "a" &&
              tag[1] === coordinate &&
              (deletion.created_at ?? 0) >= (event.created_at ?? 0))
        )
    )
    if (deleted) continue

    const parsed = parseShippingOptionEvent(event)
    if (parsed) latest.push(parsed)
  }
  return latest
}

export interface ShippingOptionReadBatch {
  pubkey: string
  coordinates: string[]
  dTags: string[]
}

export function buildShippingOptionReadBatches(
  coordinates: readonly string[]
): ShippingOptionReadBatch[] {
  const addressesByAuthor = new Map<string, ShippingOptionAddress[]>()
  const seen = new Set<string>()
  for (const coordinate of coordinates) {
    const address = parseShippingOptionAddress(coordinate)
    if (!address || seen.has(address.coordinate)) continue
    seen.add(address.coordinate)
    const addresses = addressesByAuthor.get(address.pubkey) ?? []
    addresses.push(address)
    addressesByAuthor.set(address.pubkey, addresses)
  }

  const batches: ShippingOptionReadBatch[] = []
  for (const [pubkey, addresses] of addressesByAuthor) {
    for (
      let offset = 0;
      offset < addresses.length;
      offset += SHIPPING_OPTION_READ_BATCH_SIZE
    ) {
      const batch = addresses.slice(
        offset,
        offset + SHIPPING_OPTION_READ_BATCH_SIZE
      )
      batches.push({
        pubkey,
        coordinates: batch.map((address) => address.coordinate),
        dTags: batch.map((address) => address.dTag),
      })
    }
  }
  return batches
}

export interface ShippingOptionsDetailedResult {
  options: ParsedShippingOption[]
  coverage: "complete" | "partial" | "unavailable"
  signedEvents: SignedPublicNostrEvent[]
  deletionEvents: SignedPublicNostrEvent[]
}

export function resolveProductFulfillment(
  product: ResolvableProductFulfillment,
  shippingOptions: readonly ParsedShippingOption[]
): PreparedProductFulfillment {
  if (product.format === "digital") {
    return { intent: "digital", status: "ready" }
  }
  const hasLegacyInlineShipping =
    typeof product.sourceShippingCost?.amount === "number" ||
    typeof product.shippingCostSats === "number" ||
    (product.shippingCountries?.length ?? 0) > 0 ||
    (product.shippingCountryRules?.length ?? 0) > 0
  if (!product.shippingOptionId) {
    return hasLegacyInlineShipping
      ? {
          intent: "fixed_standard",
          status: "order_first",
          reason: "legacy_inline",
        }
      : {
          intent: "coordinate_after_order",
          status: "ready",
          reason: "missing_reference",
        }
  }

  const address = parseShippingOptionAddress(product.shippingOptionId)
  if (!address) {
    return {
      intent: "fixed_standard",
      status: "order_first",
      reason: "invalid_reference",
    }
  }
  if (address.pubkey !== product.pubkey) {
    return {
      intent: "fixed_standard",
      status: "order_first",
      reason: "provider_unsupported",
    }
  }

  if (product.shippingOptionLaunchUnsupported) {
    return {
      intent: "fixed_standard",
      status: "order_first",
      reason: "unsupported",
    }
  }

  if (address.dTag === CONDUIT_DEFAULT_SHIPPING_OPTION_D_TAG) {
    return {
      intent: "fixed_standard",
      status: "order_first",
      reason: "legacy_inline",
    }
  }

  const candidates = shippingOptions.filter(
    (option) => option.id === address.coordinate
  )
  if (candidates.length === 0) {
    return {
      intent: "fixed_standard",
      status: "order_first",
      reason: "unresolved",
    }
  }
  const newestCreatedAt = Math.max(
    ...candidates.map((candidate) => candidate.createdAt)
  )
  const newest = candidates.filter(
    (candidate) => candidate.createdAt === newestCreatedAt
  )
  if (new Set(newest.map((candidate) => candidate.eventId)).size !== 1) {
    return {
      intent: "fixed_standard",
      status: "order_first",
      reason: "conflicting",
    }
  }
  const option = newest[0]!
  if (
    option.service !== "standard" ||
    (!option.shippingPolicy && option.launchUnsupportedTags.length > 0)
  ) {
    return {
      intent: "fixed_standard",
      status: "order_first",
      reason: "unsupported",
    }
  }

  const productCurrency = normalizeCurrencyIdentity(
    product.sourcePrice?.normalizedCurrency ??
      product.sourcePrice?.currency ??
      product.currency
  )
  if (
    (!option.shippingPolicy || option.shippingPolicy.version === 1) &&
    normalizeCurrencyIdentity(option.currency) !== productCurrency
  ) {
    return {
      intent: "fixed_standard",
      status: "order_first",
      reason: "currency_mismatch",
    }
  }
  if (
    !option.shippingPolicy &&
    (!Number.isFinite(product.updatedAt) ||
      product.updatedAt <= 0 ||
      option.createdAt > product.updatedAt)
  ) {
    return {
      intent: "fixed_standard",
      status: "order_first",
      reason: "stale",
    }
  }

  return {
    intent: option.shippingPolicy ? "weight_table" : "fixed_standard",
    status: "ready",
    option,
  }
}

export function applyPreparedProductFulfillment(
  product: ProductSchema,
  prepared: PreparedProductFulfillment
): ProductSchema {
  const withoutShipping: ProductSchema = {
    ...product,
    shippingCostSats: undefined,
    sourceShippingCost: undefined,
    shippingCountries: undefined,
    shippingCountryRules: undefined,
    canonicalShippingResolved: false,
    shippingOptionCreatedAt: undefined,
    shippingOptionLaunchUnsupported: undefined,
  }
  if (
    (prepared.intent !== "fixed_standard" &&
      prepared.intent !== "weight_table") ||
    prepared.status !== "ready" ||
    !prepared.option
  ) {
    return prepared.intent === "digital"
      ? {
          ...withoutShipping,
          shippingOptionId: undefined,
          shippingOptionDTag: undefined,
        }
      : withoutShipping
  }

  const option = prepared.option
  return {
    ...withoutShipping,
    ...(!option.shippingPolicy
      ? canonicalizeShippingCost(option.price, option.currency)
      : {}),
    shippingOptionId: option.id,
    shippingOptionDTag: option.dTag,
    shippingCountries: [...option.countries],
    shippingCountryRules: option.countryRules.map((rule) => ({
      ...rule,
      restrictTo: [...rule.restrictTo],
      exclude: [...rule.exclude],
    })),
    canonicalShippingResolved: true,
    shippingOptionCreatedAt: option.createdAt,
  }
}

// ---------------------------------------------------------------------------
// Eligibility helpers
// ---------------------------------------------------------------------------

/**
 * Returns true if the buyer's country is covered by at least one of the
 * merchant's shipping options.
 *
 * An empty option set is unresolved, so eligibility fails closed.
 */
export function isBuyerCountryEligible(
  buyerCountry: string,
  shippingOptions: ParsedShippingOption[]
): boolean {
  if (shippingOptions.length === 0) return false
  return shippingOptions.some((opt) =>
    opt.countries.some((c) => c.toUpperCase() === buyerCountry.toUpperCase())
  )
}

export function normalizeShippingPostalCode(postalCode: string): string {
  return postalCode.trim().toUpperCase().replace(/\s+/g, "")
}

function postalPatternMatches(pattern: string, postalCode: string): boolean {
  const normalizedPattern = normalizeShippingPostalCode(pattern)
  const normalizedPostal = normalizeShippingPostalCode(postalCode)
  if (!normalizedPattern) return false
  if (normalizedPattern.endsWith("**")) {
    return normalizedPostal.startsWith(normalizedPattern.slice(0, -2))
  }
  return normalizedPostal === normalizedPattern
}

export type ShippingDestinationEligibility =
  | { eligible: true }
  | { eligible: false; reason: "country_unsupported" | "postal_restricted" }
  | { eligible: null; reason: "unknown" }

export function getShippingDestinationEligibility<
  T extends Pick<ParsedShippingOption, "countryRules">,
>(
  destination: { country: string; postalCode: string },
  shippingOptions: readonly T[]
): ShippingDestinationEligibility {
  if (shippingOptions.length === 0) {
    return { eligible: null, reason: "unknown" }
  }

  const country = destination.country.trim().toUpperCase()
  const rules = shippingOptions
    .flatMap((option) => option.countryRules)
    .filter((rule) => rule.code.toUpperCase() === country)

  if (rules.length === 0)
    return { eligible: false, reason: "country_unsupported" }

  const postalCode = normalizeShippingPostalCode(destination.postalCode)
  const allowed = rules.some((rule) => {
    const restrictTo = rule.restrictTo ?? []
    const exclude = rule.exclude ?? []
    const included =
      restrictTo.length === 0 ||
      restrictTo.some((pattern) => postalPatternMatches(pattern, postalCode))
    const excluded = exclude.some((pattern) =>
      postalPatternMatches(pattern, postalCode)
    )
    return included && !excluded
  })

  return allowed
    ? { eligible: true }
    : { eligible: false, reason: "postal_restricted" }
}
