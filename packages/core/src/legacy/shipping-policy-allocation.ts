import {
  convertShippingMinor,
  type ShippingPolicyQuote,
} from "../protocol/shipping/shipping-policy-quote"

/** One canonical whole-line allocation rule used by pricing. */
export function allocateShippingPolicySats(
  quote: ShippingPolicyQuote
): ReadonlyMap<string, number> {
  const unavailable = (): never => {
    throw new Error("Shipping policy allocation is unavailable.")
  }
  const amount =
    quote.amountSats ??
    convertShippingMinor(quote.amountMinor, quote.currency, "SATS")
  const totalQuantity = quote.items.reduce(
    (sum, item) => sum + item.quantity,
    0
  )
  if (
    !Number.isSafeInteger(amount) ||
    amount < 0 ||
    !Number.isSafeInteger(totalQuantity) ||
    totalQuantity <= 0 ||
    quote.items.some(
      (item) => !Number.isSafeInteger(item.quantity) || item.quantity <= 0
    )
  )
    unavailable()
  const ordered = [...quote.items].sort((a, b) =>
    a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0
  )
  const result = new Map(
    ordered.map((item) => [
      item.productId,
      Number((BigInt(amount) * BigInt(item.quantity)) / BigInt(totalQuantity)),
    ])
  )
  if (result.size !== ordered.length) unavailable()
  let remaining =
    amount - [...result.values()].reduce((sum, value) => sum + value, 0)
  for (const item of ordered) {
    if (remaining-- <= 0) break
    result.set(item.productId, result.get(item.productId)! + 1)
  }
  return result
}
