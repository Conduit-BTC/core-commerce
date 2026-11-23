import type { ConduitDB } from "../../db"
import type { MerchantInventoryProduct } from "../../protocol/catalog"
import { parseProductEvent } from "../../legacy/products"
import { verifySignedEventBatches } from "../../platform-web/relay/relay-reader"
import {
  isValidSignedPublicNostrEvent,
  type SignedPublicNostrEvent,
} from "../../protocol/kernel"

type Coverage = "complete" | "partial" | "unavailable"

export type MerchantInventoryRecoveryResult =
  | {
      state: "ready"
      coverage: Coverage
      product: MerchantInventoryProduct
      alreadyCommitted: boolean
    }
  | {
      state: "unsafe_conflict"
      coverage: Coverage
      reason: "invalid_product"
    }

/**
 * First-use recovery from the exact signed product.
 * Existing committed inventory remains the writer's truth.
 */
export async function recoverMerchantInventoryProduct(input: {
  db: ConduitDB
  merchantPubkey: string
  productCoordinate: string
  signedProductEvent: SignedPublicNostrEvent
  authenticatedPubkey?: string | null
  shouldContinue?: () => boolean
  signal?: AbortSignal
}): Promise<MerchantInventoryRecoveryResult> {
  const { db, merchantPubkey, productCoordinate, signedProductEvent } = input
  const existing = await db.merchantInventoryProducts.get(productCoordinate)
  if (existing)
    return {
      state: "ready",
      coverage: "complete",
      product: existing,
      alreadyCommitted: true,
    }
  if (
    input.signal?.aborted ||
    input.shouldContinue?.() === false ||
    (input.authenticatedPubkey && input.authenticatedPubkey !== merchantPubkey)
  )
    throw new Error("Merchant recovery session changed")
  if (!isValidSignedPublicNostrEvent(signedProductEvent))
    return {
      state: "unsafe_conflict",
      coverage: "unavailable",
      reason: "invalid_product",
    }
  let source: ReturnType<typeof parseProductEvent>
  try {
    source = parseProductEvent(
      (await verifySignedEventBatches([signedProductEvent]))[0]!
    )
  } catch {
    return {
      state: "unsafe_conflict",
      coverage: "unavailable",
      reason: "invalid_product",
    }
  }
  const stockTags = signedProductEvent.tags.filter((tag) => tag[0] === "stock")
  if (
    source.id !== productCoordinate ||
    source.pubkey !== merchantPubkey ||
    source.type === "variable" ||
    stockTags.length > 1 ||
    (source.stock === undefined
      ? stockTags.length !== 0
      : stockTags.length !== 1 ||
        stockTags[0]?.length !== 2 ||
        stockTags[0][1] !== String(source.stock))
  )
    return {
      state: "unsafe_conflict",
      coverage: "unavailable",
      reason: "invalid_product",
    }
  if (
    input.signal?.aborted ||
    input.shouldContinue?.() === false ||
    (input.authenticatedPubkey && input.authenticatedPubkey !== merchantPubkey)
  )
    throw new Error("Merchant recovery session changed")
  return db.transaction("rw", db.merchantInventoryProducts, async () => {
    if (input.signal?.aborted || input.shouldContinue?.() === false)
      throw new Error("Merchant recovery session changed")
    const current = await db.merchantInventoryProducts.get(productCoordinate)
    if (current)
      return {
        state: "ready" as const,
        coverage: "complete" as const,
        product: current,
        alreadyCommitted: true,
      }
    const product: MerchantInventoryProduct = {
      coordinate: productCoordinate,
      merchantPubkey,
      stock: source.stock,
      revision: 0,
      sourceProductEvent: signedProductEvent,
      signedProductEvent,
      publicationJobs: [],
    }
    await db.merchantInventoryProducts.add(product)
    return {
      state: "ready" as const,
      coverage: "complete" as const,
      product,
      alreadyCommitted: false,
    }
  })
}
