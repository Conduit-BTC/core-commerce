// Merchant order acceptance match: whether a saved stock decision belongs to exactly this order.

import { merchantOrderAcceptanceBindings } from "./merchant-order-acceptance-bindings"
import type { MerchantInventoryAcceptedOrder } from "./model"
import { orderSchema, type OrderSchema } from "./order-schema"

/** A saved stock decision authorizes only its original order, not an ID alias. */
export function matchesMerchantOrderAcceptance(
  accepted: MerchantInventoryAcceptedOrder,
  candidate: OrderSchema
): boolean {
  const parsed = orderSchema.safeParse(candidate)
  if (!parsed.success) return false
  const binding = merchantOrderAcceptanceBindings(parsed.data)
  return (
    accepted.orderId === parsed.data.id &&
    accepted.merchantPubkey === parsed.data.merchantPubkey &&
    accepted.identityBinding === binding.identityBinding &&
    accepted.termsBinding === binding.termsBinding
  )
}
