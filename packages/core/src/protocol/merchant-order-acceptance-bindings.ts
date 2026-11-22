import type { OrderSchema } from "../schemas"
import { merchantAcceptanceBinding } from "./merchant-acceptance-privacy"

type OrderIdentity = Pick<OrderSchema, "id" | "buyerPubkey" | "merchantPubkey">
const identityBinding = (order: OrderIdentity) =>
  JSON.stringify([order.id, order.buyerPubkey, order.merchantPubkey])

export function merchantOccurrenceAcceptanceBindings(order: OrderSchema) {
  return {
    identityBinding: merchantAcceptanceBinding(
      "identity",
      identityBinding(order)
    ),
    termsBinding: merchantAcceptanceBinding("terms", JSON.stringify(order)),
  }
}
