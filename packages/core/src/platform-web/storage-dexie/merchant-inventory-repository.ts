import type { MerchantInventoryProduct } from "../../protocol/catalog"
import type { SignedPublicNostrEvent } from "../../protocol/kernel"
import type { ConduitDB } from "./database"

export function getMerchantInventoryProductRowForRecovery(
  db: ConduitDB,
  productCoordinate: string
) {
  return db.merchantInventoryProducts.get(productCoordinate)
}

export function recoverMerchantInventoryProductTransaction(
  db: ConduitDB,
  input: { shouldContinue?: () => boolean; signal?: AbortSignal },
  productCoordinate: string,
  merchantPubkey: string,
  source: Pick<MerchantInventoryProduct, "stock">,
  signedProductEvent: SignedPublicNostrEvent
) {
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
