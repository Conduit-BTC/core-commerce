import type { OrderSchema } from "../../protocol/orders/order-schema"
import { merchantAcceptanceBinding } from "../../platform-web/storage-dexie/merchant-acceptance-privacy"

type OrderIdentity = Pick<OrderSchema, "id" | "buyerPubkey" | "merchantPubkey">
const identityBinding = (order: OrderIdentity) =>
  JSON.stringify([order.id, order.buyerPubkey, order.merchantPubkey])

export function merchantOrderAcceptanceBindings(order: OrderSchema) {
  return {
    identityBinding: merchantAcceptanceBinding(
      "identity",
      identityBinding(order)
    ),
    termsBinding: merchantAcceptanceBinding("terms", JSON.stringify(order)),
  }
}
