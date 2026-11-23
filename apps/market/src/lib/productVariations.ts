import type { MarketProductFamily, Product } from "@conduit/core"

export interface ProductVariationAxisOption {
  value: string
  label: string
  soldOut: boolean
  disabled: boolean
}

export interface ProductVariationAxisModel {
  key: string
  label: string
  selectedValue: string
  options: ProductVariationAxisOption[]
}

export interface ProductVariationSelectorModel {
  axes: ProductVariationAxisModel[]
}

const SIZE_PRESENTATION_ORDER = new Map(
  ["xxs", "xs", "s", "m", "l", "xl", "xxl", "xxxl"].map((size, index) => [
    size,
    index,
  ])
)

const PRESENTATION_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
})

function titleCase(value: string): string {
  return value
    .trim()
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (character) => character.toUpperCase())
}

function getSpecificationValue(product: Product, key: string): string {
  return (
    product.specifications.find(
      (specification) =>
        specification.key.trim().toLowerCase() === key.toLowerCase()
    )?.value ?? ""
  )
}

export function getProductVariationSelectorModel(
  family: MarketProductFamily | undefined,
  selectedProduct: Product
): ProductVariationSelectorModel | null {
  if (!family || family.state !== "ready" || family.axes.length === 0) {
    return null
  }

  return {
    axes: family.axes.map((axis) => {
      const selectedValue = getSpecificationValue(selectedProduct, axis.key)
      const otherSelections = selectedProduct.specifications.filter(
        (specification) => specification.key.trim().toLowerCase() !== axis.key
      )
      const presentationValues = [...axis.values].sort((left, right) => {
        if (axis.key !== "size") {
          return PRESENTATION_COLLATOR.compare(left, right)
        }
        return (
          (SIZE_PRESENTATION_ORDER.get(left.trim().toLowerCase()) ??
            Number.MAX_SAFE_INTEGER) -
            (SIZE_PRESENTATION_ORDER.get(right.trim().toLowerCase()) ??
              Number.MAX_SAFE_INTEGER) ||
          PRESENTATION_COLLATOR.compare(left, right)
        )
      })
      const options = presentationValues.map((value) => {
        const compatible = family.children.filter((child) => {
          const hasValue =
            getSpecificationValue(child.product, axis.key).toLowerCase() ===
            value.toLowerCase()
          const matchesOthers = otherSelections.every(
            (selection) =>
              getSpecificationValue(
                child.product,
                selection.key
              ).toLowerCase() === selection.value.trim().toLowerCase()
          )
          return hasValue && matchesOthers
        })
        return {
          value,
          label: value,
          soldOut:
            compatible.length > 0 &&
            compatible.every((child) => child.product.stock === 0),
          disabled: compatible.length === 0,
        }
      })

      return {
        key: axis.key,
        label: titleCase(axis.label),
        selectedValue,
        options,
      }
    }),
  }
}
