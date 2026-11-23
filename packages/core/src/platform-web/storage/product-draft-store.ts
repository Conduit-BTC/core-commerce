import type { MerchantProductFormValues } from "../../protocol/catalog/product-form"
import type { ProductVariationFormState } from "../../protocol/catalog/product-variation-form"
import {
  PRODUCT_DRAFT_VERSION,
  PRODUCT_VARIATION_AUTHORING_VERSION,
  type ProductDraftTarget,
  type StoredProductDraft,
  type ProductDraftLoadResult,
  type ProductVariationAuthoringTarget,
  type StoredProductVariationAuthoringState,
  type ProductVariationAuthoringLoadResult,
  getProductDraftStorageKey,
  parseStoredProductDraft,
  getProductVariationAuthoringStorageKey,
  parseStoredProductVariationAuthoringState,
} from "../../protocol/catalog/product-draft"

const CLEARED_PRODUCT_DRAFT_MARKER = "conduit:product-draft-cleared:v1"

function getBrowserStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage
  } catch {
    return null
  }
}

export function loadProductDraft(
  target: ProductDraftTarget,
  storage: Storage | null = getBrowserStorage()
): ProductDraftLoadResult {
  const storageKey = getProductDraftStorageKey(target)
  if (!storageKey || !storage) {
    return { draft: null, storageAvailable: false }
  }

  try {
    const raw = storage.getItem(storageKey)
    if (!raw) return { draft: null, storageAvailable: true }
    if (raw === CLEARED_PRODUCT_DRAFT_MARKER) {
      return { draft: null, storageAvailable: true }
    }

    const stored = parseStoredProductDraft(raw)
    const expectedBaseEventId = target.productAddressId?.trim()
      ? (target.baseEventId?.trim() ?? null)
      : null
    if (!stored || stored.baseEventId !== expectedBaseEventId) {
      storage.removeItem(storageKey)
      return { draft: null, storageAvailable: true }
    }

    return { draft: stored.form, storageAvailable: true }
  } catch {
    return { draft: null, storageAvailable: false }
  }
}

export function saveProductDraft(
  target: ProductDraftTarget,
  form: MerchantProductFormValues,
  storage: Storage | null = getBrowserStorage()
): boolean {
  const storageKey = getProductDraftStorageKey(target)
  if (!storageKey || !storage) return false

  try {
    const stored: StoredProductDraft = {
      version: PRODUCT_DRAFT_VERSION,
      baseEventId: target.productAddressId?.trim()
        ? (target.baseEventId?.trim() ?? null)
        : null,
      savedAt: Date.now(),
      form,
    }
    storage.setItem(storageKey, JSON.stringify(stored))
    return true
  } catch {
    return false
  }
}

export function clearProductDraft(
  target: ProductDraftTarget,
  storage: Storage | null = getBrowserStorage()
): boolean {
  const storageKey = getProductDraftStorageKey(target)
  if (!storageKey || !storage) return false

  try {
    storage.removeItem(storageKey)
    return true
  } catch {
    try {
      storage.setItem(storageKey, CLEARED_PRODUCT_DRAFT_MARKER)
      return true
    } catch {
      return false
    }
  }
}

export function loadProductVariationAuthoringState(
  target: ProductVariationAuthoringTarget,
  storage: Storage | null = getBrowserStorage()
): ProductVariationAuthoringLoadResult {
  const storageKey = getProductVariationAuthoringStorageKey(target)
  if (!storageKey || !storage) {
    return { state: null, storageAvailable: false }
  }

  try {
    const raw = storage.getItem(storageKey)
    if (!raw) return { state: null, storageAvailable: true }
    const stored = parseStoredProductVariationAuthoringState(raw)
    if (!stored || stored.rootEventId !== target.rootEventId.trim()) {
      return { state: null, storageAvailable: true }
    }
    return { state: stored.state, storageAvailable: true }
  } catch {
    return { state: null, storageAvailable: false }
  }
}

export function saveProductVariationAuthoringState(
  target: ProductVariationAuthoringTarget,
  state: ProductVariationFormState,
  storage: Storage | null = getBrowserStorage()
): boolean {
  const storageKey = getProductVariationAuthoringStorageKey(target)
  const rootEventId = target.rootEventId.trim()
  if (!storageKey || !rootEventId || !storage) return false

  try {
    const stored: StoredProductVariationAuthoringState = {
      version: PRODUCT_VARIATION_AUTHORING_VERSION,
      rootEventId,
      state,
    }
    storage.setItem(storageKey, JSON.stringify(stored))
    return true
  } catch {
    return false
  }
}

export function clearProductVariationAuthoringState(
  target: Pick<
    ProductVariationAuthoringTarget,
    "merchantPubkey" | "productAddressId"
  >,
  storage: Storage | null = getBrowserStorage()
): boolean {
  const storageKey = getProductVariationAuthoringStorageKey(target)
  if (!storageKey || !storage) return false

  try {
    storage.removeItem(storageKey)
    return true
  } catch {
    return false
  }
}

export class ProductDraftStore {
  private readonly suppressedStorageKeys = new Set<string>()

  constructor(private readonly storage?: Storage | null) {}

  load(target: ProductDraftTarget): ProductDraftLoadResult {
    const storageKey = getProductDraftStorageKey(target)
    if (storageKey && this.suppressedStorageKeys.has(storageKey)) {
      const cleared = clearProductDraft(target, this.storage)
      if (cleared) this.suppressedStorageKeys.delete(storageKey)
      return { draft: null, storageAvailable: cleared }
    }

    return loadProductDraft(target, this.storage)
  }

  save(target: ProductDraftTarget, form: MerchantProductFormValues): boolean {
    const saved = saveProductDraft(target, form, this.storage)
    const storageKey = getProductDraftStorageKey(target)
    if (saved && storageKey) this.suppressedStorageKeys.delete(storageKey)
    return saved
  }

  clear(target: ProductDraftTarget): boolean {
    const cleared = clearProductDraft(target, this.storage)
    const storageKey = getProductDraftStorageKey(target)
    if (storageKey) {
      if (cleared) {
        this.suppressedStorageKeys.delete(storageKey)
      } else {
        this.suppressedStorageKeys.add(storageKey)
      }
    }
    return cleared
  }
}
