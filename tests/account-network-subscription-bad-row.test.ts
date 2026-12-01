/**
 * Known issues batch 9 (item 3): `subscribeAccountNetworkLocalState`
 * (engine/account/account-network-local-state.ts) normalised each stored row
 * inside the live subscription's handler. A row that failed normalisation
 * threw there: `onError` was not called, the error surfaced as an unhandled
 * rejection, and the relay settings screen waited for a state that never came.
 * The failure now goes to `onError`.
 *
 * Dexie on in-memory IndexedDB. No relay.
 */
import { afterAll, beforeAll, expect, test } from "bun:test"
import Dexie from "dexie"
import { IDBKeyRange, indexedDB } from "fake-indexeddb"
import { getPublicKey } from "nostr-tools"
import { ConduitDB } from "../packages/core/src/db"
import { db } from "../packages/core/src/platform-web/storage-dexie/database"
import { subscribeAccountNetworkLocalState } from "../packages/core/src/engine/account/account-network-local-state"

const account = getPublicKey(new Uint8Array(32).fill(13))
const testDb = new ConduitDB(`account-network-${crypto.randomUUID()}`, {
  indexedDB,
  IDBKeyRange,
})
const originalTable = db.accountNetworkLocalState
const originalDependencies = { ...Dexie.dependencies }

beforeAll(async () => {
  await testDb.open()
  db.accountNetworkLocalState = testDb.accountNetworkLocalState
  // liveQuery stays silent unless Dexie has an IndexedDB to watch.
  Object.assign(Dexie.dependencies, { indexedDB, IDBKeyRange })
})

afterAll(async () => {
  Object.assign(Dexie.dependencies, originalDependencies)
  db.accountNetworkLocalState = originalTable
  await testDb.delete()
})

test("a stored row that fails normalisation reaches onError", async () => {
  await testDb.accountNetworkLocalState.put({
    pubkey: account,
    version: 999,
  } as never)
  const unhandled: unknown[] = []
  const onUnhandled = (reason: unknown) => unhandled.push(reason)
  process.on("unhandledRejection", onUnhandled)
  const changes: unknown[] = []
  let unsubscribe = () => {}
  try {
    const error = await new Promise<unknown>((resolve) => {
      unsubscribe = subscribeAccountNetworkLocalState(account, {
        onChange: (state) => changes.push(state),
        onError: resolve,
      })
      setTimeout(() => resolve("no onError within 1 s"), 1_000)
    })
    expect(error).toBeInstanceOf(Error)
    expect(changes).toEqual([])
    expect(unhandled).toEqual([])
  } finally {
    unsubscribe()
    process.off("unhandledRejection", onUnhandled)
  }
})
