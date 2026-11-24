/** The public zap note: the item count, and the shop's address when it has one. */
export function buildAnonZapCheckoutContent(
  itemCount: number,
  shopUrl?: string | null
): string {
  if (!Number.isSafeInteger(itemCount) || itemCount < 1) {
    throw new Error("Anonymous zap item count is invalid.")
  }
  return `Zapped out ${itemCount} ${itemCount === 1 ? "item" : "items"}${
    shopUrl ? ` at ${shopUrl}/` : ""
  }`
}
