import { type CommerceResult, getMerchantStorefront } from "../catalog/commerce"
import type { Product } from "../../protocol/catalog/model"

export async function fetchStoreProducts(
  pubkey: string,
  accountPubkey?: string | null,
  authenticatedPubkey?: string | null,
  shouldContinue?: () => boolean
): Promise<CommerceResult<Product[]>> {
  const result = await getMerchantStorefront({
    merchantPubkey: pubkey,
    accountPubkey,
    authenticatedPubkey,
    shouldContinue,
  })
  return {
    data: result.data.map((record) => record.product),
    meta: result.meta,
  }
}
