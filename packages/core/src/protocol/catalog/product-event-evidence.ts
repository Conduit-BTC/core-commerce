import {
  canonicalizeShippingCost,
  isBtcLikeCurrency,
  isMsatsLikeCurrency,
  isSatsLikeCurrency,
  MSATS_PER_SAT,
  normalizeCurrencyCode,
  normalizeCurrencyIdentity,
  SATS_PER_BTC,
} from "../pricing"
import type {
  ProductSchema,
  ProductShippingOptionReference,
} from "./product-schema"

const NON_NEGATIVE_DECIMAL = /^(?:0|[1-9]\d*)(?:\.\d+)?$/

interface SignedProductPriceTag {
  price: number
  currency: string
}

type NormalizedProductPriceSemantics = {
  amount: number
  currency: string
}

function normalizeSourcePriceSemantics(
  price: unknown,
  currency: unknown
): NormalizedProductPriceSemantics | null {
  if (
    typeof price !== "number" ||
    !Number.isFinite(price) ||
    price < 0 ||
    typeof currency !== "string"
  ) {
    return null
  }
  const normalizedCurrency = normalizeCurrencyIdentity(currency)
  return normalizedCurrency
    ? {
        amount: Object.is(price, -0) ? 0 : price,
        currency: normalizedCurrency,
      }
    : null
}

function normalizeProductPriceSemantics(
  price: unknown,
  currency: unknown
): NormalizedProductPriceSemantics | null {
  if (
    typeof price !== "number" ||
    !Number.isFinite(price) ||
    price < 0 ||
    typeof currency !== "string"
  ) {
    return null
  }
  const normalizedCurrency = normalizeCurrencyCode(currency)
  if (!normalizedCurrency) return null

  if (isSatsLikeCurrency(normalizedCurrency)) {
    return Number.isSafeInteger(price)
      ? { amount: price, currency: "SATS" }
      : null
  }
  if (isMsatsLikeCurrency(normalizedCurrency)) {
    const sats = price / MSATS_PER_SAT
    return Number.isSafeInteger(sats)
      ? { amount: sats, currency: "SATS" }
      : null
  }
  if (isBtcLikeCurrency(normalizedCurrency)) {
    const sats = price * SATS_PER_BTC
    const roundedSats = Math.round(sats)
    return Number.isSafeInteger(roundedSats) &&
      Math.abs(sats - roundedSats) <= 1e-6
      ? { amount: roundedSats, currency: "SATS" }
      : null
  }

  return {
    amount: Object.is(price, -0) ? 0 : price,
    currency: normalizedCurrency,
  }
}

function hasSameProductPriceSemantics(
  left: NormalizedProductPriceSemantics | null,
  right: NormalizedProductPriceSemantics | null
): boolean {
  return (
    left !== null &&
    right !== null &&
    left.amount === right.amount &&
    left.currency === right.currency
  )
}

function getJsonRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key)
}

function legacyPriceEvidenceConflicts(
  legacyContent: unknown,
  standardPrice: SignedProductPriceTag
): boolean {
  const legacy = getJsonRecord(legacyContent)
  if (!legacy) return false

  const standardSemantics = normalizeProductPriceSemantics(
    standardPrice.price,
    standardPrice.currency
  )
  const standardSourceSemantics = normalizeSourcePriceSemantics(
    standardPrice.price,
    standardPrice.currency
  )
  const hasLegacyPrice = hasOwn(legacy, "price")
  const hasLegacyCurrency = hasOwn(legacy, "currency")
  if (
    (hasLegacyPrice || hasLegacyCurrency) &&
    (!hasLegacyPrice ||
      !hasLegacyCurrency ||
      !hasSameProductPriceSemantics(
        normalizeProductPriceSemantics(legacy.price, legacy.currency),
        standardSemantics
      ))
  ) {
    return true
  }

  if (hasOwn(legacy, "sourcePrice")) {
    const source = getJsonRecord(legacy.sourcePrice)
    if (
      !source ||
      typeof source.currency !== "string" ||
      typeof source.normalizedCurrency !== "string" ||
      normalizeCurrencyIdentity(source.currency) !==
        normalizeCurrencyIdentity(source.normalizedCurrency) ||
      !hasSameProductPriceSemantics(
        normalizeSourcePriceSemantics(source.amount, source.currency),
        standardSourceSemantics
      )
    ) {
      return true
    }
  }

  if (hasOwn(legacy, "priceSats")) {
    if (
      typeof legacy.priceSats !== "number" ||
      !Number.isSafeInteger(legacy.priceSats) ||
      legacy.priceSats < 0 ||
      standardSemantics?.currency !== "SATS" ||
      legacy.priceSats !== standardSemantics.amount
    ) {
      return true
    }
  }

  return false
}

/** Shared strict price decision for display parsing and public authorization. */
export function signedProductPriceEvidenceIsMalformed(input: {
  standardPrice: SignedProductPriceTag | null
  legacyContent: unknown
}): boolean {
  return (
    input.standardPrice === null ||
    normalizeProductPriceSemantics(
      input.standardPrice.price,
      input.standardPrice.currency
    ) === null ||
    legacyPriceEvidenceConflicts(input.legacyContent, input.standardPrice)
  )
}

/** Parse the one required NIP-99/Gamma price tag without compatibility fallback. */
export function parseSignedProductPriceTag(
  tags: readonly (readonly string[])[] | undefined
): SignedProductPriceTag | null {
  const priceTags = (tags ?? []).filter((tag) => tag[0] === "price")
  if (priceTags.length !== 1) return null
  const tag = priceTags[0]!
  const rawAmount = typeof tag[1] === "string" ? tag[1].trim() : ""
  const amount = NON_NEGATIVE_DECIMAL.test(rawAmount) ? Number(rawAmount) : NaN
  const currency = typeof tag[2] === "string" ? tag[2].trim() : ""
  return Number.isFinite(amount) && amount >= 0 && currency
    ? { price: amount, currency }
    : null
}

/** Preserve every shipping_option occurrence, including malformed extras. */
export function parseSignedProductShippingOptionTags(
  tags: readonly (readonly string[])[] | undefined,
  productCurrency: string | undefined
): {
  shippingOptionId?: string
  shippingOptionDTag?: string
  extraCost?: Pick<ProductSchema, "shippingCostSats" | "sourceShippingCost">
  shippingOptionRefs: ProductShippingOptionReference[]
} {
  const parsed: ProductShippingOptionReference[] = []
  let compatibilityExtraCost:
    Pick<ProductSchema, "shippingCostSats" | "sourceShippingCost"> | undefined
  for (const tag of tags ?? []) {
    if (tag[0] !== "shipping_option") continue
    const coordinate = tag[1]?.trim() ?? ""
    const parts = coordinate.split(":")
    const hasExtraCost = tag.length === 3
    const hasSupportedShape = tag.length === 2 || hasExtraCost
    const rawExtraCost = tag[2]
    const normalizedRawExtraCost = rawExtraCost?.trim() ?? ""
    const amount =
      typeof rawExtraCost === "string" &&
      NON_NEGATIVE_DECIMAL.test(normalizedRawExtraCost)
        ? Number(normalizedRawExtraCost)
        : NaN
    const extraCost =
      hasExtraCost &&
      coordinate &&
      productCurrency &&
      Number.isFinite(amount) &&
      amount >= 0
        ? canonicalizeShippingCost(amount, productCurrency)
        : undefined
    const sourceExtraCost = extraCost?.sourceShippingCost
    const malformed =
      !coordinate ||
      !hasSupportedShape ||
      (hasExtraCost && extraCost === undefined)
    parsed.push({
      coordinate,
      dTag:
        coordinate && parts.length >= 3 ? parts.slice(2).join(":") : undefined,
      ...(malformed ? { extraCostMalformed: true } : {}),
      ...(sourceExtraCost ? { extraCost: sourceExtraCost } : {}),
    })
    if (!malformed && !compatibilityExtraCost && extraCost) {
      compatibilityExtraCost = extraCost
    }
  }

  const first = parsed[0]
  return {
    ...(first
      ? {
          shippingOptionId: first.coordinate,
          shippingOptionDTag: first.dTag,
        }
      : {}),
    extraCost: compatibilityExtraCost,
    shippingOptionRefs: parsed,
  }
}
