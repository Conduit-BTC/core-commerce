/**
 * Known issues batch 9 (item 5): after each recent inbox read the inbox
 * reconciles that relay's history range (`reconcileRecentHistory` in
 * engine/messaging/commerce-inbox.ts, written by
 * `reconcileRecentHistoryTransaction` in
 * platform-web/storage-dexie/commerce-inbox-repository.ts). A complete window
 * on a relay with no stored range wrote nothing, so that relay was missing
 * from the history ranges until a partial window or an older page. It now
 * seeds the range row (not yet paged, like an incomplete window's seed).
 *
 * The real inbox and store on in-memory IndexedDB with a throwaway key; the
 * relay read result is a fixture. No relay.
 */
import { afterEach, expect, test } from "bun:test"
import { getPublicKey } from "nostr-tools"
import { IDBKeyRange, indexedDB } from "fake-indexeddb"
import { ConduitDB } from "../packages/core/src/db"
import {
  getProtectedReadAuthorization,
  type NostrKeySigner,
} from "../packages/core/src/internal"
import { CommerceInbox } from "../packages/core/src/engine/messaging/commerce-inbox"
import { CommerceInboxStore } from "../packages/core/src/platform-web/storage-dexie/commerce-inbox-store"
import {
  installProtectedReadSigner,
  __resetProtectedReadSigner,
} from "../packages/core/src/engine/account/protected-read-authorization"
import type { ProtectedInboxReadResult } from "../packages/core/src/engine/runtime/protected-inbox-read"

const principal = getPublicKey(new Uint8Array(32).fill(44))
const relayUrl = "wss://inbox.example.test"
const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  __resetProtectedReadSigner()
})

/** A complete recent window: one relay, EOSE, nothing capped or malformed. */
const completeWindow = {
  events: [],
  coverage: "complete",
  auth: {
    challengedCount: 0,
    succeededCount: 0,
    failedCount: 0,
    state: "not_challenged",
  },
  relayResult: {
    status: "success",
    attemptedCount: 1,
    completedCount: 1,
    failedCount: 0,
    relays: [
      {
        relayUrl,
        status: "success",
        eventCount: 0,
        malformedCount: 0,
        unusableCount: 0,
      },
    ],
    observations: [{ type: "eose", relayIndex: 0 }],
  },
} as unknown as ProtectedInboxReadResult

test("a complete recent window on a relay with no stored range writes its range row", async () => {
  const signer = { authMethod: "local", pubkey: principal } as NostrKeySigner
  installProtectedReadSigner(signer, principal, () => true)
  const authorization = getProtectedReadAuthorization(principal)
  if (!authorization) throw new Error("Fixture authority missing")
  const database = new ConduitDB(`inbox-range-${crypto.randomUUID()}`, {
    indexedDB,
    IDBKeyRange,
  })
  cleanups.push(() => database.delete())
  const store = new CommerceInboxStore(authorization, database)
  const inbox = new CommerceInbox(authorization, signer, store)
  cleanups.push(() => inbox.stop())

  await (
    inbox as unknown as {
      reconcileRecentHistory(
        relayUrl: string,
        transport: "nip17",
        result: ProtectedInboxReadResult
      ): Promise<void>
    }
  ).reconcileRecentHistory(relayUrl, "nip17", completeWindow)

  const rows = await database.commerceInboxRanges.toArray()
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({
    id: store.key(`${relayUrl}:nip17`),
    relayUrl,
    status: "partial",
    historyAttempted: false,
    observedCount: 0,
  })
})
