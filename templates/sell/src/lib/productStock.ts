import {
  config,
  type ProductFamilyInventorySummary,
} from "@conduit-markets/core"

interface ProductStockDisplay {
  label: string
  variant: "success" | "warning" | "error" | "neutral"
}

/**
 * A listing's stock label. At or below `lowStockWarning` (the store setting
 * `inventory.lowStockWarning`; 0 never warns) it is a warning.
 */
export function getProductStockDisplay(
  stock: number | undefined,
  lowStockWarning = config.inventory.lowStockWarning
): ProductStockDisplay {
  if (typeof stock !== "number") {
    return { label: "Stock not tracked", variant: "neutral" }
  }
  if (stock === 0) return { label: "Sold out", variant: "error" }
  if (stock <= lowStockWarning) {
    return { label: `${stock} left`, variant: "warning" }
  }
  return { label: `${stock} in stock`, variant: "success" }
}

export function getProductFamilyStockDisplay(
  summary: ProductFamilyInventorySummary
): ProductStockDisplay {
  if (summary.availability === "unavailable") {
    return { label: "No purchasable variants", variant: "error" }
  }
  if (summary.tracking === "untracked") {
    return { label: "Stock not tracked", variant: "neutral" }
  }
  if (summary.tracking === "partial") {
    return summary.availability === "sold_out"
      ? { label: "Sold out", variant: "error" }
      : { label: "Partially tracked", variant: "warning" }
  }
  return getProductStockDisplay(summary.totalStock)
}
