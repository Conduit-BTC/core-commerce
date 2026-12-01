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
 * Fix-up after review (PR #77):
 * - A profile row also holds the newest signed kind-0 the device has seen,
 *   which keeps an older profile a relay returns from replacing it. Pruning
 *   deleted that too, so checkout's fresh read accepted the Lightning address
 *   of an older profile. Pruning now keeps the event's id and time in
 *   `profileFrontiers`, and profile reads and writes check it.
 * - Buyers of the signed-in seller's open received orders, which live in the
 *   commerce inbox and have no local payment lifecycle, are kept too.
 * - The newest-first scan reads the `cachedAt` index a page at a time instead
 *   of loading every key before the first page.
 *
 * The real Dexie tables on in-memory IndexedDB; relay reads are stubbed.
 */
import { afterEach, beforeEach, expect, test } from "bun:test"
import { finalizeEvent, getPublicKey } from "nostr-tools"
import { indexedDB, IDBKeyRange } from "fake-indexeddb"
import type { CachedProfile } from "../packages/core/src/protocol/identity/model"
import type { OrderLifecycle } from "../packages/core/src/protocol/checkout"
import type { ParsedOrderMessage } from "../packages/core/src/protocol/orders/order-message"
import { config } from "../packages/core/src/config"
import { ConduitDB } from "../packages/core/src/db"
import { db } from "../packages/core/src/platform-web/storage-dexie/database"
import {
  __resetCommerceTestOverrides,
  __setCommerceTestOverrides,
  getProtectedReadAuthorization,
  type NostrKeySigner,
} from "../packages/core/src/internal"
import {
  __resetProfileCacheTestOverrides,
  retainSelectedProfileRows,
} from "../packages/core/src/engine/account/profile-cache"
import { searchCachedProfiles } from "../packages/core/src/engine/account/profile-search"
import {
  __resetProtectedReadSigner,
  installProtectedReadSigner,
} from "../packages/core/src/engine/account/protected-read-authorization"
import { readFreshMerchantLud16 } from "../packages/core/src/engine/shop/checkout-session/pay-now-steps"
import type { CheckoutScope } from "../packages/core/src/engine/shop/checkout-session/scope"
import { CommerceInboxStore } from "../packages/core/src/platform-web/storage-dexie/commerce-inbox-store"
import { forEachCachedProfilePage } from "../packages/core/src/platform-web/storage-dexie/profile-repository"
import { stubFetch } from "./support/fetch-stub"
import {
  installMerchantInventoryTestDb,
  merchant,
} from "./support/merchant-inventory-fixture"

const testDb = installMerchantInventoryTestDb([
  "profiles",
  "profileFrontiers",
  "orderLifecycles",
  "commerceInboxRecords",
])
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

/**
 * Store `rows` with the oldest times, then 5,599 newer ones, then write one
 * more: the write passes 5,500 rows and prunes to the newest 5,000.
 */
async function pruneAfter(rows: CachedProfile[], userPubkey?: string) {
  __resetProfileCacheTestOverrides()
  await testDb.profiles.bulkPut([
    ...rows,
    ...Array.from({ length: 5_599 }, (_, index) =>
      profile(pubkey(index), 1_000 + index)
    ),
  ])
  const write = () =>
    retainSelectedProfileRows([profile("e".repeat(64), 1_000_000)])
  await (userPubkey ? signedIn(userPubkey, write) : write())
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

// --- Fix-up item 1: a pruned profile's newest kind-0 still rules payment ---

const sellerKey = new Uint8Array(32).fill(7)
const seller = getPublicKey(sellerKey)
const relay = "wss://one.profile-pruning-fixture.test"
const originalConfig = { ...config }
const originalFetch = globalThis.fetch
const originalWebSocket = globalThis.WebSocket
let relayEvents: ReturnType<typeof finalizeEvent>[] = []
let networkAttempts = 0

function sellerProfile(createdAt: number, content: Record<string, string>) {
  return finalizeEvent(
    {
      kind: 0,
      created_at: createdAt,
      content: JSON.stringify(content),
      tags: [],
    },
    sellerKey
  )
}

/** The row a read that observed `event` stores. */
function storedRow(
  event: ReturnType<typeof finalizeEvent>,
  cachedAt: number
): CachedProfile {
  const content = JSON.parse(event.content) as Record<string, string>
  return {
    pubkey: event.pubkey,
    name: content.name,
    lud16: content.lud16,
    eventId: event.id,
    eventCreatedAt: event.created_at,
    rawContent: event.content,
    cachedAt,
  }
}

// Checkout's fresh read of the merchant's address (pay now and order first).
const checkout = {
  signedBuyerPubkey: null,
  authGeneration: 1,
  authGenerationRef: { current: 1 },
  // Large but finite: the relay time limit is not under test.
  deps: { relayTimeoutMs: 1_000_000_000 },
} as unknown as CheckoutScope

beforeEach(() => {
  __resetCommerceTestOverrides()
  relayEvents = []
  networkAttempts = 0
  Object.assign(config, {
    defaultRelays: [relay],
    appReadRelayUrls: [relay],
    corePublicFallbackRelayUrls: [relay],
    commerceDiscoveryRelayUrls: [relay],
    appBackplaneRelayUrls: [relay],
  })
  globalThis.fetch = stubFetch(async () => {
    networkAttempts++
    throw new Error("No network in profile pruning tests")
  })
  globalThis.WebSocket = class {
    constructor() {
      networkAttempts++
      throw new Error("No network in profile pruning tests")
    }
  } as unknown as typeof WebSocket
  // Every relay answers completely, with exactly `relayEvents`.
  __setCommerceTestOverrides({
    getCachedProducts: async () => [],
    getRelayLists: async () => new Map(),
    fetchSignedEventsFanoutDetailed: async () => ({
      events: relayEvents,
      relays: [
        {
          relayUrl: relay,
          status: "success" as const,
          eventCount: relayEvents.length,
        },
      ],
      eventSourceRelayUrls: {},
    }),
  })
})

afterEach(() => {
  __resetCommerceTestOverrides()
  Object.assign(config, originalConfig)
  globalThis.fetch = originalFetch
  globalThis.WebSocket = originalWebSocket
  expect(networkAttempts).toBe(0)
})

test("a pruned merchant's newer profile still keeps checkout from paying an older address", async () => {
  const older = sellerProfile(100, { name: "Shop", lud16: "old@shop.test" })
  // The newer profile removed the address.
  const newer = sellerProfile(200, { name: "Shop" })
  await pruneAfter([storedRow(newer, 1)])
  // The display row is gone with the pruning; the event's id and time stay.
  expect(await testDb.profiles.get(seller)).toBeUndefined()
  expect(await testDb.profileFrontiers.get(seller)).toEqual({
    pubkey: seller,
    eventId: newer.id,
    eventCreatedAt: 200,
  })

  // The relays checkout asks return only the older profile.
  relayEvents = [older]
  const read = await readFreshMerchantLud16(checkout, seller)

  expect(read.lud16).toBeUndefined()
  expect(read.confirmed).toBe(false)
  // The older profile is not stored in its place either.
  expect((await testDb.profiles.get(seller))?.eventId).not.toBe(older.id)
})

test("a pruned merchant's profile published later still confirms its address", async () => {
  const newer = sellerProfile(200, { name: "Shop" })
  const latest = sellerProfile(300, { name: "Shop", lud16: "new@shop.test" })
  await pruneAfter([storedRow(newer, 1)])

  relayEvents = [latest]
  const read = await readFreshMerchantLud16(checkout, seller)

  expect(read).toEqual({ confirmed: true, lud16: "new@shop.test" })
  expect((await testDb.profiles.get(seller))?.eventId).toBe(latest.id)
})

// --- Fix-up item 3: buyers of the seller's open received orders ---

function receivedOrder(orderId: string, buyer: string): ParsedOrderMessage {
  return {
    id: `${orderId}-order`.padEnd(64, "0"),
    orderId,
    type: "order",
    senderPubkey: buyer,
    recipientPubkey: merchant,
    createdAt: 1_700_000_000_000,
    rawContent: "",
    payload: {
      id: orderId,
      buyerPubkey: buyer,
      merchantPubkey: merchant,
      createdAt: 1_700_000_000_000,
      items: [
        {
          productId: "fixture-product",
          format: "digital",
          quantity: 1,
          priceAtPurchase: 21,
          currency: "SATS",
        },
      ],
      subtotal: 21,
      currency: "SATS",
    },
  } as ParsedOrderMessage
}

function statusUpdate(
  orderId: string,
  buyer: string,
  status: string
): ParsedOrderMessage {
  return {
    id: `${orderId}-status`.padEnd(64, "0"),
    orderId,
    type: "status_update",
    senderPubkey: merchant,
    recipientPubkey: buyer,
    createdAt: 1_700_000_100_000,
    rawContent: "",
    payload: { status },
  } as ParsedOrderMessage
}

test("a buyer with an open received order keeps their profile, with no payment lifecycle on this device", async () => {
  const openBuyer = "1".repeat(64)
  const completedBuyer = "2".repeat(64)
  const cancelledBuyer = "3".repeat(64)
  // The seller's inbox on this device holds three received orders.
  installProtectedReadSigner(
    { authMethod: "local", pubkey: merchant } as NostrKeySigner,
    merchant,
    () => true
  )
  const authorization = getProtectedReadAuthorization(merchant)
  if (!authorization) throw new Error("Fixture authority missing")
  const inbox = new CommerceInboxStore(authorization, testDb)
  for (const message of [
    receivedOrder("open-order", openBuyer),
    receivedOrder("completed-order", completedBuyer),
    statusUpdate("completed-order", completedBuyer, "complete"),
    receivedOrder("cancelled-order", cancelledBuyer),
    statusUpdate("cancelled-order", cancelledBuyer, "cancelled"),
  ]) {
    await inbox.putProjection({ kind: "order", message })
  }
  // Pruning reads the inbox with the device key alone, no signer.
  __resetProtectedReadSigner()
  expect(await testDb.orderLifecycles.count()).toBe(0)

  await pruneAfter(
    [
      profile(openBuyer, 1),
      profile(completedBuyer, 2),
      profile(cancelledBuyer, 3),
    ],
    merchant
  )

  const kept = new Set(await testDb.profiles.toCollection().primaryKeys())
  expect(kept.has(openBuyer)).toBe(true)
  expect(kept.has(completedBuyer)).toBe(false)
  expect(kept.has(cancelledBuyer)).toBe(false)
  expect(await testDb.profiles.count()).toBe(5_001)
})

// --- Fix-up item 5: the scan pages through the index ---

test("the scan keeps its order, ties by pubkey across pages, without reading every key first", async () => {
  // 200 rows at 60 times: runs of equal times cross page boundaries.
  const rows = Array.from({ length: 200 }, (_, index) =>
    profile(pubkey((index * 7919) % 1_000), index % 60, `p${index}`)
  )
  const expected = [...rows]
    .sort(
      (left, right) =>
        right.cachedAt - left.cachedAt || (left.pubkey < right.pubkey ? -1 : 1)
    )
    .map((row) => row.pubkey)
  // Count every index entry and row the profile table hands out.
  const counted = new ConduitDB(`profile-scan-${crypto.randomUUID()}`, {
    indexedDB,
    IDBKeyRange,
  })
  const reads = { entries: 0 }
  counted.use({
    stack: "dbcore",
    name: "count-profile-reads",
    create: (down) => ({
      ...down,
      table: (name) => {
        const table = down.table(name)
        if (name !== "profiles") return table
        return {
          ...table,
          query: async (request) => {
            const response = await table.query(request)
            reads.entries += response.result.length
            return response
          },
          getMany: async (request) => {
            const response = await table.getMany(request)
            reads.entries += response.length
            return response
          },
          openCursor: async (request) => {
            const cursor = await table.openCursor(request)
            if (cursor) {
              const start = cursor.start
              cursor.start = (onNext) =>
                start.call(cursor, () => {
                  reads.entries++
                  onNext()
                })
            }
            return cursor
          },
        }
      },
    }),
  })
  await counted.profiles.bulkPut(rows)
  const target = db as unknown as Record<string, unknown>
  target.profiles = counted.profiles
  const visited: string[] = []
  let readBeforeFirstPage: number | undefined
  try {
    reads.entries = 0
    await forEachCachedProfilePage((page) => {
      readBeforeFirstPage ??= reads.entries
      expect(page.length).toBeLessThanOrEqual(10)
      visited.push(...page.map((row) => row.pubkey))
    }, 10)
  } finally {
    target.profiles = testDb.profiles
    await counted.delete()
  }

  expect(visited).toEqual(expected)
  // Loading every key first read all 200 index entries before the first page.
  expect(readBeforeFirstPage).toBeLessThanOrEqual(40)
})
