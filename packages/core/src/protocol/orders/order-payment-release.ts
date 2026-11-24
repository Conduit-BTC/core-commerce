import type { MerchantOrderDelivery } from "./merchant-order-delivery"
import type { OrderSchema } from "./order-schema"

export interface MerchantPaymentConfirmationInput {
  merchantPubkey: string
  buyerPubkey: string
  orderId: string
  delivery: MerchantOrderDelivery
  order: OrderSchema | null
  authenticatedPubkey?: string | null
  shouldContinue?: () => boolean
}
