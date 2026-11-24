export function buildAnonZapCheckoutContent(itemCount: number): string {
  if (!Number.isSafeInteger(itemCount) || itemCount < 1) {
    throw new Error("Anonymous zap item count is invalid.")
  }
  return `Zapped out ${itemCount} ${
    itemCount === 1 ? "item" : "items"
  } at https://shop.conduit.market/`
}
