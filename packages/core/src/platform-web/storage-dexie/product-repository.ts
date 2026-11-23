import { liveQuery } from "dexie"
import type { CachedProduct } from "../../protocol/catalog"
import { uniqueRelayUrls } from "../../protocol/catalog/merchant-listing-delivery-rules"
import { db } from "./database"

export async function loadCachedSellerPubkeys(
  pubkeys: readonly string[]
): Promise<Set<string>> {
  if (pubkeys.length === 0) return new Set()
  const rows = await db.products
    .where("pubkey")
    .anyOf([...pubkeys])
    .toArray()
  return new Set(rows.map((row) => row.pubkey))
}

export function loadCachedProductRowsByMerchantPubkey(merchantPubkey: string) {
  return db.products.where("pubkey").equals(merchantPubkey).toArray()
}

export function loadCachedProductRowsByAuthorPubkeys(
  authorPubkeys: readonly string[]
) {
  return db.products
    .where("pubkey")
    .anyOf(authorPubkeys as string[])
    .toArray()
}

export function loadAllCachedProductRows() {
  return db.products.toArray()
}

export function bulkGetCachedProductRows(ids: string[]) {
  return db.products.bulkGet(ids)
}

export function loadCachedProductRowsByAuthorsMatching(
  selectedAuthors: readonly string[],
  matches: (row: CachedProduct) => boolean
) {
  return db.products
    .where("pubkey")
    .anyOf([...selectedAuthors])
    .filter(matches)
    .toArray()
}

export function observeReadmittedCachedProductRows(
  helpers: {
    readmitProductRows: (
      rows: readonly CachedProduct[]
    ) => Promise<CachedProduct[]>
  },
  load: () => Promise<CachedProduct[]>
) {
  const { readmitProductRows } = helpers
  return liveQuery(async () => readmitProductRows(await load()))
}

/**
 * `selection.selectedRows` is written inside the transaction, before the
 * write, so the caller sees the selected rows whether or not the write
 * succeeds.
 */
export function storeCachedProductsTransaction(
  helpers: {
    selectCachedProductUpdates: (
      rows: CachedProduct[],
      existingRows: CachedProduct[]
    ) => CachedProduct[]
    retainLocalProductRevisionEvidence: (rows: CachedProduct[]) => void
  },
  ids: string[],
  expected: string,
  rows: CachedProduct[],
  admittedRows: CachedProduct[],
  selection: { selectedRows: CachedProduct[] }
) {
  const { selectCachedProductUpdates, retainLocalProductRevisionEvidence } =
    helpers
  return db.transaction("rw", db.products, async () => {
    const current = await db.products.bulkGet(ids)
    if (JSON.stringify(current) !== expected) return false
    const rowsToStore = selectCachedProductUpdates(rows, admittedRows)
    selection.selectedRows = [...admittedRows, ...rowsToStore]
    retainLocalProductRevisionEvidence(selection.selectedRows)
    if (rowsToStore.length > 0) await db.products.bulkPut(rowsToStore)
    return true
  })
}

export function mergeCachedProductSourceRelayUrlsTransaction(
  addressId: string,
  sourceRelayUrls: readonly string[]
) {
  return db.transaction("rw", db.products, async () => {
    const row = await db.products.get(addressId)
    if (row) {
      await db.products.put({
        ...row,
        sourceRelayUrls: uniqueRelayUrls([
          ...(row.sourceRelayUrls ?? []),
          ...sourceRelayUrls,
        ]),
      })
    }
  })
}
