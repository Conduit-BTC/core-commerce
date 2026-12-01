/**
 * Known issues batch 10 (item 4): the account-network mutation repository
 * (`platform-web/storage-dexie/account-network-mutation-repository.ts`) read
 * its three tables outside any transaction before checking their signatures,
 * and inside the write only refused a changed signed event: any other change
 * made meanwhile (a newer lookup, say) was written over with the stale
 * check. It now reads the three rows in one transaction and, like the owner
 * relay-list and inbox repositories, refuses the write when a row changed in
 * any way since that read.
 *
 * The production repository on in-memory IndexedDB, an ordinary signed relay
 * list. No relay.
 */
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test"
import { IDBKeyRange, indexedDB } from "fake-indexeddb"
import { finalizeEvent } from "nostr-tools"
import { ConduitDB } from "../packages/core/src/db"
import { db } from "../packages/core/src/platform-web/storage-dexie/database"
import { dexieAccountNetworkMutationRepository as repository } from "../packages/core/src/engine/account/account-network-mutation"
import { createInMemoryOwnerRelayListEvidenceRepository } from "../packages/core/src/internal"
import { EVENT_KINDS } from "../packages/core/src/protocol/kernel"
import type { AccountNetworkMutationError } from "../packages/core/src/protocol/network/account-network-mutation"
import { admitFixture } from "./helpers/public-event"

const tables = [
  "ownerRelayListEvidence",
  "inboxDeclarationEvidence",
  "accountNetworkLocalState",
] as const
const testDb = new ConduitDB(`account-network-${crypto.randomUUID()}`, {
  indexedDB,
  IDBKeyRange,
})
const originalTables = tables.map((name) => db[name])
let restoreTransaction: () => void
/** Runs once, after the rows were read and verified, before the write starts. */
let beforeWrite: (() => Promise<unknown>) | undefined

beforeAll(async () => {
  await testDb.open()
  for (const name of tables) {
    ;(db as unknown as Record<string, unknown>)[name] = testDb[name]
  }
  const transaction = spyOn(db, "transaction").mockImplementation(((
    ...args: Parameters<typeof testDb.transaction>
  ) => {
    const hook = args[0] === "rw" ? beforeWrite : undefined
    if (!hook) return testDb.transaction(...args)
    beforeWrite = undefined
    return hook().then(() => testDb.transaction(...args))
  }) as unknown as typeof db.transaction)
  restoreTransaction = () => transaction.mockRestore()
})

afterAll(async () => {
  restoreTransaction()
  tables.forEach((name, index) => {
    ;(db as unknown as Record<string, unknown>)[name] = originalTables[index]
  })
  await testDb.delete()
})

async function storedRelayList() {
  const relayList = await admitFixture(
    finalizeEvent(
      {
        kind: EVENT_KINDS.RELAY_LIST,
        created_at: 1_700_000_000,
        content: "",
        tags: [["r", "wss://relay.example.test"]],
      },
      new Uint8Array(32).fill(16)
    )
  )
  const record =
    await createInMemoryOwnerRelayListEvidenceRepository().reconcile({
      pubkey: relayList.pubkey,
      observations: [
        {
          signedEvent: relayList,
          sourceRelayUrls: ["wss://relay.example.test"],
          observedAt: 1_000,
        },
      ],
      lookup: {
        coverage: "complete",
        observedAt: 1_000,
        hadEvent: true,
        eventId: relayList.id,
      },
      cachedAt: 1_000,
    })
  await testDb.ownerRelayListEvidence.put(record)
  const recordOutcomes = () =>
    repository
      .recordOutcomes({
        pubkey: relayList.pubkey,
        kind: EVENT_KINDS.RELAY_LIST,
        signedEventId: relayList.id,
        update: { observedAt: 2_000 },
      })
      .then(
        () => "written",
        (error: AccountNetworkMutationError) => error.code ?? error.message
      )
  return { record, recordOutcomes }
}

test("a row left as it was is written", async () => {
  const { recordOutcomes } = await storedRelayList()
  expect(await recordOutcomes()).toBe("written")
})

test("a row whose lookup changed while it was being verified is refused (was: written over)", async () => {
  const { record, recordOutcomes } = await storedRelayList()
  // Another tab records a newer lookup; the signed event stays the same.
  beforeWrite = () =>
    testDb.ownerRelayListEvidence.put({
      ...record,
      latestLookup: { ...record.latestLookup, observedAt: 1_500 },
      cachedAt: 1_500,
    })
  expect(await recordOutcomes()).toBe("evidence_changed")
  expect(
    (await testDb.ownerRelayListEvidence.get(record.pubkey))?.cachedAt
  ).toBe(1_500)
})
