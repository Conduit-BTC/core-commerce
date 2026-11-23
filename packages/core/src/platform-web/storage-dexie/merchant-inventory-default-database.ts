// Merchant inventory reads and calls made with the default database.
import { db, type ConduitDB } from "./database"

export function withDefaultDatabase<I extends { db: ConduitDB }, R>(
  operation: ((input: I) => R) &
    ((input: { db: ConduitDB } & Omit<I, "db">) => R),
  input: Omit<I, "db">
): R {
  return operation({ db, ...input })
}

export function getMerchantInventoryAcceptedOrderRowByOrderId(input: {
  orderId: string
}) {
  return db.merchantInventoryAcceptedOrders.get(input.orderId)
}

export function getMerchantInventoryAcceptedOrderRowForOrder(order: {
  id: string
}) {
  return db.merchantInventoryAcceptedOrders.get(order.id)
}

export function getMerchantInventoryProductRowForOrderItem(item: {
  productId: string
}) {
  return db.merchantInventoryProducts.get(item.productId)
}
