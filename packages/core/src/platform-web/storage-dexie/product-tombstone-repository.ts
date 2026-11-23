import { liveQuery } from "dexie"
import type { CachedProductTombstone } from "../../protocol/catalog"
import { selectCachedProductTombstoneUpdates } from "../../protocol/catalog/cached-product-tombstone"
import type { SignedPublicNostrEvent } from "../../protocol/kernel"
import { selectShippingTombstoneUpdates } from "../../protocol/shipping/cached-shipping-tombstone"
import { db } from "./database"

export function bulkGetProductTombstoneRows(targetIds: readonly string[]) {
  return db.productTombstones.bulkGet([...targetIds])
}

export function getExactEventProductTombstoneRow(
  event: Pick<SignedPublicNostrEvent, "pubkey" | "id">
) {
  return db.productTombstones.get(`e:${event.pubkey}:${event.id}`)
}

export function storeCachedShippingTombstonesTransaction(
  helpers: {
    isValidCachedShippingTombstone: (row: CachedProductTombstone) => boolean
  },
  ids: string[],
  priorRows: CachedProductTombstone[],
  rows: CachedProductTombstone[]
) {
  const { isValidCachedShippingTombstone } = helpers
  return db.transaction("rw", db.productTombstones, async () => {
    const existingRows = (await db.productTombstones.bulkGet(ids)).filter(
      (row): row is CachedProductTombstone => row !== undefined
    )
    if (JSON.stringify(existingRows) !== JSON.stringify(priorRows))
      throw new Error("Fixed shipping deletion evidence changed during read")
    const rowsToStore = selectShippingTombstoneUpdates(
      rows,
      priorRows.filter(isValidCachedShippingTombstone)
    )
    if (rowsToStore.length > 0) {
      await db.productTombstones.bulkPut(rowsToStore)
    }
  })
}

export function loadCachedProductTombstoneRowsByMerchantPubkey(
  merchantPubkey: string
) {
  return db.productTombstones.where("pubkey").equals(merchantPubkey).toArray()
}

export function loadCachedProductTombstoneRowsByAuthorPubkeys(
  authorPubkeys: readonly string[]
) {
  return db.productTombstones
    .where("pubkey")
    .anyOf(authorPubkeys as string[])
    .toArray()
}

export function loadAllCachedProductTombstoneRows() {
  return db.productTombstones.toArray()
}

export function storeCachedProductTombstonesTransaction(
  ids: string[],
  rows: CachedProductTombstone[]
) {
  return db.transaction("rw", db.productTombstones, async () => {
    const existingRows = (await db.productTombstones.bulkGet(ids)).filter(
      (row): row is CachedProductTombstone => row !== undefined
    )
    const rowsToStore = selectCachedProductTombstoneUpdates(rows, existingRows)
    if (rowsToStore.length > 0) {
      await db.productTombstones.bulkPut(rowsToStore)
    }
    // An older incoming row may cause no write. Still publish the stronger
    // persisted winner before a retained catalog can project this observation.
    return [...existingRows, ...rowsToStore]
  })
}

export function observeCachedProductTombstones(helpers: {
  loadCachedProductTombstones: (
    merchantPubkey?: string,
    authorPubkeys?: readonly string[]
  ) => Promise<CachedProductTombstone[]>
}) {
  const { loadCachedProductTombstones } = helpers
  return liveQuery(() => loadCachedProductTombstones())
}
