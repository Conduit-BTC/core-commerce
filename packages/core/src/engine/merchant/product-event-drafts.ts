// Kind-30402 listing and NIP-09 deletion drafts, tagged with the app's client tag.
import { EVENT_KINDS } from "../../protocol/kernel"
import {
  isSupportedCommercePriceCurrency,
  normalizeCurrencyIdentity,
} from "../../protocol/pricing"
import {
  productShippingAdjustmentsSchema,
  type ProductZapMessagePolicy,
} from "../../protocol/catalog/product-schema"
import { appendConduitClientTag } from "../runtime/nip89-app-identity"
import {
  PRODUCT_SHIPPING_ADJUSTMENTS_TAG,
  PRODUCT_PUBLIC_ZAPS_TAG,
  PRODUCT_ZAP_MESSAGE_POLICY_TAG,
  type ProductListingEventDraft,
  type BuildProductListingEventDraftInput,
  type ProductDeletionEventDraft,
  type BuildProductDeletionEventDraftInput,
  canonicalizeProductTags,
  canonicalizeProductSpecifications,
  normalizeVariationParentProductId,
  getProductProtocolImages,
  parseAddressableCoordinate,
  uniqueNonEmptyStrings,
  buildShippingOptionTags,
} from "../../protocol/catalog/product-event"

/**
 * Build one NIP-09 request for one product or a complete variable-product
 * family. A single request keeps the local tombstone projection atomic.
 */
export function buildProductDeletionEventDraft({
  merchantPubkey,
  targets,
  clientAppId,
}: BuildProductDeletionEventDraftInput): ProductDeletionEventDraft {
  const normalizedMerchantPubkey = merchantPubkey.trim().toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(normalizedMerchantPubkey)) {
    throw new Error("Merchant pubkey must be 64 lowercase hex characters")
  }

  const uniqueTargets = Array.from(
    new Map(
      targets.map((target) => [
        `${target.eventId.trim()}\u0000${target.addressId?.trim() ?? ""}`,
        {
          eventId: target.eventId.trim(),
          addressId: target.addressId?.trim(),
        },
      ])
    ).values()
  )
  if (uniqueTargets.length === 0) {
    throw new Error("At least one product deletion target is required")
  }

  for (const target of uniqueTargets) {
    if (!target.eventId)
      throw new Error("Product deletion event id is required")
    if (
      target.addressId &&
      normalizeVariationParentProductId(
        target.addressId,
        normalizedMerchantPubkey
      ) !== target.addressId
    ) {
      throw new Error(
        "Product deletion address must be a same-merchant kind-30402 coordinate"
      )
    }
  }

  let tags: string[][] = [
    ...uniqueTargets.map((target) => ["e", target.eventId]),
    ["k", String(EVENT_KINDS.PRODUCT)],
    ["p", normalizedMerchantPubkey],
    ...uniqueTargets
      .filter(
        (target): target is { eventId: string; addressId: string } =>
          !!target.addressId
      )
      .map((target) => ["a", target.addressId]),
  ]
  if (clientAppId) tags = appendConduitClientTag(tags, clientAppId)

  return {
    kind: EVENT_KINDS.DELETION,
    content: "",
    tags,
  }
}

/**
 * Build a spec-aligned kind-30402 listing draft.
 *
 * NIP-99/Open Markets expect `content` to be the human-readable listing
 * description. Structured commerce data belongs in tags.
 */
export function buildProductListingEventDraft({
  product,
  dTag,
  clientAppId,
}: BuildProductListingEventDraftInput): ProductListingEventDraft {
  if (product.priceEvidenceMalformed) {
    throw new Error("Product price evidence is malformed")
  }
  if (product.shippingAdjustmentsMalformed) {
    throw new Error(
      "Change fulfillment to repair or remove invalid shipping adjustments before publishing."
    )
  }
  const normalizedDTag = dTag.trim()
  if (!normalizedDTag) throw new Error("Product d tag is required")

  const content = product.summary?.trim() ?? ""
  const sourcePrice = product.sourcePrice
  const priceAmount = sourcePrice?.amount ?? product.price
  const priceCurrency = sourcePrice?.currency ?? product.currency
  if (
    [priceCurrency, sourcePrice?.normalizedCurrency].some(
      (currency) =>
        currency !== undefined && !isSupportedCommercePriceCurrency(currency)
    )
  ) {
    throw new Error("Product currency is not supported for new commerce")
  }
  const emittedZapMessagePolicy: ProductZapMessagePolicy =
    product.zapMessagePolicy === "custom" ? "custom" : "generic_only"
  const specifications = canonicalizeProductSpecifications(
    product.specifications
  )
  const parentProductId = normalizeVariationParentProductId(
    product.parentProductId,
    product.pubkey
  )
  if (product.type === "variation" && !parentProductId) {
    throw new Error(
      "Variation products require one same-merchant kind-30402 parent coordinate"
    )
  }
  if (product.type !== "variation" && product.parentProductId?.trim()) {
    throw new Error("Only variation products may reference a parent product")
  }

  let tags: string[][] = [
    ["d", normalizedDTag],
    ["title", product.title],
    ["price", String(priceAmount), priceCurrency],
    ["type", product.type, product.format],
    [
      PRODUCT_PUBLIC_ZAPS_TAG,
      product.publicZapEnabled === false ? "false" : "true",
    ],
    [PRODUCT_ZAP_MESSAGE_POLICY_TAG, emittedZapMessagePolicy],
  ]

  if (product.visibility === "private") {
    tags.push(["visibility", "hidden"])
  }

  if (parentProductId) tags.push(["a", parentProductId])
  for (const specification of specifications) {
    tags.push(["spec", specification.key, specification.value])
  }

  if (content) tags.push(["summary", content])

  if (product.location?.trim()) tags.push(["location", product.location])
  if (product.geohash) {
    if (!/^[0123456789bcdefghjkmnpqrstuvwxyz]{1,12}$/.test(product.geohash)) {
      throw new Error("Product geohash is invalid")
    }
    tags.push(["g", product.geohash])
  }

  if (
    typeof product.stock === "number" &&
    Number.isSafeInteger(product.stock) &&
    product.stock >= 0
  ) {
    tags.push(["stock", String(product.stock)])
  }

  for (const collectionRef of uniqueNonEmptyStrings(
    product.collectionRefs ?? []
  )) {
    const coordinate = parseAddressableCoordinate(collectionRef, [
      EVENT_KINDS.PRODUCT_COLLECTION,
    ])
    if (!coordinate) {
      throw new Error("Product collection coordinate is invalid")
    }
    tags.push(["a", coordinate.coordinate])
  }
  if (product.shippingWeightGrams !== undefined) {
    if (
      !Number.isSafeInteger(product.shippingWeightGrams) ||
      product.shippingWeightGrams <= 0
    )
      throw new Error("Shipping weight must be positive whole grams.")
    tags.push(["weight", String(product.shippingWeightGrams), "g"])
  }
  if (product.shippingDimensionsCm) {
    const { length, width, height } = product.shippingDimensionsCm
    if (
      [length, width, height].some(
        (value) =>
          !Number.isFinite(value) ||
          value <= 0 ||
          value > Number.MAX_SAFE_INTEGER
      )
    )
      throw new Error("Shipping dimensions must be positive centimeters.")
    tags.push(["dim", `${length}x${width}x${height}`, "cm"])
  }
  if (
    product.shippingWeightAllowanceGrams !== undefined ||
    product.shippingHandling !== undefined
  ) {
    const adjustments = productShippingAdjustmentsSchema.parse({
      ...(product.shippingWeightAllowanceGrams !== undefined
        ? { weightAllowanceGrams: product.shippingWeightAllowanceGrams }
        : {}),
      ...(product.shippingHandling
        ? { handling: product.shippingHandling }
        : {}),
    })
    if (
      product.format !== "physical" ||
      (adjustments.handling &&
        adjustments.handling.normalizedCurrency !==
          normalizeCurrencyIdentity(priceCurrency))
    )
      throw new Error(
        "Shipping handling must use the physical product currency."
      )
    tags.push([
      PRODUCT_SHIPPING_ADJUSTMENTS_TAG,
      "1",
      JSON.stringify(adjustments),
    ])
  }
  tags.push(...buildShippingOptionTags(product, priceCurrency))
  for (const image of getProductProtocolImages(product)) {
    tags.push(["image", image.url])
  }
  for (const tag of canonicalizeProductTags(product.tags)) {
    tags.push(["t", tag])
  }

  if (clientAppId) {
    tags = appendConduitClientTag(tags, clientAppId)
  }

  return {
    kind: EVENT_KINDS.PRODUCT,
    content,
    tags,
  }
}
