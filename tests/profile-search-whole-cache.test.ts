/**
 * Known issues batch 12 (item 3): local profile search read only the first
 * 5,000 cached profiles in pubkey order (`engine/account/profile-search.ts`,
 * `platform-web/storage-dexie/profile-repository.ts`), and the cache is never
 * pruned, so on a busy device later profiles were silently skipped. The
 * search now pages through every cached profile, keeping only matches, so
 * the whole cache is never held in memory at once. Small caches give the
 * same results in the same order.
 *
 * The real Dexie profile table on in-memory IndexedDB; no relay.
 */
import { expect, test } from "bun:test"
import type { CachedProfile } from "../packages/core/src/protocol/identity/model"
import { searchCachedProfiles } from "../packages/core/src/engine/account/profile-search"
import { forEachCachedProfilePage } from "../packages/core/src/platform-web/storage-dexie/profile-repository"
import { installMerchantInventoryTestDb } from "./support/merchant-inventory-fixture"

const testDb = installMerchantInventoryTestDb(["profiles"])
const noSellers = { loadSellerPubkeys: async () => new Set<string>() }

const profile = (index: number, name: string): CachedProfile => ({
  pubkey: index.toString(16).padStart(64, "0"),
  name,
  cachedAt: 1,
})

test("a profile past the first 5,000 cached rows is found", async () => {
  const rows = Array.from({ length: 5_000 }, (_, index) =>
    profile(index, `shopper ${index}`)
  )
  const late = { ...profile(0, "Zebra Goods"), pubkey: "f".repeat(64) }
  await testDb.profiles.bulkPut([...rows, late])

  const result = await searchCachedProfiles({ query: "zebra" }, noSellers)

  expect(result.device.profileCache).toBe("read")
  expect(result.matches.map((match) => match.pubkey)).toEqual([late.pubkey])
})

test("small caches keep their results and order", async () => {
  await testDb.profiles.bulkPut([
    profile(3, "Ann"),
    profile(1, "Anna"),
    profile(2, "Bob"),
    profile(4, "Ann"),
  ])

  const result = await searchCachedProfiles({ query: "ann" }, noSellers)

  expect(
    result.matches.map((match) => [match.profile.name, match.pubkey.slice(-1)])
  ).toEqual([
    ["Ann", "3"],
    ["Ann", "4"],
    ["Anna", "1"],
  ])
})

test("the cache is visited in pages, each row once, in pubkey order", async () => {
  await testDb.profiles.bulkPut(
    [4, 0, 2, 1, 3].map((index) => profile(index, `p${index}`))
  )
  const pages: string[][] = []
  await forEachCachedProfilePage(
    (rows) => pages.push(rows.map((row) => row.name!)),
    2
  )
  expect(pages).toEqual([["p0", "p1"], ["p2", "p3"], ["p4"]])
})
