import { canonicalizeProductPrice } from "../../protocol/pricing"
import { getProductShippingOptionAddress } from "../../protocol/shipping/shipping-option"
import type { ProductImage } from "../../protocol/catalog/model"
import type { ProductSchema } from "../../protocol/catalog/product-schema"
import { parseProductStockInput } from "../../protocol/catalog/product-stock"
import {
  applyProductFulfillmentIntentForPublication,
  getProductPreservedFulfillmentFields,
  resolveProductFulfillmentIntentForTarget,
  resolvePublishedProductFulfillmentIntentForTarget,
  type ProductPublicationFulfillmentIntent,
} from "../../protocol/catalog/product-publishing-rules"
import { getCanonicalProductWriteFingerprint } from "./product-publishing"
import {
  normalizePublishableProductPrice,
  parsePlainDecimalAmount,
} from "../../protocol/pricing/product-price-form"
import { getProductShippingMeasurements } from "../../protocol/shipping/shipping-policy-form"
import {
  type ProductVariationRow,
  type ProductVariationFormState,
  type ProductVariationCombination,
  type ProductListingRecordLike,
  type ProductListingFamily,
  type ProductFamilyPublishTarget,
  type ProductFamilyChangePlan,
  getProductVariationCombinations,
  parseProductVariationImageInput,
  getUnresolvedVariationShippingError,
  getTableVariationPriceError,
  buildProductVariationDTag,
  buildProductVariationTitle,
  hasMerchantShippingTableReference,
  getProductVariationFormState,
} from "../../protocol/catalog/product-variation-form"

function parseImageUrls(value: string): string[] {
  return parseProductVariationImageInput(value)
    .map((image) => image.url.trim())
    .filter(Boolean)
}

function getShippingProjection(product: ProductSchema) {
  return {
    shippingCostSats: product.shippingCostSats,
    sourceShippingCost: product.sourceShippingCost,
    shippingOptionId: product.shippingOptionId,
    shippingOptionDTag: product.shippingOptionDTag,
    shippingOptionRefs: product.shippingOptionRefs,
    collectionRefs: product.collectionRefs,
    shippingCountries: product.shippingCountries,
    shippingCountryRules: product.shippingCountryRules,
  }
}

function copyShippingProjection(
  product: ProductSchema,
  projection: ReturnType<typeof getShippingProjection>
): ProductSchema {
  const next = { ...product }
  for (const key of [
    "shippingCostSats",
    "sourceShippingCost",
    "shippingOptionId",
    "shippingOptionDTag",
    "shippingOptionRefs",
    "collectionRefs",
    "shippingCountries",
    "shippingCountryRules",
  ] as const) {
    if (projection[key] === undefined) {
      delete next[key]
    } else {
      Object.assign(next, { [key]: projection[key] })
    }
  }
  return next
}

function buildVariationImages(
  row: ProductVariationRow,
  existing: ProductListingRecordLike | undefined,
  parent: ProductSchema
): ProductImage[] {
  if (row.inheritImages) return parent.images.map((image) => ({ ...image }))
  const existingAltByUrl = new Map(
    existing?.product.images.map((image) => [image.url, image.alt]) ?? []
  )
  return parseImageUrls(row.imageUrls).map((url) => ({
    url,
    ...(existingAltByUrl.get(url) ? { alt: existingAltByUrl.get(url) } : {}),
  }))
}

function buildVariationProduct(
  parent: ProductSchema,
  parentDTag: string,
  row: ProductVariationCombination,
  currency: string,
  existing: ProductListingRecordLike | undefined,
  now: number,
  preserveExistingFulfillment = false,
  listingAreaMode: "preserve" | "apply" = "apply",
  shareShippingMeasurements = false
): ProductSchema {
  if (
    !preserveExistingFulfillment &&
    hasMerchantShippingTableReference(parent)
  ) {
    const tablePriceError = getTableVariationPriceError(row, parent.format)
    if (tablePriceError) throw new Error(tablePriceError)
  }
  const dTag =
    row.dTag ??
    buildProductVariationDTag(parentDTag, {
      identity: row.identity,
      specifications: row.specifications,
    })
  let product: ProductSchema = {
    ...(existing?.product ?? parent),
    id: `30402:${parent.pubkey}:${dTag}`,
    pubkey: parent.pubkey,
    title:
      row.title.trim() || buildProductVariationTitle(parent.title, row.label),
    type: "variation",
    parentProductId: `30402:${parent.pubkey}:${parentDTag}`,
    specifications: row.specifications.map((specification) => ({
      ...specification,
    })),
    stock: row.inheritStock ? parent.stock : parseProductStockInput(row.stock),
    images: buildVariationImages(row, existing, parent),
    format: row.format === "inherit" ? parent.format : row.format,
    visibility: parent.visibility,
    ...(listingAreaMode === "apply" || !existing
      ? { location: parent.location, geohash: parent.geohash }
      : {}),
    createdAt: existing?.product.createdAt ?? now,
    updatedAt: now,
  }

  if (!row.price.trim()) {
    product = {
      ...product,
      price: parent.price,
      currency: parent.currency,
      priceSats: parent.priceSats,
      sourcePrice: parent.sourcePrice,
    }
  } else {
    const overrideAmount = normalizePublishableProductPrice(
      parsePlainDecimalAmount(row.price, `${row.label} price`),
      currency
    )
    product = canonicalizeProductPrice({
      ...product,
      price: overrideAmount,
      currency,
      priceSats: undefined,
      sourcePrice: undefined,
    })
  }

  if (preserveExistingFulfillment && existing) {
    product = {
      ...product,
      ...getProductPreservedFulfillmentFields(existing.product),
    }
  } else if (row.inheritShipping) {
    product = copyShippingProjection(product, getShippingProjection(parent))
    if (
      hasMerchantShippingTableReference(parent) &&
      product.format === "physical"
    ) {
      const measurements = getProductShippingMeasurements({
        ...row,
        currency,
        ...(shareShippingMeasurements
          ? {
              shippingWeightGrams: undefined,
              shippingLengthCm: undefined,
              shippingWidthCm: undefined,
              shippingHeightCm: undefined,
            }
          : {}),
      })
      product.shippingWeightGrams = shareShippingMeasurements
        ? parent.shippingWeightGrams
        : measurements.shippingWeightGrams
      product.shippingDimensionsCm = shareShippingMeasurements
        ? parent.shippingDimensionsCm
        : measurements.shippingDimensionsCm
      product.shippingWeightAllowanceGrams =
        measurements.shippingWeightAllowanceGrams
      product.shippingHandling = measurements.shippingHandling
      if (!product.shippingWeightGrams)
        throw new Error(
          `${row.label}: Add a shipping weight or explicitly use the same measurements for all physical variations.`
        )
    }
  } else if (row.shippingCost.trim()) {
    const amount = parsePlainDecimalAmount(
      row.shippingCost,
      `${row.label} shipping cost`
    )
    product = {
      ...product,
      shippingCostSats:
        currency.trim().toUpperCase() === "SATS"
          ? Math.round(amount)
          : undefined,
      sourceShippingCost:
        currency.trim().toUpperCase() === "SATS"
          ? undefined
          : {
              amount,
              currency,
              normalizedCurrency: currency.trim().toUpperCase(),
            },
    }
  } else {
    product = copyShippingProjection(product, {
      shippingCostSats: undefined,
      sourceShippingCost: undefined,
      shippingOptionId: undefined,
      shippingOptionDTag: undefined,
      shippingOptionRefs: undefined,
      collectionRefs: undefined,
      shippingCountries: undefined,
      shippingCountryRules: undefined,
    })
  }

  if (!preserveExistingFulfillment) {
    product.shippingAdjustmentsMalformed = undefined
  }
  if (product.format === "digital") {
    product = copyShippingProjection(product, {
      shippingCostSats: undefined,
      sourceShippingCost: undefined,
      shippingOptionId: undefined,
      shippingOptionDTag: undefined,
      shippingOptionRefs: undefined,
      collectionRefs: product.collectionRefs,
      shippingCountries: undefined,
      shippingCountryRules: undefined,
    })
    product.shippingWeightGrams = undefined
    product.shippingDimensionsCm = undefined
    product.shippingWeightAllowanceGrams = undefined
    product.shippingHandling = undefined
    product.shippingAdjustmentsMalformed = undefined
  }
  return product
}

function buildPreservedProductFamilyChangePlan<
  TRecord extends ProductListingRecordLike,
>(
  input: Parameters<typeof buildProductFamilyChangePlan<TRecord>>[0]
): ProductFamilyChangePlan<TRecord> {
  if (!input.existing || input.fulfillmentIntent.kind !== "preserve_existing") {
    throw new Error("Existing fulfillment requires the original product family")
  }
  const { root, variations } = input.existing
  if (
    root.dTag !== input.parentDTag ||
    root.product.id !== input.fulfillmentIntent.baseline.id
  ) {
    throw new Error(
      "Existing fulfillment must belong to the same merchant product"
    )
  }
  const parentProduct = applyProductFulfillmentIntentForPublication({
    product: input.baseProduct,
    merchantPubkey: root.product.pubkey,
    productDTag: input.parentDTag,
    intent: { kind: "preserve_existing", baseline: root.product },
  })
  const existingForm = getProductVariationFormState(root, variations)
  if (!existingForm.supported) {
    throw new Error(
      existingForm.reason ?? "This product family cannot be edited safely"
    )
  }
  const existingByDTag = new Map(
    variations.map((record) => [record.dTag, record])
  )
  const rowsByDTag = new Map(
    (input.preservationBaselineVariations ?? existingForm.state).rows.map(
      (row) => [row.dTag, row]
    )
  )
  const desired: ProductFamilyPublishTarget<TRecord>[] = [
    {
      dTag: input.parentDTag,
      product: {
        ...parentProduct,
        type: input.variations.enabled ? "variable" : "simple",
        parentProductId: undefined,
        specifications: input.variations.enabled
          ? parentProduct.specifications
          : [],
      },
      fulfillmentIntent: { kind: "preserve_existing", baseline: root.product },
      existing: root,
    },
  ]
  if (input.variations.enabled) {
    for (const row of getProductVariationCombinations(input.variations)) {
      const existing = row.dTag ? existingByDTag.get(row.dTag) : undefined
      const previousRow = row.dTag ? rowsByDTag.get(row.dTag) : undefined
      if (!existing?.dTag || !previousRow) {
        throw new Error("Choose change fulfillment before adding a variation")
      }
      if (
        [
          "format",
          "shippingCost",
          "inheritShipping",
          "shippingResolution",
        ].some(
          (key) =>
            row[key as keyof ProductVariationRow] !==
            previousRow[key as keyof ProductVariationRow]
        )
      ) {
        throw new Error(
          "Choose change fulfillment before changing variation fulfillment"
        )
      }
      const product = buildVariationProduct(
        parentProduct,
        input.parentDTag,
        row,
        input.currency,
        existing,
        input.now ?? Date.now(),
        true,
        input.listingAreaMode ?? "apply"
      )
      desired.push({
        dTag: existing.dTag,
        product,
        fulfillmentIntent: {
          kind: "preserve_existing",
          baseline: existing.product,
        },
        existing,
      })
    }
  }
  const desiredDTags = new Set(desired.map(({ dTag }) => dTag))
  const publish = desired.filter((target) => {
    // Fingerprinting validates preservation before any signer or relay work.
    const next = getCanonicalProductWriteFingerprint(target)
    const previous = getCanonicalProductWriteFingerprint({
      dTag: target.dTag,
      product: target.existing!.product,
      fulfillmentIntent: {
        kind: "preserve_existing",
        baseline: target.existing!.product,
      },
    })
    return input.forcePublishDTags?.includes(target.dTag) || next !== previous
  })
  return {
    desired,
    publish,
    remove: variations.filter(
      (variation) => !!variation.dTag && !desiredDTags.has(variation.dTag)
    ),
  }
}

export function buildProductFamilyChangePlan<
  TRecord extends ProductListingRecordLike,
>(input: {
  parentDTag: string
  baseProduct: ProductSchema
  listingAreaMode?: "preserve" | "apply"
  variations: ProductVariationFormState
  currency: string
  fulfillmentIntent: ProductPublicationFulfillmentIntent
  authoringCountries: readonly string[]
  preservationBaselineVariations?: ProductVariationFormState
  existing?: ProductListingFamily<TRecord>
  /** Explicit terminal-rejection recovery; never inferred from an unchanged form. */
  forcePublishDTags?: readonly string[]
  now?: number
}): ProductFamilyChangePlan<TRecord> {
  const now = input.now ?? Date.now()
  const parentDTag = input.parentDTag.trim()
  if (!parentDTag) throw new Error("Product d tag is required")
  if (input.fulfillmentIntent.kind === "preserve_existing") {
    return buildPreservedProductFamilyChangePlan({ ...input, parentDTag })
  }
  const fulfillmentIntent = input.fulfillmentIntent
  const unresolvedShippingRow = input.variations.enabled
    ? input.variations.rows.find(
        (row) => row.included && row.shippingResolution === "unresolved"
      )
    : undefined
  if (unresolvedShippingRow) {
    throw new Error(getUnresolvedVariationShippingError(unresolvedShippingRow))
  }

  const existingByDTag = new Map<string, TRecord>()
  if (input.existing?.root.dTag) {
    existingByDTag.set(input.existing.root.dTag, input.existing.root)
  }
  for (const variation of input.existing?.variations ?? []) {
    if (variation.dTag) existingByDTag.set(variation.dTag, variation)
  }

  const buildPublishTarget = (
    dTag: string,
    product: ProductSchema,
    existing: TRecord | undefined,
    fallbackIntent = fulfillmentIntent
  ): ProductFamilyPublishTarget<TRecord> => ({
    dTag,
    product,
    fulfillmentIntent: resolveProductFulfillmentIntentForTarget({
      product,
      fallbackIntent,
      authoringCountries: input.authoringCountries,
    }),
    existing,
  })

  const parentProduct: ProductSchema = {
    ...input.baseProduct,
    ...(fulfillmentIntent.kind === "weight_table"
      ? { shippingOptionId: fulfillmentIntent.policyCoordinate }
      : {}),
    id: `30402:${input.baseProduct.pubkey}:${parentDTag}`,
    type: input.variations.enabled ? "variable" : "simple",
    parentProductId: undefined,
    specifications: input.variations.enabled
      ? input.baseProduct.specifications
      : [],
  }
  const desired: ProductFamilyPublishTarget<TRecord>[] = [
    buildPublishTarget(
      parentDTag,
      parentProduct,
      existingByDTag.get(parentDTag)
    ),
  ]
  const replacementShippingDTags = new Set<string>()

  if (input.variations.enabled) {
    for (const row of getProductVariationCombinations(input.variations)) {
      const dTag =
        row.dTag ??
        buildProductVariationDTag(parentDTag, {
          identity: row.identity,
          specifications: row.specifications,
        })
      const existing = existingByDTag.get(dTag)
      if (row.shippingResolution === "replacement") {
        replacementShippingDTags.add(dTag)
      }
      desired.push(
        buildPublishTarget(
          dTag,
          buildVariationProduct(
            parentProduct,
            parentDTag,
            { ...row, dTag },
            input.currency,
            existing,
            now,
            false,
            input.listingAreaMode ?? "apply",
            input.variations.shareShippingMeasurements === true
          ),
          existing,
          !row.inheritShipping && !row.shippingCost.trim()
            ? { kind: "coordinate_after_order" }
            : input.fulfillmentIntent
        )
      )
    }
  }

  const desiredDTags = new Set(desired.map(({ dTag }) => dTag))
  const remove = (input.existing?.variations ?? []).filter(
    (variation) => !!variation.dTag && !desiredDTags.has(variation.dTag)
  )
  const safeReplacementShippingDTags = new Set(
    desired
      .filter(
        ({ dTag, fulfillmentIntent }) =>
          replacementShippingDTags.has(dTag) &&
          fulfillmentIntent.kind !== "coordinate_after_order"
      )
      .map(({ dTag }) => dTag)
  )
  const unresolvedExistingShipping = input.existing?.variations.find(
    ({ dTag, product }) =>
      !!dTag &&
      desiredDTags.has(dTag) &&
      !safeReplacementShippingDTags.has(dTag) &&
      !!product.shippingOptionId &&
      resolvePublishedProductFulfillmentIntentForTarget(product) === null &&
      !hasMerchantShippingTableReference(product)
  )
  if (unresolvedExistingShipping) {
    throw new Error(
      getUnresolvedVariationShippingError(unresolvedExistingShipping.product)
    )
  }
  const publish = desired.filter((target) => {
    if (input.forcePublishDTags?.includes(target.dTag)) return true
    if (!target.existing?.dTag) return true
    if (target.existing.product.shippingAdjustmentsMalformed) return true
    const existingFulfillmentIntent =
      resolvePublishedProductFulfillmentIntentForTarget(target.existing.product)
    if (!existingFulfillmentIntent) return true
    if (existingFulfillmentIntent.kind === "fixed_standard") {
      if (
        target.existing.product.shippingOptionId !==
        getProductShippingOptionAddress(
          target.existing.product.pubkey,
          target.existing.dTag
        )
      ) {
        return true
      }
    } else if (
      target.existing.product.shippingOptionId ||
      typeof target.existing.product.sourceShippingCost?.amount === "number" ||
      typeof target.existing.product.shippingCostSats === "number" ||
      (target.existing.product.shippingCountries?.length ?? 0) > 0 ||
      (target.existing.product.shippingCountryRules?.length ?? 0) > 0
    ) {
      return true
    }
    return (
      getCanonicalProductWriteFingerprint(target) !==
      getCanonicalProductWriteFingerprint({
        dTag: target.existing.dTag,
        product: target.existing.product,
        fulfillmentIntent: existingFulfillmentIntent,
      })
    )
  })

  return { desired, publish, remove }
}

const PRODUCT_D_TAG_SUFFIX_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz"
const PRODUCT_D_TAG_SUFFIX_LENGTH = 6

/**
 * The d-tag of a new product: its title as a lowercase slug ("product" when
 * nothing is left), "-", and six random characters from 0-9 and a-z, drawn
 * from the platform's cryptographic random source. Existing products keep
 * their d-tag; this only names new ones.
 */
export function createProductDTag(
  title: string,
  randomBytes: (length: number) => Uint8Array = (length) =>
    crypto.getRandomValues(new Uint8Array(length))
): string {
  const slug = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
  let suffix = ""
  while (suffix.length < PRODUCT_D_TAG_SUFFIX_LENGTH) {
    for (const byte of randomBytes(PRODUCT_D_TAG_SUFFIX_LENGTH)) {
      // 252 = 7 × 36: dropping 252-255 keeps every character equally likely.
      if (byte >= 252 || suffix.length === PRODUCT_D_TAG_SUFFIX_LENGTH) continue
      suffix += PRODUCT_D_TAG_SUFFIX_ALPHABET[byte % 36]
    }
  }
  return `${slug || "product"}-${suffix}`
}
