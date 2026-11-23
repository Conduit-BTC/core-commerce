import type { OrderQueueTab } from "@conduit/core"
import { isOrderQueueTab } from "./order-phase"

export type MerchantOrdersSearch = {
  order?: string
  counterparty?: string
  queue?: OrderQueueTab
}

export function parseMerchantOrderSearch(
  search: Record<string, unknown>
): MerchantOrdersSearch {
  const order = search.order
  const queue = search.queue
  return {
    ...(typeof order === "string" && order.length > 0 ? { order } : {}),
    ...(typeof search.counterparty === "string" &&
    /^[0-9a-f]{64}$/.test(search.counterparty)
      ? { counterparty: search.counterparty }
      : {}),
    ...(isOrderQueueTab(queue) && queue !== "all" ? { queue } : {}),
  }
}
