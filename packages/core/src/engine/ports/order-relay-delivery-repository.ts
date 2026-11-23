import type { OrderLifecycle } from "../../db"

export type OrderRelayDeliveryStageResult = {
  lifecycle: OrderLifecycle
  inserted: boolean
}

export interface OrderRelayDeliveryRepository {
  get(orderId: string): Promise<OrderLifecycle | undefined>
  list(buyerPubkey: string): Promise<OrderLifecycle[]>
  update(
    orderId: string,
    updater: (current: OrderLifecycle) => OrderLifecycle
  ): Promise<OrderLifecycle | undefined>
  stage?(
    record: OrderLifecycle,
    assertCompatible: (current: OrderLifecycle) => void
  ): Promise<OrderRelayDeliveryStageResult>
}
