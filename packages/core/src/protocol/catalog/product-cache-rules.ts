// Product cache rules: the cache read options, the local revision and deletion snapshot shapes, and the NIP-09 deletion frontier merge and filter.

import type { SignedPublicNostrEvent } from "../kernel"
import { type CommerceProductRecord } from "./product-selection"
import {
  isProductDeletedByNip09,
  productDeletionAddressKey,
  productDeletionEventKey as scopedProductDeletionEventKey,
  type ProductDeletionEvidence,
} from "./product-deletion"

export interface CachedProductReadOptions {
  includeStale?: boolean
  includeMarketHidden?: boolean
}

export function toEventCreatedAtSeconds(
  event: Pick<SignedPublicNostrEvent, "created_at">
): number {
  return event.created_at ?? 0
}

/** Selected local product revisions, scoped to a retained catalog's dependencies. */
export type LocalProductRevisionSnapshot = Readonly<{
  status: "loading" | "ready" | "unavailable"
  records: readonly CommerceProductRecord[]
}>

/** Local signed deletion evidence shared by retained query projections. */
export type LocalProductDeletionSnapshot = Readonly<{
  status: "loading" | "ready" | "unavailable"
  revision: number
  evidence: readonly ProductDeletionEvidence[]
}>

export function mergeDeletionTimestamps(
  ...frontiers: readonly DeletionTimestamps[]
): DeletionTimestamps {
  const byEventId = new Map<string, ProductDeletionEvidence>()
  const byAddressId = new Map<string, ProductDeletionEvidence>()

  for (const frontier of frontiers) {
    for (const [key, evidence] of frontier.byEventId) {
      setLatestDeletionEvidence(byEventId, key, evidence)
    }
    for (const [key, evidence] of frontier.byAddressId) {
      setLatestDeletionEvidence(byAddressId, key, evidence)
    }
  }

  return { byEventId, byAddressId }
}

export function filterDeletedProductRecords(
  records: CommerceProductRecord[],
  deletionTimestamps: DeletionTimestamps
): CommerceProductRecord[] {
  return records.filter(
    (record) => !isRecordDeletedByNip09(record, deletionTimestamps)
  )
}

export type DeletionTimestamps = {
  byEventId: Map<string, ProductDeletionEvidence>
  byAddressId: Map<string, ProductDeletionEvidence>
}

export function setLatestDeletionEvidence(
  map: Map<string, ProductDeletionEvidence>,
  key: string,
  value: ProductDeletionEvidence
): void {
  const existing = map.get(key)
  if (
    !existing ||
    value.deletedAt > existing.deletedAt ||
    (value.deletedAt === existing.deletedAt &&
      value.deletionEventId <= existing.deletionEventId)
  ) {
    map.set(key, value)
  }
}

export function isDeletedByNip09(
  event: Pick<SignedPublicNostrEvent, "id" | "pubkey" | "created_at">,
  addressId: string | null,
  deletionTimestamps: DeletionTimestamps
): boolean {
  const createdAt = toEventCreatedAtSeconds(event)
  const eventKey = event.id
    ? scopedProductDeletionEventKey(event.pubkey, event.id)
    : null
  const addressKey = addressId ? productDeletionAddressKey(addressId) : null
  const evidence = [
    ...(eventKey && deletionTimestamps.byEventId.get(eventKey)
      ? [deletionTimestamps.byEventId.get(eventKey)!]
      : []),
    ...(addressKey && deletionTimestamps.byAddressId.get(addressKey)
      ? [deletionTimestamps.byAddressId.get(addressKey)!]
      : []),
  ]
  return isProductDeletedByNip09(
    {
      authorPubkey: event.pubkey,
      eventId: event.id,
      addressId,
      createdAt,
    },
    evidence
  )
}

export function isRecordDeletedByNip09(
  record: CommerceProductRecord,
  deletionTimestamps: DeletionTimestamps
): boolean {
  return isDeletedByNip09(
    {
      id: record.eventId,
      pubkey: record.product.pubkey,
      created_at: record.eventCreatedAt,
    },
    record.dTag ? record.addressId : null,
    deletionTimestamps
  )
}
