import {
  createCartItemFromProduct,
  type CartItem,
  type CartItemFulfillment,
} from "../cart/cart-model"
import type { Product } from "./model"
import { getProductImageCandidates } from "./product-event"
import {
  resolvePurchasableSelection,
  type PreparedProductFamily,
} from "./product-family"
import type { CommerceProductRecord } from "./product-selection"

export type MarketProductFamily = PreparedProductFamily<CommerceProductRecord>

export function getDefaultProductSelection(
  product: Product,
  family?: MarketProductFamily
): Product {
  if (product.type !== "variable" || !family || family.state !== "ready") {
    return product
  }
  return (
    family.children.find((child) => child.product.stock !== 0)?.product ??
    family.children[0]?.product ??
    product
  )
}

export function getProductSelectionForAxisValue(
  family: MarketProductFamily,
  selectedProduct: Product,
  axisKey: string,
  value: string
): Product | null {
  const specifications = selectedProduct.specifications.map((specification) =>
    specification.key.trim().toLowerCase() === axisKey
      ? { ...specification, value }
      : specification
  )
  const result = resolvePurchasableSelection(
    { kind: "family", family },
    { specifications }
  )
  return result.status === "selected" ? result.record.product : null
}

export function getProductSelectionImages(
  product: Product,
  selectedProduct: Product
): Array<{ url: string; alt?: string }> {
  const selectedImages = getProductImageCandidates(selectedProduct)
  if (selectedImages.length > 0) return selectedImages

  const parentImages = getProductImageCandidates(product)
  if (parentImages.length > 0) return parentImages
  return []
}

export function cartItemInputFromProductSelection(
  product: Product,
  selectedProduct: Product,
  fulfillment?: CartItemFulfillment
): Omit<CartItem, "quantity"> {
  return {
    ...createCartItemFromProduct(selectedProduct, fulfillment),
    familyProductId:
      selectedProduct.type === "variation"
        ? selectedProduct.parentProductId
        : undefined,
    selectedSpecifications:
      selectedProduct.type === "variation"
        ? [...selectedProduct.specifications]
        : undefined,
    image: getProductSelectionImages(product, selectedProduct)[0]?.url,
  }
}
