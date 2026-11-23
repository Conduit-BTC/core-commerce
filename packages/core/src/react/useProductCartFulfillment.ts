import { useMemo } from "react"
import type { PricingRateInput } from "../protocol/pricing"
import type { Product } from "../protocol/catalog/model"
import {
  resolveProductCartFulfillment,
  type ProductCartFulfillmentResolution,
} from "../protocol/catalog/product-cart-fulfillment"

/** Ordinary shop fulfillment. */
export function useProductCartFulfillmentBatch(
  products: readonly Product[],
  _rateInput: PricingRateInput = null
) {
  void _rateInput
  const resolutionsByProductId = useMemo(
    () =>
      new Map<string, ProductCartFulfillmentResolution>(
        products.map((product) => [
          product.id,
          resolveProductCartFulfillment(product),
        ])
      ),
    [products]
  )
  return { resolutionsByProductId, isChecking: false }
}

export function useProductCartFulfillment(
  product: Product | null | undefined,
  rateInput: PricingRateInput = null
) {
  const products = useMemo(() => (product ? [product] : []), [product])
  const batch = useProductCartFulfillmentBatch(products, rateInput)
  return {
    resolution: product
      ? (batch.resolutionsByProductId.get(product.id) ?? null)
      : null,
    isChecking: false,
    candidateNaddr: undefined,
  }
}
