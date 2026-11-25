/**
 * Known issues batch 18 (item 1): an inbox list (kind 10050) the setup
 * signed while relays refused every write stayed staged and undelivered.
 * Every later setup, in the same tab or after a reload, found that local
 * list, reported the inbox ready and sent nothing, so no relay ever got it
 * (only Network settings' Retry sent it). The setup now reads the staged
 * list first: one no relay accepted yet is sent again, as it was signed,
 * and reported as not yet delivered. It never signs another. The caller
 * waits for that no longer than the lookup it comes before took (about
 * 9 s): relays that never answer no longer hold an order for the 60 s relay
 * limit.
 *
 * The production storage (the lookup and the Network mutation share its
 * tables) on in-memory IndexedDB, real signatures. Relays are simulated in
 * memory; opening a real connection fails the test.
 */
import { afterAll, beforeAll, expect, it } from "bun:test"
import { IDBKeyRange, indexedDB } from "fake-indexeddb"
import { finalizeEvent, getPublicKey } from "nostr-tools"
import { ConduitDB } from "../src/db"
import { db } from "../src/platform-web/storage-dexie/database"
import { dexieAccountNetworkMutationRepository } from "../src/engine/account/account-network-mutation"
import {
  __resetAccountNetworkMutationLocksForTests,
  __resetInboxDeclarationCache,
  __resetOwnerRelayListEvidenceForTests,
  __resetPrivateInboxSetupForTests,
  admitPublicEvent,
  ensurePrivateInbox,
  type EnsurePrivateInboxDependencies,
  type NostrEventSigner,
  type SignedPublicNostrEvent,
  type VerifiedNostrEvent,
} from "../src/internal"

const tables = [
  "ownerRelayListEvidence",
  "inboxDeclarationEvidence",
  "accountNetworkLocalState",
] as const
const testDb = new ConduitDB(`private-inbox-${crypto.randomUUID()}`, {
  indexedDB,
  IDBKeyRange,
})
const shared = db as unknown as Record<string, unknown>
const original = {
  tables: tables.map((name) => shared[name]),
  transaction: db.transaction,
  WebSocket: globalThis.WebSocket,
}

beforeAll(async () => {
  await testDb.open()
  for (const name of tables) shared[name] = testDb[name]
  shared.transaction = testDb.transaction.bind(testDb)
  globalThis.WebSocket = class {
    constructor() {
      throw new Error("This test opens no relay connection")
    }
  } as unknown as typeof WebSocket
})

afterAll(async () => {
  tables.forEach((name, index) => (shared[name] = original.tables[index]))
  shared.transaction = original.transaction
  globalThis.WebSocket = original.WebSocket
  await testDb.delete()
})

const relayA = "wss://relay.conduit.market"
const relayB = "wss://relay.ditto.pub"

/** What a new tab starts with: shared storage, nothing in memory. */
function reload(): void {
  __resetPrivateInboxSetupForTests()
  __resetInboxDeclarationCache()
  __resetOwnerRelayListEvidenceForTests()
  __resetAccountNetworkMutationLocksForTests()
}

function exactBytes(event: SignedPublicNostrEvent) {
  const { id, pubkey, created_at, kind, tags, content, sig } = event
  return { id, pubkey, created_at, kind, tags, content, sig }
}

type Writes = "refused" | "accepted" | "unanswered"

/**
 * One account and two simulated relays that answer every lookup (nothing
 * found until a write is accepted) and treat writes as `writes` says.
 */
function account(fill: number) {
  const secretKey = new Uint8Array(32).fill(fill)
  const pubkey = getPublicKey(secretKey)
  const stored: VerifiedNostrEvent[] = []
  const signed: SignedPublicNostrEvent[] = []
  const writes: Array<{ relayUrl: string; event: SignedPublicNostrEvent }> = []
  const unanswered: Array<() => void> = []
  let mode: Writes = "refused"

  const fetchEventsWithDiagnostics = async (
    filter: { kinds?: number[]; authors?: string[] },
    read: { relayUrls?: readonly string[] }
  ) => {
    const relayUrls = [...(read.relayUrls ?? [])]
    return {
      events: stored.filter(
        (event) =>
          filter.kinds?.includes(event.kind) &&
          filter.authors?.includes(event.pubkey)
      ),
      attemptedRelayUrls: relayUrls,
      successfulRelayUrls: relayUrls,
      failedRelayUrls: [],
      cappedRelayUrls: [],
    }
  }
  const lookup = {
    fetchEventsWithDiagnostics:
      fetchEventsWithDiagnostics as unknown as NonNullable<
        NonNullable<
          EnsurePrivateInboxDependencies["resolveOptions"]
        >["fetchEventsWithDiagnostics"]
      >,
  }
  // No repository is passed: the lookup and the mutation use the app's.
  const dependencies: EnsurePrivateInboxDependencies = {
    resolveOptions: { ...lookup, relayUrls: [relayA, relayB] },
    reconcileOptions: {
      relayUrls: [relayA, relayB],
      ownerRelayList: lookup,
      inboxDeclaration: lookup,
    },
    mutation: {
      publishToRelay: async ({ relayUrl, signedEvent }) => {
        writes.push({ relayUrl, event: signedEvent })
        if (mode === "unanswered") {
          await new Promise<void>((resolve) => unanswered.push(resolve))
          return "timed_out"
        }
        if (mode === "refused") throw new Error("connection refused")
        const admission = await admitPublicEvent(signedEvent)
        if (admission.status === "verified") stored.push(admission.event)
        return "acked"
      },
      fetchEvents: async () => {
        throw new Error("Readback is not simulated")
      },
    },
  }
  const signer: NostrEventSigner = {
    authMethod: "nip07",
    getPublicKey: async () => pubkey,
    signEvent: async (event) => {
      const signedEvent = finalizeEvent(
        {
          kind: event.kind,
          content: event.content,
          created_at: event.created_at,
          tags: event.tags,
        },
        secretKey
      )
      signed.push(signedEvent)
      return signedEvent
    },
  }
  return {
    pubkey,
    stored,
    signed,
    writes,
    writesAre(next: Writes) {
      mode = next
      if (next !== "unanswered") unanswered.splice(0).forEach((end) => end())
    },
    ensure: (extra: EnsurePrivateInboxDependencies = {}) =>
      ensurePrivateInbox({
        pubkey,
        signer,
        dependencies: { ...dependencies, ...extra },
      }),
  }
}

it("known issues 18: a list no relay accepted is sent again as signed, never signed again (was: reported ready, never sent)", async () => {
  const test = account(58)

  // Relays answer the lookup but refuse every write.
  const first = await test.ensure()
  expect(test.signed).toHaveLength(1)
  const notDelivered = {
    status: "created" as const,
    relayUrls: [relayA],
    eventId: test.signed[0]!.id,
    delivered: false,
  }
  expect(first).toEqual(notDelivered)
  expect(test.writes).toHaveLength(2)

  // The same tab, then after a reload: sent again, nothing signed.
  expect(await test.ensure()).toEqual(notDelivered)
  reload()
  expect(await test.ensure()).toEqual(notDelivered)
  expect(test.signed).toHaveLength(1)
  expect(test.writes).toHaveLength(6)

  // Relays are back: the next setup delivers the bytes signed first.
  test.writesAre("accepted")
  reload()
  expect(await test.ensure()).toEqual({ ...notDelivered, delivered: true })
  expect(test.signed).toHaveLength(1)
  expect(test.stored.map(exactBytes)).toEqual([
    exactBytes(test.signed[0]!),
    exactBytes(test.signed[0]!),
  ])
  expect(test.writes.slice(6).map((write) => write.relayUrl)).toEqual([
    relayA,
    relayB,
  ])

  // Delivered: the ordinary lookup answers, and nothing more is sent.
  reload()
  expect(await test.ensure()).toEqual({
    status: "already_ready",
    relayUrls: [relayA],
  })
  expect(test.signed).toHaveLength(1)
  expect(test.writes).toHaveLength(8)
})

it("known issues 18: relays that never answer hold the setup only for its wait; it says not delivered, signs nothing and leaves the list pending (was: until the relays answered)", async () => {
  const test = account(59)
  const first = await test.ensure()
  expect(first).toMatchObject({ status: "created", delivered: false })

  test.writesAre("unanswered")
  reload()
  try {
    const outcome = await Promise.race([
      test.ensure({ pendingDeliveryWaitMs: 50 }),
      new Promise((resolve) =>
        setTimeout(() => resolve("still waiting"), 1_000)
      ),
    ])
    expect(outcome).toEqual(first)
    expect(test.signed).toHaveLength(1)
    const pending = (
      await dexieAccountNetworkMutationRepository.get(test.pubkey)
    ).inboxDeclaration?.pendingDistribution
    expect(pending?.signedEvent.id).toBe(test.signed[0]!.id)
    expect(
      pending?.relayOutcomes?.map((outcome) => outcome.publishStatus)
    ).not.toContain("acked")
  } finally {
    // The write in flight ends; past the wait the retry stops there.
    test.writesAre("refused")
  }
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(test.writes.slice(2).map((write) => write.relayUrl)).toEqual([relayA])
  expect(test.signed).toHaveLength(1)
})
