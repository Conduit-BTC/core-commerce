/**
 * Known issues batch 30 (item 1): the first schema bump. Version 2
 * (`platform-web/storage-dexie/database.ts`) adds two indexes. `pendingSince`
 * on the shipping outbox lets `listPendingIds`
 * (`product-shipping-outbox-repository.ts`) find pending jobs in the index
 * instead of reading every row; the upgrade fills the field on rows a
 * version-1 database holds, and a row a tab still running version-1 code
 * writes after the upgrade (Dexie 4 reopens the newer database by itself) is
 * filled on the next listing. `*shippingEventIds` on write intents lets the
 * shipping snapshot find a shipping event's intent without reading every
 * intent; the field was already on every intent, so it needs no upgrade.
 *
 * Fix-up after review (PR #77): a version-1 tab that records a job's last
 * acknowledgment spreads the stored row, so the job kept its old
 * `pendingSince`, stayed listed and took a retry slot. `listPendingIds` now
 * reads the listed jobs (only those) and leaves out, and repairs, any whose
 * acknowledgments show it finished. Version 2 also adds the
 * `profileFrontiers` table (tests/profile-cache-pruning.test.ts).
 *
 * Real Dexie on in-memory IndexedDB; nothing is published.
 */
import { afterEach, expect, spyOn, test } from "bun:test"
import Dexie from "dexie"
import { indexedDB, IDBKeyRange } from "fake-indexeddb"
import type { LocalProductWriteIntent } from "../packages/core/src/protocol/catalog"
import type { LocalProductShippingJob } from "../packages/core/src/protocol/shipping"
import {
  ConduitDB,
  db,
  type LocalProductShippingOutboxRow,
} from "../packages/core/src/platform-web/storage-dexie/database"
import { createDexieProductShippingOutboxRepository } from "../packages/core/src/platform-web/storage-dexie/product-shipping-outbox-repository"
import { deliverPendingProductShippingJobs } from "../packages/core/src/engine/merchant/local-product-shipping-delivery"
import {
  coordinate,
  listing,
  merchant,
  merchantKey,
  plain,
} from "./support/merchant-inventory-fixture"

const repository = createDexieProductShippingOutboxRepository({
  verifiedContext: (context) => context,
})
const relayA = "wss://a.example"
const relayB = "wss://b.example"
const dexieOptions = { indexedDB, IDBKeyRange }

function job(
  id: string,
  createdAt: number,
  relayUrls: string[],
  acknowledgedRelayUrls: string[]
): LocalProductShippingJob {
  return {
    id,
    merchantPubkey: "a".repeat(64),
    signedEvent: { id } as LocalProductShippingJob["signedEvent"],
    relayUrls,
    acknowledgedRelayUrls,
    createdAt,
  }
}

const pending = job("pending", 300, [relayA, relayB], [])
const partlyAcknowledged = job("partly", 100, [relayA, relayB], [relayB])
const finished = job("finished", 200, [relayA, relayB], [relayB, relayA])
const noRelays = job("no-relays", 50, [], [])
// A rejected or timed-out relay leaves the job as it was: still pending.
const rejected = job("rejected", 400, [relayA], [])
const malformed = {
  ...job("malformed", 250, [relayA], []),
  acknowledgedRelayUrls: undefined,
} as unknown as LocalProductShippingJob

/** The version-1 schema exactly as `ConduitDB` declares it. */
function version1Stores(): Record<string, string> {
  const probe = new ConduitDB("schema-probe", dexieOptions)
  // Dexie keeps each declared version's stores on the version object.
  const version1 = probe.version(1) as unknown as {
    _cfg: { storesSource: Record<string, string> }
  }
  return version1._cfg.storesSource
}

async function openVersion1(
  name: string,
  jobs: LocalProductShippingJob[],
  intents: LocalProductWriteIntent[] = []
) {
  const version1 = new Dexie(name, dexieOptions)
  version1.version(1).stores(version1Stores())
  await version1.table("localProductShippingOutbox").bulkPut(jobs)
  await version1.table("localProductWriteIntents").bulkPut(intents)
  await version1.table("wallets").put({ id: "wallet-1", label: "Kept" })
  return version1
}

/** Rows `database` hands out from `tableName` by query or cursor. */
function countRowsRead(database: Dexie, tableName: string) {
  const counter = { rows: 0 }
  database.use({
    stack: "dbcore",
    name: `count-${tableName}`,
    create: (down) => ({
      ...down,
      table: (name) => {
        const table = down.table(name)
        if (name !== tableName) return table
        return {
          ...table,
          query: async (request) => {
            const response = await table.query(request)
            if (request.values) counter.rows += response.result.length
            return response
          },
          openCursor: async (request) => {
            const cursor = await table.openCursor(request)
            if (cursor && request.values) {
              const start = cursor.start
              cursor.start = (onNext) =>
                start.call(cursor, () => {
                  counter.rows++
                  onNext()
                })
            }
            return cursor
          },
        }
      },
    }),
  })
  return counter
}

const restores: Array<() => void> = []
afterEach(() => {
  while (restores.length > 0) restores.pop()!()
})

const outboxTables = [
  "localProductShippingOutbox",
  "localProductWriteIntents",
  "localProductWriteFrontiers",
  "productListingOutbox",
  "products",
  "productTombstones",
] as const

/** Point the repository's `db` at `upgraded`. */
function useDatabase(upgraded: ConduitDB) {
  const target = db as unknown as Record<string, unknown>
  const originals = outboxTables.map((name) => [name, target[name]] as const)
  for (const name of outboxTables) target[name] = upgraded[name]
  const transaction = spyOn(db, "transaction").mockImplementation(
    upgraded.transaction.bind(upgraded) as typeof db.transaction
  )
  restores.push(() => {
    for (const [name, table] of originals) target[name] = table
    transaction.mockRestore()
  })
}

test("version 2 adds exactly two indexes and one table", () => {
  const stores = version1Stores()
  const upgraded = new ConduitDB("schema-check", dexieOptions)
  expect(upgraded.verno).toBe(2)
  expect(upgraded.tables.map((table) => table.name).sort()).toEqual(
    [...Object.keys(stores), "profileFrontiers"].sort()
  )
  const added: Record<string, string[]> = {}
  for (const table of upgraded.tables) {
    const before = (stores[table.name] ?? "")
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
    const after = [
      table.schema.primKey.src,
      ...table.schema.indexes.map((index) => index.src),
    ]
    expect(after.slice(0, before.length)).toEqual(before)
    if (after.length > before.length) {
      added[table.name] = after.slice(before.length)
    }
  }
  expect(added).toEqual({
    localProductShippingOutbox: ["pendingSince"],
    localProductWriteIntents: ["*shippingEventIds"],
    // New: the newest signed profile of an account whose row was pruned.
    profileFrontiers: ["pubkey"],
  })
})

test("the upgrade fills the index on every version-1 row and keeps the data", async () => {
  const name = `upgrade-${crypto.randomUUID()}`
  const rows = [
    pending,
    partlyAcknowledged,
    finished,
    noRelays,
    rejected,
    malformed,
  ]
  const version1 = await openVersion1(name, rows)
  version1.close()

  const upgraded = new ConduitDB(name, dexieOptions)
  await upgraded.open()
  try {
    expect(upgraded.verno).toBe(2)
    const stored = await upgraded.localProductShippingOutbox.toArray()
    expect(
      Object.fromEntries(stored.map((row) => [row.id, row.pendingSince]))
    ).toEqual({
      pending: 300,
      partly: 100,
      finished: -1,
      "no-relays": -1,
      rejected: 400,
      malformed: 250,
    })
    // Nothing else in a row changes.
    for (const row of stored) {
      const original = rows.find(({ id }) => id === row.id)!
      expect(row).toEqual({ ...original, pendingSince: row.pendingSince })
    }
    expect(await upgraded.table("wallets").get("wallet-1")).toEqual({
      id: "wallet-1",
      label: "Kept",
    })

    useDatabase(upgraded)
    const rowsRead: string[] = []
    const reading = (row: LocalProductShippingOutboxRow) => {
      rowsRead.push(row.id)
      return row
    }
    upgraded.localProductShippingOutbox.hook("reading", reading)
    try {
      expect(await repository.listPendingIds()).toEqual([
        "partly",
        "malformed",
        "pending",
        "rejected",
      ])
    } finally {
      upgraded.localProductShippingOutbox.hook("reading").unsubscribe(reading)
    }
    // Only the listed jobs are read, to check their acknowledgments; the
    // finished ones never are.
    expect(rowsRead.sort()).toEqual([
      "malformed",
      "partly",
      "pending",
      "rejected",
    ])
  } finally {
    await upgraded.delete()
  }
})

test("a row a version-1 tab writes after the upgrade is still listed", async () => {
  const name = `old-tab-${crypto.randomUUID()}`
  const upgraded = new ConduitDB(name, dexieOptions)
  await upgraded.localProductShippingOutbox.bulkPut([
    { ...finished, pendingSince: -1 },
    { ...pending, pendingSince: 300 },
  ])
  // Version-1 code, reopened on the newer database, knows nothing of the index.
  const oldTab = new Dexie(name, dexieOptions)
  oldTab.version(1).stores(version1Stores())
  await oldTab.open()
  await oldTab.table("localProductShippingOutbox").put(partlyAcknowledged)
  await oldTab.table("localProductShippingOutbox").put(noRelays)
  oldTab.close()
  try {
    useDatabase(upgraded)
    expect(await repository.listPendingIds()).toEqual(["partly", "pending"])
    expect(
      (await upgraded.localProductShippingOutbox.get("partly"))?.pendingSince
    ).toBe(100)
    expect(
      (await upgraded.localProductShippingOutbox.get("no-relays"))?.pendingSince
    ).toBe(-1)
  } finally {
    await upgraded.delete()
  }
})

test("a job a version-1 tab finishes is not listed and takes no retry slot", async () => {
  const name = `old-tab-ack-${crypto.randomUUID()}`
  const upgraded = new ConduitDB(name, dexieOptions)
  await upgraded.localProductShippingOutbox.bulkPut([
    { ...partlyAcknowledged, pendingSince: 100 },
    { ...pending, pendingSince: 300 },
  ])
  // Version-1 code records relay A's acknowledgment as it always did: it
  // reads the stored row, spreads it and puts it back, so the row keeps the
  // pendingSince that code knows nothing of.
  const oldTab = new Dexie(name, dexieOptions)
  oldTab.version(1).stores(version1Stores())
  await oldTab.open()
  const oldOutbox = oldTab.table<LocalProductShippingJob>(
    "localProductShippingOutbox"
  )
  const stored = (await oldOutbox.get("partly"))!
  await oldOutbox.put({
    ...stored,
    acknowledgedRelayUrls: [...stored.acknowledgedRelayUrls, relayA],
  })
  oldTab.close()
  try {
    useDatabase(upgraded)
    expect(
      (await upgraded.localProductShippingOutbox.get("partly"))?.pendingSince
    ).toBe(100)

    // One job a run: the run goes to the job still pending.
    const attempted: string[] = []
    await deliverPendingProductShippingJobs(
      async () => {
        throw new Error("Nothing is published")
      },
      {
        maxJobsPerRun: 1,
        repository: {
          ...repository,
          getCommitted: async (eventId) => {
            attempted.push(eventId)
            return undefined
          },
        },
      }
    )
    expect(attempted).toEqual(["pending"])

    expect(await repository.listPendingIds()).toEqual(["pending"])
    expect(
      (await upgraded.localProductShippingOutbox.get("partly"))?.pendingSince
    ).toBe(-1)
  } finally {
    await upgraded.delete()
  }
})

test("the upgrade keeps every write intent; a shipping event's intent is found without reading the others", async () => {
  const name = `intents-${crypto.randomUUID()}`
  const shippingEvent = plain(
    { kind: 30406, created_at: 90, content: "", tags: [["d", "standard"]] },
    merchantKey
  )
  const shipping = job(shippingEvent.id, 90, [relayA], [])
  const productListing = listing("widget", { createdAt: 100 })
  const intent = (
    id: string,
    shippingEventIds: string[],
    listingJobId?: string
  ): LocalProductWriteIntent => ({
    id,
    merchantPubkey: merchant,
    productAddressIds: [coordinate("widget")],
    ...(listingJobId ? { listingJobId } : {}),
    shippingEventIds,
    committedAt: 100,
  })
  const intents = [
    intent("intent-1", ["other-1", shippingEvent.id], "listing-1"),
    intent("intent-2", ["other-1", "other-2"]),
    intent("intent-3", []),
    intent("intent-4", ["other-3"], "listing-2"),
    intent("intent-5", ["other-2"]),
  ]
  const version1 = await openVersion1(name, [shipping], intents)
  await version1.table("productListingOutbox").put({
    id: "listing-1",
    merchantPubkey: merchant,
    signedEvents: [productListing],
    relayTargets: [],
    relayDelivery: [],
    state: "pending",
    deliveryAttemptCount: 0,
    createdAt: 100,
    updatedAt: 100,
  })
  await version1.table("localProductWriteFrontiers").put({
    id: coordinate("widget"),
    merchantPubkey: merchant,
    eventId: productListing.id,
    eventCreatedAt: 100,
    intentId: "intent-1",
  })
  version1.close()

  const upgraded = new ConduitDB(name, dexieOptions)
  const intentsRead = countRowsRead(upgraded, "localProductWriteIntents")
  await upgraded.open()
  try {
    expect(await upgraded.localProductWriteIntents.toArray()).toEqual(intents)

    useDatabase(upgraded)
    intentsRead.rows = 0
    const context = await repository.getCommitted(shippingEvent.id)
    expect(context?.intent).toEqual(intents[0]!)
    expect(context?.listingJob.id).toBe("listing-1")
    expect(intentsRead.rows).toBe(1)
  } finally {
    await upgraded.delete()
  }
})
