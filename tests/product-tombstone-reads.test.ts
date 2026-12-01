/**
 * Known issues batch 12 (item 4): product tombstone reads
 * (`engine/catalog/product-cache.ts`) checked the signature of every row in
 * the tombstone table, shipping tombstones included, and only then dropped
 * the shipping rows, which can never match a product tombstone. They are now
 * left out before the check. The seller lookup in profile search
 * (`platform-web/storage-dexie/product-repository.ts`) loaded whole product
 * rows only to collect their pubkeys; it now reads the pubkey index keys.
 *
 * The real Dexie tables on in-memory IndexedDB; real signatures; no relay.
 */
import { expect, spyOn, test } from "bun:test"
import { getLocalProductDeletionTimestamps } from "../packages/core/src/engine/catalog/product-cache"
import * as verification from "../packages/core/src/platform-web/relay/public-event-verification"
import { loadCachedSellerPubkeys } from "../packages/core/src/platform-web/storage-dexie/product-repository"
import {
  buyer,
  coordinate,
  installMerchantInventoryTestDb,
  listing,
  merchant,
  merchantKey,
  plain,
} from "./support/merchant-inventory-fixture"

const testDb = installMerchantInventoryTestDb(["products"])

function deletion(address: string, kind: string, createdAt: number) {
  return plain(
    {
      kind: 5,
      created_at: createdAt,
      content: "",
      tags: [
        ["a", address],
        ["k", kind],
      ],
    },
    merchantKey
  )
}

test("shipping tombstones are left out before any signature check", async () => {
  const productAddress = coordinate("widget")
  const shippingAddress = `30406:${merchant}:standard`
  const productDeletion = deletion(productAddress, "30402", 1_700_000_500)
  const shippingDeletion = deletion(shippingAddress, "30406", 1_700_000_600)
  await testDb.productTombstones.bulkPut([
    {
      id: `a:${productAddress}`,
      pubkey: merchant,
      addressId: productAddress,
      deletedAt: productDeletion.created_at,
      deletionEventId: productDeletion.id,
      signedEvent: productDeletion,
      cachedAt: 1,
    },
    {
      id: `shipping:a:${shippingAddress}`,
      pubkey: merchant,
      addressId: shippingAddress,
      deletedAt: shippingDeletion.created_at,
      deletionEventId: shippingDeletion.id,
      signedEvent: shippingDeletion,
      cachedAt: 1,
    },
  ])

  const admit = spyOn(verification, "admitPublicEvent")
  try {
    const timestamps = await getLocalProductDeletionTimestamps(merchant)
    expect(
      admit.mock.calls.map(([event]) => (event as { id: string }).id)
    ).toEqual([productDeletion.id])
    expect(
      [...timestamps.byAddressId.values()].map((evidence) => [
        evidence.deletionEventId,
        evidence.deletedAt,
      ])
    ).toEqual([[productDeletion.id, productDeletion.created_at]])
  } finally {
    admit.mockRestore()
  }
})

test("the seller lookup reads pubkeys without loading product rows", async () => {
  await testDb.products.bulkPut(
    ["widget", "gadget"].map((name) => {
      const event = listing(name)
      return {
        id: coordinate(name),
        pubkey: merchant,
        eventId: event.id,
        eventCreatedAt: event.created_at,
        tags: [],
        signedEvent: event,
        cachedAt: 1,
      } as never
    })
  )

  const toArray = spyOn(testDb.Collection.prototype, "toArray")
  try {
    expect(await loadCachedSellerPubkeys([merchant, buyer])).toEqual(
      new Set([merchant])
    )
    expect(toArray).not.toHaveBeenCalled()
  } finally {
    toArray.mockRestore()
  }
})
