import { isShippingWeightUnit } from "../shipping/shipping-weight-units"
import type { MerchantProductFormValues } from "./product-form"
import {
  isAcceptedListingAreaCountry,
  isAcceptedUSListingAreaState,
} from "./listing-area"
import {
  formatProductAmountInput,
  isPlainDecimalInput,
} from "../pricing/product-price-form"
import { parseShippingConfig } from "../checkout/merchant-readiness"
import {
  createEmptyProductVariationForm,
  parseProductVariationFormState,
  type ProductVariationFormState,
} from "./product-variation-form"

// Keep the storage key stable so version 1 drafts can be migrated in place.
const PRODUCT_DRAFT_STORAGE_PREFIX = "conduit:merchant:product_draft:v1"
export const PRODUCT_DRAFT_VERSION = 13

const PRODUCT_VARIATION_AUTHORING_STORAGE_PREFIX =
  "conduit:merchant:product_variation_authoring:v1"
export const PRODUCT_VARIATION_AUTHORING_VERSION = 2
const LEGACY_SCIENTIFIC_AMOUNT_PATTERN = /^\d+(?:\.\d+)?e[+-]?\d+$/i

export interface ProductDraftTarget {
  merchantPubkey: string
  productAddressId?: string | null
  baseEventId?: string | null
}

export function isProductDraftOwnedBySigner(
  target: ProductDraftTarget | null,
  signerPubkey: string | null
): boolean {
  if (!target || !signerPubkey) return false
  return (
    target.merchantPubkey.trim().toLowerCase() ===
    signerPubkey.trim().toLowerCase()
  )
}

export function isProductDraftPublishAuthorized(
  target: ProductDraftTarget | null,
  signerPubkey: string | null,
  payloadMerchantPubkey: string | null
): boolean {
  return (
    isProductDraftOwnedBySigner(target, signerPubkey) &&
    !!payloadMerchantPubkey &&
    target!.merchantPubkey.trim().toLowerCase() ===
      payloadMerchantPubkey.trim().toLowerCase()
  )
}

export interface StoredProductDraft {
  version: typeof PRODUCT_DRAFT_VERSION
  baseEventId: string | null
  savedAt: number
  form: MerchantProductFormValues
}

export interface ProductDraftLoadResult {
  draft: MerchantProductFormValues | null
  storageAvailable: boolean
  error?: string
}

export interface ProductVariationAuthoringTarget {
  merchantPubkey: string
  productAddressId: string
  rootEventId: string
}

export interface StoredProductVariationAuthoringState {
  version: typeof PRODUCT_VARIATION_AUTHORING_VERSION
  rootEventId: string
  state: ProductVariationFormState
}

export interface ProductVariationAuthoringLoadResult {
  state: ProductVariationFormState | null
  storageAvailable: boolean
}

function normalizeTargetPart(value: string): string {
  return encodeURIComponent(value.trim())
}

function migrateLegacyAmountInput(value: string): string {
  if (isPlainDecimalInput(value)) return value

  const trimmed = value.trim()
  if (!LEGACY_SCIENTIFIC_AMOUNT_PATTERN.test(trimmed)) return ""

  const amount = Number(trimmed)
  return Number.isFinite(amount) && amount >= 0
    ? formatProductAmountInput(amount)
    : ""
}

export function getProductDraftStorageKey(
  target: ProductDraftTarget
): string | null {
  const merchantPubkey = target.merchantPubkey.trim()
  if (!merchantPubkey) return null

  const draftScope = target.productAddressId?.trim()
    ? `edit:${normalizeTargetPart(target.productAddressId)}`
    : "create"
  return `${PRODUCT_DRAFT_STORAGE_PREFIX}:${normalizeTargetPart(merchantPubkey)}:${draftScope}`
}

export function parseStoredProductDraft(
  raw: string
): StoredProductDraft | null {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object") return null

    const candidate = parsed as {
      version?: unknown
      baseEventId?: unknown
      savedAt?: unknown
      form?: unknown
    }
    if (
      (candidate.version !== 1 &&
        candidate.version !== 2 &&
        candidate.version !== 3 &&
        candidate.version !== 4 &&
        candidate.version !== 5 &&
        candidate.version !== 6 &&
        candidate.version !== 7 &&
        candidate.version !== 8 &&
        candidate.version !== 9 &&
        candidate.version !== 10 &&
        candidate.version !== 11 &&
        candidate.version !== 12 &&
        candidate.version !== PRODUCT_DRAFT_VERSION) ||
      typeof candidate.savedAt !== "number" ||
      !Number.isFinite(candidate.savedAt) ||
      (candidate.baseEventId !== null &&
        typeof candidate.baseEventId !== "string") ||
      !candidate.form ||
      typeof candidate.form !== "object"
    ) {
      return null
    }

    const form = candidate.form as Record<string, unknown>
    const stringFields = [
      "title",
      "summary",
      "price",
      "currency",
      "shippingCost",
      "tags",
    ] as const
    if (stringFields.some((field) => typeof form[field] !== "string")) {
      return null
    }
    const images =
      candidate.version <= 6
        ? typeof form.imageUrl === "string"
          ? form.imageUrl
            ? [{ url: form.imageUrl }]
            : []
          : null
        : Array.isArray(form.images) &&
            form.images.every(
              (image) =>
                !!image &&
                typeof image === "object" &&
                typeof (image as { url?: unknown }).url === "string" &&
                ((image as { alt?: unknown }).alt === undefined ||
                  typeof (image as { alt?: unknown }).alt === "string")
            )
          ? form.images.map((image) => {
              const candidateImage = image as { url: string; alt?: string }
              return {
                url: candidateImage.url,
                ...(candidateImage.alt ? { alt: candidateImage.alt } : {}),
              }
            })
          : null
    if (!images) return null
    if (
      (form.format !== "physical" && form.format !== "digital") ||
      typeof form.usePresetShippingZone !== "boolean" ||
      typeof form.publicZapEnabled !== "boolean" ||
      (form.zapMessagePolicy !== "generic_only" &&
        form.zapMessagePolicy !== "custom")
    ) {
      return null
    }

    const shippingPricingMode =
      candidate.version === 1
        ? form.format === "physical" &&
          (form.shippingCost as string).trim().length === 0
          ? "coordinate_after_order"
          : "fixed"
        : form.shippingPricingMode === "fixed" ||
            form.shippingPricingMode === "coordinate_after_order" ||
            (candidate.version >= 11 &&
              form.shippingPricingMode === "weight_table")
          ? form.shippingPricingMode
          : null
    if (!shippingPricingMode) return null

    // Versions 4 and 5 existed in two shapes. Distinguish the one carrying an
    // explicit fulfillment field, but never trust that field on older versions.
    const hasFulfillmentDraftFields =
      candidate.version >= 6 ||
      ((candidate.version === 4 || candidate.version === 5) &&
        typeof form.fulfillment === "string")
    const fulfillment = hasFulfillmentDraftFields
      ? form.fulfillment === "digital" ||
        form.fulfillment === "ship" ||
        (form.fulfillment === "preserve" &&
          typeof candidate.baseEventId === "string")
        ? form.fulfillment
        : null
      : form.format === "digital"
        ? "digital"
        : "ship"
    if (!fulfillment) return null

    const price =
      candidate.version === 1
        ? migrateLegacyAmountInput(form.price as string)
        : (form.price as string)
    const shippingCost =
      candidate.version === 1
        ? migrateLegacyAmountInput(form.shippingCost as string)
        : (form.shippingCost as string)
    if (!isPlainDecimalInput(price) || !isPlainDecimalInput(shippingCost)) {
      return null
    }
    const stock =
      candidate.version >= 3 && typeof form.stock === "string" ? form.stock : ""
    if (!/^\d*$/.test(stock)) return null
    const variations =
      candidate.version >= 6 || form.variations !== undefined
        ? parseProductVariationFormState(form.variations, {
            migrateLegacyImageInput: candidate.version <= 6,
          })
        : createEmptyProductVariationForm()
    if (!variations) return null

    const listingAreaCountry =
      candidate.version >= 8 && typeof form.listingAreaCountry === "string"
        ? form.listingAreaCountry
        : ""
    const listingAreaState =
      candidate.version >= 9 && typeof form.listingAreaState === "string"
        ? form.listingAreaState
        : ""
    const listingAreaPlaceId =
      candidate.version >= 8 && form.listingAreaPlaceId !== undefined
        ? form.listingAreaPlaceId
        : null
    const originalListingAreaMode =
      candidate.version >= 8
        ? form.listingAreaMode
        : candidate.baseEventId
          ? "unchanged"
          : "clear"
    // Version 8 predates US state partitioning. Its US place ID cannot be
    // trusted without a state, so keep the country but clear that selection.
    const legacyUSSelection =
      candidate.version === 8 &&
      listingAreaCountry === "US" &&
      originalListingAreaMode === "selected"
    const listingAreaMode = legacyUSSelection
      ? "clear"
      : originalListingAreaMode
    const listingAreaDefault =
      candidate.version >= 10 &&
      form.listingAreaDefault &&
      typeof form.listingAreaDefault === "object"
        ? (form.listingAreaDefault as Record<string, unknown>)
        : null
    const validListingAreaDefault =
      !!listingAreaDefault &&
      typeof listingAreaDefault.location === "string" &&
      !!listingAreaDefault.location.trim() &&
      typeof listingAreaDefault.geohash === "string" &&
      /^[0123456789bcdefghjkmnpqrstuvwxyz]{4}$/.test(listingAreaDefault.geohash)
    const effectivePlaceId = legacyUSSelection ? null : listingAreaPlaceId
    if (
      (listingAreaCountry !== "" &&
        !isAcceptedListingAreaCountry(listingAreaCountry)) ||
      (listingAreaCountry === "US"
        ? listingAreaState !== "" &&
          !isAcceptedUSListingAreaState(listingAreaState)
        : listingAreaState !== "") ||
      (effectivePlaceId !== null &&
        (!Number.isSafeInteger(effectivePlaceId) ||
          Number(effectivePlaceId) <= 0)) ||
      (listingAreaMode !== "unchanged" &&
        listingAreaMode !== "default" &&
        listingAreaMode !== "selected" &&
        listingAreaMode !== "clear") ||
      (listingAreaMode === "default" && !validListingAreaDefault) ||
      (listingAreaMode === "selected" &&
        (!listingAreaCountry ||
          effectivePlaceId === null ||
          (listingAreaCountry === "US" && !listingAreaState)))
    )
      return null

    return {
      version: PRODUCT_DRAFT_VERSION,
      baseEventId: candidate.baseEventId,
      savedAt: candidate.savedAt,
      form: {
        title: form.title as string,
        summary: form.summary as string,
        listingAreaCountry,
        listingAreaState,
        listingAreaPlaceId: effectivePlaceId as number | null,
        listingAreaMode,
        ...(validListingAreaDefault
          ? {
              listingAreaDefault: {
                location: listingAreaDefault!.location as string,
                geohash: listingAreaDefault!.geohash as string,
              },
            }
          : {}),
        price,
        stock,
        variations,
        currency: form.currency as string,
        format: form.format,
        fulfillment,
        shippingPricingMode,
        shippingCost,
        ...(candidate.version >= 11
          ? Object.fromEntries(
              [
                "shippingWeightGrams",
                "shippingWeightAllowanceGrams",
                "shippingHandling",
                "shippingLengthCm",
                "shippingWidthCm",
                "shippingHeightCm",
              ]
                .filter((field) => typeof form[field] === "string")
                .map((field) => [field, form[field]])
            )
          : {}),
        ...(isShippingWeightUnit(form.shippingWeightUnit)
          ? { shippingWeightUnit: form.shippingWeightUnit }
          : {}),
        usePresetShippingZone: form.usePresetShippingZone,
        customShippingConfig: parseShippingConfig(
          JSON.stringify(form.customShippingConfig ?? null)
        ),
        publicZapEnabled: form.publicZapEnabled,
        zapMessagePolicy: form.zapMessagePolicy,
        images,
        tags: form.tags as string,
      },
    }
  } catch {
    return null
  }
}

export function getProductVariationAuthoringStorageKey(
  target: Pick<
    ProductVariationAuthoringTarget,
    "merchantPubkey" | "productAddressId"
  >
): string | null {
  const merchantPubkey = target.merchantPubkey.trim()
  const productAddressId = target.productAddressId.trim()
  if (!merchantPubkey || !productAddressId) return null

  return `${PRODUCT_VARIATION_AUTHORING_STORAGE_PREFIX}:${normalizeTargetPart(merchantPubkey)}:${normalizeTargetPart(productAddressId)}`
}

export function parseStoredProductVariationAuthoringState(
  raw: string
): StoredProductVariationAuthoringState | null {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object") return null
    const candidate = parsed as {
      version?: unknown
      rootEventId?: unknown
      state?: unknown
    }
    if (
      (candidate.version !== 1 &&
        candidate.version !== PRODUCT_VARIATION_AUTHORING_VERSION) ||
      typeof candidate.rootEventId !== "string"
    ) {
      return null
    }
    const state = parseProductVariationFormState(candidate.state, {
      migrateLegacyImageInput: candidate.version === 1,
    })
    if (!state) return null

    return {
      version: PRODUCT_VARIATION_AUTHORING_VERSION,
      rootEventId: candidate.rootEventId,
      state,
    }
  } catch {
    return null
  }
}
