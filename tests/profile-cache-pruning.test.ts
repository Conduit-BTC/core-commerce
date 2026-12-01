/**
 * Known issues batch 30 (item 3): the profile cache was never pruned, and
 * local profile search scanned it in pubkey order, so of many matches with
 * the same name the result limit kept the lowest pubkeys, not the profiles
 * seen most recently. A write that grows the cache past 5,500 rows now keeps
 * the newest 5,000 by `cachedAt` (`platform-web/storage-dexie/
 * profile-repository.ts`), never deleting the signed-in account's profile or
 * the parties to an order still in progress, and the search scans newest
 * first.
 *
 * The real Dexie tables on in-memory IndexedDB; no relay.
 */
import { expect, test } from "bun:test"
import type { CachedProfile } from "../packages/core/src/protocol/identity/model"
import type { OrderLifecycle } from "../packages/core/src/protocol/checkout"
import {
  __resetProfileCacheTestOverrides,
  retainSelectedProfileRows,
} from "../packages/core/src/engine/account/profile-cache"
import { searchCachedProfiles } from "../packages/core/src/engine/account/profile-search"
import { forEachCachedProfilePage } from "../packages/core/src/platform-web/storage-dexie/profile-repository"
import { installMerchantInventoryTestDb } from "./support/merchant-inventory-fixture"

const testDb = installMerchantInventoryTestDb(["profiles", "orderLifecycles"])
const noSellers = { loadSellerPubkeys: async () => new Set<string>() }

const pubkey = (index: number) => index.toString(16).padStart(64, "0")
const profile = (
  key: string,
  cachedAt: number,
  name = `shopper ${cachedAt}`
): CachedProfile => ({ pubkey: key, name, cachedAt })

function order(
  orderId: string,
  merchantPubkey: string,
  phase: OrderLifecycle["phase"]
): OrderLifecycle {
  return {
    orderId,
    buyerPubkey: "b".repeat(64),
    merchantPubkey,
    phase,
    createdAt: 1,
    updatedAt: 1,
  } as OrderLifecycle
}

/** Sign `userPubkey` in, as the stored session does, for the call. */
async function signedIn<T>(userPubkey: string, run: () => Promise<T>) {
  const items = new Map([["conduit:auth", userPubkey]])
  const global = globalThis as { window?: unknown }
  global.window = {
    localStorage: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
      removeItem: (key: string) => items.delete(key),
    },
  }
  try {
    return await run()
  } finally {
    delete global.window
  }
}

test("a write past 5,500 profiles keeps the newest 5,000 and the ones still needed", async () => {
  __resetProfileCacheTestOverrides()
  const own = "a".repeat(64)
  const openOrderMerchant = "c".repeat(64)
  const closedOrderMerchant = "d".repeat(64)
  const fillers = Array.from({ length: 5_596 }, (_, index) =>
    profile(pubkey(index), 1_000 + index)
  )
  await testDb.profiles.bulkPut([
    profile(own, 1),
    profile(openOrderMerchant, 2),
    profile(closedOrderMerchant, 3),
    ...fillers,
  ])
  await testDb.orderLifecycles.bulkPut([
    order("open", openOrderMerchant, "in_progress"),
    order("closed", closedOrderMerchant, "completed"),
  ])
  const newest = profile("e".repeat(64), 1_000_000)

  await signedIn(own, () => retainSelectedProfileRows([newest]))

  // 5,600 rows: the newest 5,000, plus two older ones still needed.
  expect(await testDb.profiles.count()).toBe(5_002)
  const kept = new Set(await testDb.profiles.toCollection().primaryKeys())
  expect(kept.has(newest.pubkey)).toBe(true)
  expect(fillers.slice(-4_999).every((row) => kept.has(row.pubkey))).toBe(true)
  expect(kept.has(own)).toBe(true)
  expect(kept.has(openOrderMerchant)).toBe(true)
  expect(kept.has(closedOrderMerchant)).toBe(false)
  expect(fillers.slice(0, 597).some((row) => kept.has(row.pubkey))).toBe(false)
})

test("a write below the margin prunes nothing", async () => {
  __resetProfileCacheTestOverrides()
  await testDb.profiles.bulkPut(
    Array.from({ length: 5_499 }, (_, index) => profile(pubkey(index), index))
  )
  await retainSelectedProfileRows([profile("e".repeat(64), 1_000_000)])
  expect(await testDb.profiles.count()).toBe(5_500)
})

test("of many profiles with one name, the most recently seen is listed", async () => {
  const older = Array.from({ length: 6 }, (_, index) =>
    profile(pubkey(index), 1, "Zebra Goods")
  )
  const recent = profile("f".repeat(64), 2, "Zebra Goods")
  await testDb.profiles.bulkPut([...older, recent])

  const result = await searchCachedProfiles({ query: "zebra" }, noSellers)

  // The result limit (5) used to cut it: it was last in pubkey order.
  expect(result.matches).toHaveLength(5)
  expect(result.matches[0]?.pubkey).toBe(recent.pubkey)
})

test("the cache is visited newest first", async () => {
  await testDb.profiles.bulkPut([
    profile(pubkey(1), 30, "p1"),
    profile(pubkey(2), 10, "p2"),
    profile(pubkey(3), 20, "p3"),
    profile(pubkey(4), 30, "p4"),
  ])
  const pages: string[][] = []
  await forEachCachedProfilePage(
    (rows) => pages.push(rows.map((row) => row.name!)),
    3
  )
  expect(pages).toEqual([["p1", "p4", "p3"], ["p2"]])
})
