/**
 * Known issues batch 30 (item 2): a tab whose database another tab upgrades.
 * Dexie's default closes the connection on `versionchange` and then reopens
 * the newer database by itself on the next call, so code built for the older
 * schema kept writing to it. `watchDatabaseConnection`
 * (`platform-web/storage-dexie/database.ts`) closes the connection for good
 * and reports "replaced", which the page shows as a notice asking to reload.
 * A tab whose own upgrade waits for an older tab reports "blocked", then
 * "open" once that tab has closed.
 *
 * Fix-up after review (PR #77): an older build that first opens a database a
 * newer build already upgraded got no `versionchange`: Dexie retries the open
 * without a version, and the connection reported "open". It now reports
 * "replaced" and closes when the installed version is above the highest
 * version this build declares.
 *
 * Real Dexie on in-memory IndexedDB; the other tab is a plain connection.
 */
import { expect, test } from "bun:test"
import { indexedDB, IDBKeyRange } from "fake-indexeddb"
import {
  ConduitDB,
  watchDatabaseConnection,
  type DatabaseConnectionState,
} from "../packages/core/src/platform-web/storage-dexie/database"

const dexieOptions = { indexedDB, IDBKeyRange }

/** Another tab's connection at native IndexedDB version `version`. */
function openElsewhere(name: string, version: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, version)
    request.onblocked = () => reject(new Error("blocked by this tab"))
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

test("a newer version opened elsewhere closes this connection and reports it", async () => {
  const name = `replaced-${crypto.randomUUID()}`
  const database = new ConduitDB(name, dexieOptions)
  const states: DatabaseConnectionState[] = []
  watchDatabaseConnection(database, (state) => states.push(state))
  await database.wallets.put({ id: "wallet-1" } as never)
  expect(states).toEqual(["open"])

  // Dexie's native version is ten times the schema version: 30 is version 3.
  const newer = await openElsewhere(name, 30)
  try {
    expect(states).toEqual(["open", "replaced"])
    expect(database.isOpen()).toBe(false)
    // No silent reopen: this tab's code never writes to the newer schema.
    const write = await database.wallets.put({ id: "wallet-2" } as never).then(
      () => null,
      (error: Error) => error
    )
    expect(write?.name).toBe("DatabaseClosedError")
  } finally {
    newer.close()
    await new Promise((resolve) => {
      indexedDB.deleteDatabase(name).onsuccess = resolve
    })
  }
})

test("an upgrade blocked by an older tab is reported, then proceeds", async () => {
  const name = `blocked-${crypto.randomUUID()}`
  // An older tab holds version 1 open and ignores the request to close.
  const older = await openElsewhere(name, 10)
  older.onversionchange = () => {}
  const database = new ConduitDB(name, dexieOptions)
  const states: DatabaseConnectionState[] = []
  watchDatabaseConnection(database, (state) => states.push(state))

  const opening = database.open()
  for (let wait = 0; wait < 100 && !states.includes("blocked"); wait++) {
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  expect(states).toEqual(["blocked"])
  older.close()
  await opening
  try {
    expect(states).toEqual(["blocked", "open"])
    expect(database.verno).toBe(2)
  } finally {
    await database.delete()
  }
})

test("an older build opening a database a newer build upgraded reports it and closes", async () => {
  const name = `newer-installed-${crypto.randomUUID()}`
  // A later build's database: this build's schema with a version 3 on top.
  const newer = new ConduitDB(name, dexieOptions)
  newer.version(3).stores({ laterTable: "id" })
  await newer.open()
  newer.close()

  const database = new ConduitDB(name, dexieOptions)
  const states: DatabaseConnectionState[] = []
  watchDatabaseConnection(database, (state) => states.push(state))
  const write = await database.wallets.put({ id: "wallet-1" } as never).then(
    () => null,
    (error: Error) => error
  )
  try {
    expect(states).toEqual(["replaced"])
    expect(write?.name).toBe("DatabaseClosedError")
    expect(database.isOpen()).toBe(false)
  } finally {
    await new Promise((resolve) => {
      indexedDB.deleteDatabase(name).onsuccess = resolve
    })
  }
})
