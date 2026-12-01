/**
 * Known issues batch 7 (item 4): `CommerceInboxStore.deleteRecords`
 * (`platform-web/storage-dexie/commerce-inbox-store.ts`) wrote the
 * tombstones, then hid the matching records one by one, outside any
 * transaction, and accepted any text as the author. A failure part way left
 * tombstones without the records hidden, and a record saved while it was
 * opening the others stayed visible. It now writes both in one transaction,
 * starting again if a record changed, and needs a hex public key as the
 * author. The author is the deletion's verified sender (this account or the
 * other party, `engine/messaging/commerce-inbox.ts`), so it is not limited
 * to this account; its tombstones only ever hide its own records.
 *
 * The real store on in-memory IndexedDB with a throwaway key. No relay.
 */
import { afterEach, expect, spyOn, test } from "bun:test"
import { getPublicKey } from "nostr-tools"
import { IDBKeyRange, indexedDB } from "fake-indexeddb"
import { ConduitDB } from "../packages/core/src/db"
import {
  getProtectedReadAuthorization,
  type NostrKeySigner,
} from "../packages/core/src/internal"
import { CommerceInboxStore } from "../packages/core/src/platform-web/storage-dexie/commerce-inbox-store"
import {
  installProtectedReadSigner,
  __resetProtectedReadSigner,
} from "../packages/core/src/engine/account/protected-read-authorization"
import type { InboxProjection } from "../packages/core/src/protocol/messaging/inbox-store-model"

const principal = getPublicKey(new Uint8Array(32).fill(43))
const seller = "a".repeat(64)
const databases: ConduitDB[] = []

afterEach(async () => {
  for (const database of databases.splice(0)) await database.delete()
  __resetProtectedReadSigner()
})

function openStore() {
  installProtectedReadSigner(
    { authMethod: "local", pubkey: principal } as NostrKeySigner,
    principal,
    () => true
  )
  const authorization = getProtectedReadAuthorization(principal)
  if (!authorization) throw new Error("Fixture authority missing")
  const database = new ConduitDB(`inbox-delete-${crypto.randomUUID()}`, {
    indexedDB,
    IDBKeyRange,
  })
  databases.push(database)
  return { store: new CommerceInboxStore(authorization, database), database }
}

const message = (id: string, senderPubkey = seller): InboxProjection =>
  ({
    kind: "quarantine",
    legacy: {},
    id,
    senderPubkey,
    createdAt: 1_700_000_000_000,
  }) as unknown as InboxProjection

const visibleIds = async (store: CommerceInboxStore) =>
  (await store.projections()).map(({ row }) => row.logicalId).sort()

test("a failure while hiding the records leaves no tombstone behind", async () => {
  const { store, database } = openStore()
  const id = "1".repeat(64)
  await store.putProjection(message(id))
  const update = spyOn(database.commerceInboxRecords, "update")
  update.mockImplementation(() => {
    throw new Error("disk full")
  })

  await expect(store.deleteRecords([id], seller)).rejects.toThrow("disk full")
  update.mockRestore()

  expect(await database.commerceInboxDeletions.count()).toBe(0)
  expect(await visibleIds(store)).toEqual([id])
})

test("a record saved while the others were opening is hidden too", async () => {
  const { store } = openStore()
  const first = "2".repeat(64)
  const second = "3".repeat(64)
  await store.putProjection(message(first))
  const open = store.open.bind(store)
  let saved = false
  spyOn(store, "open").mockImplementation(async (value, id) => {
    if (!saved) {
      // Another tab finishes opening the second message right now.
      saved = true
      await store.putProjection(message(second))
    }
    return open(value, id)
  })

  await store.deleteRecords([first, second], seller)

  expect(await visibleIds(store)).toEqual([])
})

test("only the author's own records are hidden, and the author must be a public key", async () => {
  const { store, database } = openStore()
  const own = "4".repeat(64)
  const other = "5".repeat(64)
  await store.putProjection(message(own))
  await store.putProjection(message(other, principal))

  await expect(store.deleteRecords([own], "not-a-key")).rejects.toThrow(
    "An inbox deletion needs its author's public key"
  )
  expect(await database.commerceInboxDeletions.count()).toBe(0)

  await store.deleteRecords([own, other], seller)
  expect(await visibleIds(store)).toEqual([other])
})
