/**
 * Known issues batch 10 (item 3): a stored inbox declaration row whose signed
 * event no longer verifies was absent for reads, merges and the relay-list
 * reconcile (a merge replaces it with fresh evidence), but recording a
 * cut-over readback rethrew "not verified". All of them now follow one rule:
 * such a row counts as absent, so readback finds no planned batch and writes
 * nothing, and the next merge replaces the row. Only verification being
 * unavailable throws, so a transient failure never overwrites a good row.
 *
 * The production repository on in-memory IndexedDB, ordinary signed events.
 * No relay.
 */
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test"
import { IDBKeyRange, indexedDB } from "fake-indexeddb"
import { finalizeEvent } from "nostr-tools"
import { ConduitDB } from "../packages/core/src/db"
import { db } from "../packages/core/src/platform-web/storage-dexie/database"
import { dexieInboxDeclarationEvidenceRepository as repository } from "../packages/core/src/engine/messaging/inbox-declaration-evidence"
import { EVENT_KINDS } from "../packages/core/src/protocol/kernel"
import type { NormalizedInboxDeclarationPubkey } from "../packages/core/src/protocol/network/model"
import { admitFixture } from "./helpers/public-event"

const testDb = new ConduitDB(`inbox-evidence-${crypto.randomUUID()}`, {
  indexedDB,
  IDBKeyRange,
})
const originalTable = db.inboxDeclarationEvidence
let restoreTransaction: () => void

beforeAll(async () => {
  await testDb.open()
  db.inboxDeclarationEvidence = testDb.inboxDeclarationEvidence
  const transaction = spyOn(db, "transaction").mockImplementation(
    testDb.transaction.bind(testDb) as typeof db.transaction
  )
  restoreTransaction = () => transaction.mockRestore()
})

afterAll(async () => {
  restoreTransaction()
  db.inboxDeclarationEvidence = originalTable
  await testDb.delete()
})

test("a stored row that no longer verifies is absent for readback too, and the next merge replaces it", async () => {
  const declaration = await admitFixture(
    finalizeEvent(
      {
        kind: EVENT_KINDS.PRIVATE_MESSAGE_RELAYS,
        created_at: 1_700_000_000,
        content: "",
        tags: [["relay", "wss://inbox.example.test"]],
      },
      new Uint8Array(32).fill(15)
    )
  )
  const pubkey = declaration.pubkey as NormalizedInboxDeclarationPubkey
  const merge = () =>
    repository.merge({
      pubkey,
      signedEvent: declaration,
      sourceRelayUrls: ["wss://inbox.example.test"],
      observedAt: 1_700_000_000_000,
      cachedAt: 1_700_000_000_000,
    })
  await merge()
  // The stored signature no longer matches its event.
  const stored = (await testDb.inboxDeclarationEvidence.get(pubkey))!
  const flipped = stored.current.signedEvent.sig.endsWith("0") ? "1" : "0"
  stored.current.signedEvent.sig =
    stored.current.signedEvent.sig.slice(0, -1) + flipped
  await testDb.inboxDeclarationEvidence.put(stored)

  expect(await repository.get(pubkey)).toBeUndefined()
  const readback = await repository
    .recordCutoverRecoveryReadback({
      pubkey,
      replacementEventId: declaration.id,
      replacementEventSig: declaration.sig,
      readback: [],
      observedAt: 1_700_000_001_000,
    })
    .then(
      () => "recorded",
      (error: Error) => error.message
    )
  // Was: "Retained inbox declaration evidence is not verified".
  expect(readback).toBe(
    "Inbox cutover readback requires an existing locally planned batch"
  )
  expect(await testDb.inboxDeclarationEvidence.get(pubkey)).toEqual(stored)

  await merge()
  expect((await repository.get(pubkey))?.current.signedEvent.sig).toBe(
    declaration.sig
  )
})
