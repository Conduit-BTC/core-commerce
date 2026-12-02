import type { OrderRelayDeliveryRepository } from "../../engine/ports/order-relay-delivery-repository"
import { db, type ConduitDB } from "./database"

export function createOrderRelayDeliveryRepository(
  database: ConduitDB = db
): OrderRelayDeliveryRepository {
  return {
    get: async (orderId) => database.orderLifecycles.get(orderId),
    list: async (buyerPubkey) =>
      database.orderLifecycles
        .where("buyerPubkey")
        .equals(buyerPubkey)
        .toArray(),
    update: async (orderId, updater) =>
      database.transaction("rw", database.orderLifecycles, async () => {
        const current = await database.orderLifecycles.get(orderId)
        if (!current) return undefined
        const next = updater(current)
        // An updater returns the row it was given when nothing changes.
        if (next !== current) await database.orderLifecycles.put(next)
        return next
      }),
    stage: async (record, assertCompatible) =>
      database.transaction("rw", database.orderLifecycles, async () => {
        const current = await database.orderLifecycles.get(record.orderId)
        if (current) {
          assertCompatible(current)
          return { lifecycle: current, inserted: false }
        }
        await database.orderLifecycles.put(record)
        return { lifecycle: record, inserted: true }
      }),
    discard: async (orderId, canDiscard) =>
      database.transaction(
        "rw",
        [database.orderLifecycles, database.paymentAttempts],
        async () => {
          const current = await database.orderLifecycles.get(orderId)
          if (!current || !canDiscard(current)) return false
          const attempts = await database.paymentAttempts
            .where("orderId")
            .equals(orderId)
            .count()
          if (attempts > 0) return false
          await database.orderLifecycles.delete(orderId)
          return true
        }
      ),
  }
}
