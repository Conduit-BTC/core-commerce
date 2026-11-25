import { liveQuery } from "dexie"
import type { CommerceInboxStore } from "./commerce-inbox-store"
import type { InboxRangeRow } from "../../protocol/messaging/inbox-store-model"

export function observeCommerceInboxTables(store: CommerceInboxStore) {
  return liveQuery(() =>
    Promise.all([
      store.database.commerceInboxRecords
        .where("accountPubkey")
        .equals(store.principal)
        .toArray(),
      store.database.commerceInboxWrappers
        .where("accountPubkey")
        .equals(store.principal)
        .toArray(),
      store.database.commerceInboxDeliveries
        .where("accountPubkey")
        .equals(store.principal)
        .toArray(),
      store.database.commerceInboxRanges
        .where("accountPubkey")
        .equals(store.principal)
        .toArray(),
    ])
  )
}

export function loadCommerceInboxRangeRows(store: CommerceInboxStore) {
  return store.database.commerceInboxRanges
    .where("accountPubkey")
    .equals(store.principal)
    .toArray()
}

export function loadCommerceInboxDeliveryRows(store: CommerceInboxStore) {
  return store.database.commerceInboxDeliveries
    .where("accountPubkey")
    .equals(store.principal)
    .toArray()
}

export function getCommerceInboxRangeRow(
  store: CommerceInboxStore,
  id: string
) {
  return store.database.commerceInboxRanges.get(id)
}

export function reconcileRecentHistoryTransaction(
  this: { assertCurrent(): void; readonly store: CommerceInboxStore },
  id: string,
  recentReadKey: string,
  restart: boolean,
  relayUrl: string,
  result: { events: readonly unknown[] }
) {
  const ranges = this.store.database.commerceInboxRanges
  return this.store.database.transaction("rw", ranges, async () => {
    this.assertCurrent()
    const stored = await ranges.get(id)
    if (stored?.recentReadKey === recentReadKey) return
    // A changed capped/incomplete window may conceal a gap above the saved
    // cursor. Revisit from the top; unchanged windows preserve paging progress.
    // A first window seeds the source's range row, complete or not.
    await ranges.put({
      ...(stored ?? {
        id,
        accountPubkey: this.store.principal,
        relayUrl,
        status: "partial" as const,
        observedAt: Date.now(),
        observedCount: result.events.length,
        historyAttempted: false,
      }),
      ...(restart
        ? {
            until: undefined,
            status: "partial" as const,
            pageCount: 0,
            observedAt: Date.now(),
            observedCount: result.events.length,
          }
        : {}),
      recentReadKey,
      revision: (stored?.revision ?? 0) + 1,
    })
    this.assertCurrent()
  })
}

export function loadOlderPageTransaction(
  this: { assertCurrent(): void; readonly store: CommerceInboxStore },
  id: string,
  stored: InboxRangeRow | undefined,
  relayUrl: string,
  page: {
    status: InboxRangeRow["status"]
    nextCursor: { until: number } | null
    range: { observedCount: number }
  },
  completedPage: boolean,
  pageStatus: InboxRangeRow["status"],
  admissionRejected: boolean
) {
  const ranges = this.store.database.commerceInboxRanges
  return this.store.database.transaction("rw", ranges, async () => {
    this.assertCurrent()
    const current = await ranges.get(id)
    // Another tab or a recent sync may have replaced this frontier while
    // the page was in flight. Keep its observations, but not its cursor.
    if ((current?.revision ?? 0) !== (stored?.revision ?? 0)) return
    await ranges.put({
      ...stored,
      id,
      accountPubkey: this.store.principal,
      relayUrl,
      until:
        page.status === "source_eose"
          ? undefined
          : (page.nextCursor?.until ?? stored?.until),
      pageCount:
        stored?.status === "source_eose"
          ? 1
          : (stored?.pageCount ?? 0) + (completedPage ? 1 : 0),
      status: pageStatus,
      admissionRejected: admissionRejected ? true : undefined,
      historyAttempted: true,
      observedAt: Date.now(),
      observedCount: page.range.observedCount,
      revision: (stored?.revision ?? 0) + 1,
    })
    this.assertCurrent()
  })
}
