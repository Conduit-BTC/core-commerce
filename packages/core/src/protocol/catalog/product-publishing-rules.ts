import {
  compileProductFulfillmentIntent,
  getProductShippingOptionAddress,
  getProductShippingOptionDTag,
  type ProductFulfillmentIntent,
} from "../shipping/shipping-option"
import { EVENT_KINDS } from "../kernel/kinds"
import { getMerchantShippingPolicyCoordinate } from "../shipping/shipping-policy-model"
import {
  isValidSignedPublicNostrEvent,
  type SignedPublicNostrEvent,
} from "../kernel/signed-event"
import { normalizeCurrencyCode, normalizeCurrencyIdentity } from "../pricing"
import type { ProductDeletionEventTarget } from "./product-event"
import type { ProductSchema } from "./product-schema"

export class SignedProductDeliveryError extends Error {
  readonly deliveryCause: unknown
  readonly retryable: boolean

  constructor(deliveryCause: unknown, retryable = true) {
    super("Signed product event could not be delivered")
    this.name = "SignedProductDeliveryError"
    this.deliveryCause = deliveryCause
    this.retryable = retryable
  }
}

export function isDeliverableMerchantProductEvent(
  event: SignedPublicNostrEvent,
  merchantPubkey: string
): boolean {
  return (
    isValidSignedPublicNostrEvent(event) &&
    (event.kind === EVENT_KINDS.PRODUCT ||
      event.kind === EVENT_KINDS.DELETION) &&
    event.pubkey === merchantPubkey
  )
}

/** Preservation is a merchant write policy, never checkout authorization. */
export type ProductPublicationFulfillmentIntent =
  | ProductFulfillmentIntent
  | { kind: "preserve_existing"; baseline: ProductSchema }

export function getProductPreservedFulfillmentFields(product: ProductSchema) {
  return {
    format: product.format,
    visibility: product.visibility,
    shippingCostSats: product.shippingCostSats,
    sourceShippingCost: product.sourceShippingCost,
    shippingOptionId: product.shippingOptionId,
    shippingOptionDTag: product.shippingOptionDTag,
    shippingOptionRefs: product.shippingOptionRefs,
    collectionRefs: product.collectionRefs,
    shippingOptionLaunchUnsupported: product.shippingOptionLaunchUnsupported,
    shippingCountries: product.shippingCountries,
    shippingCountryRules: product.shippingCountryRules,
    shippingWeightGrams: product.shippingWeightGrams,
    shippingDimensionsCm: product.shippingDimensionsCm,
    shippingWeightAllowanceGrams: product.shippingWeightAllowanceGrams,
    shippingHandling: product.shippingHandling,
    shippingAdjustmentsMalformed: product.shippingAdjustmentsMalformed,
    canonicalShippingResolved: product.canonicalShippingResolved,
    shippingOptionCreatedAt: product.shippingOptionCreatedAt,
  }
}

export interface ProductListingPublishTarget {
  product: ProductSchema
  dTag: string
  /** Exact local revision expected by the durable commit, null for creation. */
  previousEventId?: string | null
  previousEventCreatedAt?: number
  fulfillmentIntent: ProductPublicationFulfillmentIntent
}

export type ProductSignerRequestKind = "shipping" | "product" | "deletion"

export interface ProductSignerRequestProgress {
  kind: ProductSignerRequestKind
  current: number
  total: number
}

export function getProductSignerRequestCount(input: {
  listings: readonly ProductListingPublishTarget[]
  deletions?: readonly ProductDeletionPublishTarget[]
}): number {
  return (
    input.listings.length +
    input.listings.filter(
      (listing) =>
        listing.fulfillmentIntent.kind === "fixed_standard" ||
        (listing.fulfillmentIntent.kind === "preserve_existing" &&
          hasCanonicalProductShippingReference(
            listing.fulfillmentIntent.baseline,
            listing.dTag
          ))
    ).length +
    ((input.deletions?.length ?? 0) > 0 ? 1 : 0)
  )
}

function getProductShippingDestinations(
  product: Pick<ProductSchema, "shippingCountries" | "shippingCountryRules">,
  fallbackCountries: readonly string[] = []
) {
  if (product.shippingCountryRules?.length) {
    return product.shippingCountryRules
  }

  const countries = product.shippingCountries?.length
    ? product.shippingCountries
    : fallbackCountries
  return countries.map((code) => ({
    code,
    name: code,
    restrictTo: [],
    exclude: [],
  }))
}

export function hasCanonicalProductShippingReference(
  product: Pick<
    ProductSchema,
    | "pubkey"
    | "shippingCostSats"
    | "sourceShippingCost"
    | "shippingOptionId"
    | "shippingOptionDTag"
    | "shippingOptionRefs"
    | "shippingOptionLaunchUnsupported"
    | "shippingCountries"
    | "shippingCountryRules"
    | "canonicalShippingResolved"
  >,
  dTag: string
): boolean {
  const expectedDTag = getProductShippingOptionDTag(dTag)
  const expectedAddress = getProductShippingOptionAddress(product.pubkey, dTag)
  const reference = product.shippingOptionRefs?.[0]
  const hasHydratedProjection =
    typeof product.sourceShippingCost?.amount === "number" ||
    typeof product.shippingCostSats === "number" ||
    (product.shippingCountries?.length ?? 0) > 0 ||
    (product.shippingCountryRules?.length ?? 0) > 0
  return (
    product.shippingOptionId === expectedAddress &&
    product.shippingOptionDTag === expectedDTag &&
    product.shippingOptionRefs?.length === 1 &&
    reference?.coordinate === expectedAddress &&
    (reference.dTag === undefined || reference.dTag === expectedDTag) &&
    reference.extraCost === undefined &&
    reference.extraCostMalformed !== true &&
    product.shippingOptionLaunchUnsupported !== true &&
    (!hasHydratedProjection || product.canonicalShippingResolved === true)
  )
}

export function resolveProductFulfillmentIntentForTarget(input: {
  product: Pick<
    ProductSchema,
    | "format"
    | "shippingCostSats"
    | "sourceShippingCost"
    | "canonicalShippingResolved"
    | "collectionRefs"
    | "shippingOptionRefs"
    | "shippingCountries"
    | "shippingCountryRules"
  >
  fallbackIntent: ProductFulfillmentIntent
  authoringCountries: readonly string[]
}): ProductFulfillmentIntent {
  if (input.product.format === "digital") return { kind: "digital" }

  if (input.fallbackIntent.kind === "weight_table") return input.fallbackIntent
  const amount =
    input.product.sourceShippingCost?.amount ?? input.product.shippingCostSats
  if (typeof amount !== "number") return input.fallbackIntent

  const destinations = getProductShippingDestinations(
    input.product,
    input.authoringCountries
  )
  if (
    !destinations.some((destination) =>
      /^[A-Z]{2}$/.test(destination.code.trim().toUpperCase())
    )
  ) {
    throw new Error(
      "Fixed variation shipping requires at least one valid country destination"
    )
  }

  return compileProductFulfillmentIntent({
    format: "physical",
    shippingPricingMode: "fixed",
    amount,
    currency: input.product.sourceShippingCost?.currency ?? "SATS",
    destinations,
  })
}

export function resolvePublishedProductFulfillmentIntentForTarget(
  product: Pick<
    ProductSchema,
    | "format"
    | "shippingCostSats"
    | "sourceShippingCost"
    | "shippingOptionId"
    | "shippingOptionLaunchUnsupported"
    | "shippingOptionRefs"
    | "collectionRefs"
    | "shippingCountries"
    | "shippingCountryRules"
    | "canonicalShippingResolved"
  >
): ProductFulfillmentIntent | null {
  if (product.format === "digital") return { kind: "digital" }
  if (product.shippingOptionLaunchUnsupported) return null
  if (product.shippingOptionId && product.canonicalShippingResolved !== true) {
    return null
  }

  const amount = product.sourceShippingCost?.amount ?? product.shippingCostSats
  if (typeof amount !== "number") {
    return product.shippingOptionId ? null : { kind: "coordinate_after_order" }
  }

  const destinations = getProductShippingDestinations(product)
  if (!destinations.length) return null

  try {
    return compileProductFulfillmentIntent({
      format: "physical",
      shippingPricingMode: "fixed",
      amount,
      currency: product.sourceShippingCost?.currency ?? "SATS",
      destinations,
    })
  } catch {
    return null
  }
}

export function applyProductFulfillmentIntentForPublication(input: {
  product: ProductSchema
  merchantPubkey: string
  productDTag: string
  intent: ProductPublicationFulfillmentIntent
}): ProductSchema {
  if (input.intent.kind === "preserve_existing") {
    const { baseline } = input.intent
    const address = `30402:${input.merchantPubkey}:${input.productDTag}`
    if (
      !input.productDTag.trim() ||
      input.productDTag !== input.productDTag.trim() ||
      baseline.pubkey !== input.merchantPubkey ||
      input.product.pubkey !== input.merchantPubkey ||
      baseline.id !== address ||
      input.product.id !== address
    ) {
      throw new Error(
        "Existing fulfillment must belong to the same merchant product"
      )
    }
    if (
      JSON.stringify(getProductPreservedFulfillmentFields(input.product)) !==
      JSON.stringify(getProductPreservedFulfillmentFields(baseline))
    ) {
      throw new Error(
        "Choose change fulfillment before changing existing fulfillment"
      )
    }
    const price = input.product.sourcePrice?.amount ?? input.product.price
    const previousPrice = baseline.sourcePrice?.amount ?? baseline.price
    const currency =
      input.product.sourcePrice?.currency ?? input.product.currency
    const previousCurrency = baseline.sourcePrice?.currency ?? baseline.currency
    const sameCurrencyUnit =
      normalizeCurrencyIdentity(currency) ===
      normalizeCurrencyIdentity(previousCurrency)
    if (price === 0 && (previousPrice !== 0 || !sameCurrencyUnit)) {
      throw new Error(
        "Existing free prices may be kept; a new zero price is not supported."
      )
    }
    if (
      !sameCurrencyUnit &&
      baseline.shippingOptionRefs?.some(
        (reference) => reference.extraCost !== undefined
      )
    ) {
      throw new Error(
        "Choose change fulfillment before changing shipping extra-cost currency"
      )
    }
    if (sameCurrencyUnit) {
      // Form normalization may change case or a same-unit alias. Keep the
      // listing's currency spelling so unchanged reference extras still have
      // exactly the currency semantics that the existing draft serializer uses.
      return {
        ...input.product,
        currency: baseline.currency,
        sourcePrice:
          input.product.sourcePrice || baseline.sourcePrice
            ? {
                amount: price,
                currency: previousCurrency,
                normalizedCurrency: normalizeCurrencyCode(previousCurrency),
              }
            : undefined,
      }
    }
    return { ...input.product }
  }
  if (input.intent.kind === "weight_table") {
    if (
      input.intent.policyCoordinate !==
      getMerchantShippingPolicyCoordinate(input.merchantPubkey)
    ) {
      throw new Error("Shipping policy must belong to this merchant.")
    }
    return {
      ...input.product,
      shippingCostSats: undefined,
      sourceShippingCost: undefined,
      shippingOptionId: input.intent.policyCoordinate,
      shippingOptionDTag: "conduit-shipping-policy",
      shippingOptionRefs: [
        {
          coordinate: input.intent.policyCoordinate,
          dTag: "conduit-shipping-policy",
        },
      ],
      shippingOptionLaunchUnsupported: false,
      shippingCountries: undefined,
      shippingCountryRules: undefined,
      canonicalShippingResolved: false,
      shippingOptionCreatedAt: undefined,
    }
  }
  if (input.intent.kind !== "fixed_standard") {
    return {
      ...input.product,
      shippingCostSats: undefined,
      sourceShippingCost: undefined,
      shippingOptionId: undefined,
      shippingOptionDTag: undefined,
      shippingOptionRefs: undefined,
      collectionRefs: undefined,
      shippingOptionLaunchUnsupported: undefined,
      shippingCountries: undefined,
      shippingCountryRules: undefined,
      canonicalShippingResolved: false,
      shippingOptionCreatedAt: undefined,
    }
  }

  return {
    ...input.product,
    shippingCostSats: undefined,
    sourceShippingCost: undefined,
    shippingOptionId: getProductShippingOptionAddress(
      input.merchantPubkey,
      input.productDTag
    ),
    shippingOptionDTag: getProductShippingOptionDTag(input.productDTag),
    shippingOptionRefs: undefined,
    shippingOptionLaunchUnsupported: undefined,
    shippingCountries: [...input.intent.countries],
    shippingCountryRules: input.intent.countries.map((code) => ({
      code,
      name: code,
      restrictTo: [],
      exclude: [],
    })),
  }
}

export interface ProductDeletionPublishTarget extends ProductDeletionEventTarget {
  sourceRelayUrls?: readonly string[]
}

export function buildProductRemovalDeletionTargets(
  records: readonly {
    eventId: string
    addressId: string
    sourceRelayUrls: readonly string[]
  }[]
): ProductDeletionPublishTarget[] {
  return records.map((record) => ({
    eventId: record.eventId,
    addressId: record.addressId,
    sourceRelayUrls: [...record.sourceRelayUrls],
  }))
}

export interface SignedProductWriteBundle {
  events: readonly SignedPublicNostrEvent[]
  productListingDeliveryJobId?: string
  deletionDeliveryJobId?: string
}
