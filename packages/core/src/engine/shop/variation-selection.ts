import type { Product } from "../../protocol/catalog/model"
import {
  getDefaultProductSelection,
  type MarketProductFamily,
} from "../../protocol/catalog/variation-selection"
import { decodeProductReference } from "../catalog/product-reference"

export function getProductSelection(
  product: Product,
  family: MarketProductFamily | undefined,
  selectedProductId?: string
): Product {
  let decodedProductId = selectedProductId
  try {
    decodedProductId = selectedProductId
      ? decodeURIComponent(selectedProductId)
      : selectedProductId
  } catch {
    // Preserve the raw route value when it is not valid percent encoding.
  }
  const canonicalProductId = selectedProductId
    ? (decodeProductReference(selectedProductId)?.addressId ?? decodedProductId)
    : selectedProductId

  return (
    family?.children.find(
      (candidate) =>
        candidate.product.id === selectedProductId ||
        candidate.product.id === decodedProductId ||
        candidate.product.id === canonicalProductId ||
        candidate.addressId === selectedProductId ||
        candidate.addressId === decodedProductId ||
        candidate.addressId === canonicalProductId
    )?.product ?? getDefaultProductSelection(product, family)
  )
}
