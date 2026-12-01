/** One merchant's order, as the order actions in this tab hold it. */
export interface OrderActionTarget {
  merchantPubkey: string
  orderId: string
}

// The Orders screen and the automatic payment check both accept orders and
// publish paid. These keep them off the same order at once in this tab, and
// keep either from publishing paid again once one of them did.
const runningOrders = new Set<string>()
const orderActionEndedAt = new Map<string, number>()
const paidOrders = new Set<string>()

const orderKey = (order: OrderActionTarget) =>
  JSON.stringify([order.merchantPubkey, order.orderId])

/** Hold the order for one action; false while another action holds it. */
function holdOrder(key: string): boolean {
  if (runningOrders.has(key)) return false
  runningOrders.add(key)
  return true
}

export function runExclusiveOrderAction<T>(
  lock: { current: boolean },
  action: () => Promise<T>
): Promise<T> {
  return runExclusiveOrderActionOn(lock, undefined, action)
}

/**
 * One Orders screen action at a time (`lock`), and none on an order the
 * automatic payment check is working on (`order`).
 */
export async function runExclusiveOrderActionOn<T>(
  lock: { current: boolean },
  order: OrderActionTarget | undefined,
  action: () => Promise<T>
): Promise<T> {
  if (lock.current) {
    throw new Error("Another order action is already in progress.")
  }
  const key = order && orderKey(order)
  if (key && !holdOrder(key))
    throw new Error(
      "The automatic payment check is confirming this order. Try again in a moment."
    )
  lock.current = true
  try {
    return await action()
  } finally {
    lock.current = false
    if (key) {
      runningOrders.delete(key)
      orderActionEndedAt.set(key, Date.now())
    }
  }
}

/**
 * The automatic payment check's turn on one order, or null when it must
 * leave the order alone: a screen action is running on it, one ended since
 * `readAt` (the check read the order before that action), or paid was
 * already published for it in this tab.
 */
export async function runBackgroundOrderAction<T>(
  order: OrderActionTarget,
  readAt: number,
  action: () => Promise<T>
): Promise<{ value: T } | null> {
  const key = orderKey(order)
  if (
    paidOrders.has(key) ||
    (orderActionEndedAt.get(key) ?? -1) >= readAt ||
    !holdOrder(key)
  )
    return null
  try {
    return { value: await action() }
  } finally {
    runningOrders.delete(key)
  }
}

/** Paid was published for the order in this tab. */
export function recordOrderPaid(order: OrderActionTarget): void {
  paidOrders.add(orderKey(order))
}

export function isOrderPaidHere(order: OrderActionTarget): boolean {
  return paidOrders.has(orderKey(order))
}
