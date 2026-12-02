import type { ProductSignerRequestProgress } from "@conduit-markets/core"

export function getProductSignerRequestMessage(
  progress: ProductSignerRequestProgress
): string {
  const action =
    progress.kind === "shipping"
      ? "Approve shipping details"
      : progress.kind === "deletion"
        ? "Approve product removal"
        : "Approve product"
  return `${action} — ${progress.current} of ${progress.total}`
}
