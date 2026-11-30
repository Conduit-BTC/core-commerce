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
 * Known issues batch 20 (item 1): a relay list (kind 10002) Network settings
 * staged while relays refused it was sent again only from Network settings.
 * The setup now sends it again too, as it was signed, after the caller has
 * its answer and within the same wait.
 *
 * Known issues batch 23 (Devin's review of batches 18 and 20): the staged
 * list went to its relays one at a time, so a first relay that took the
 * write and never answered used up the whole wait, and the next relay was
 * never tried, at any later setup either. All unresolved relays are now sent
 * the list at once, and what each answered is recorded.
 *
 * The production storage (the lookup and the Network mutation share its
 * tables) on in-memory IndexedDB, real signatures. Relays are simulated in
 * memory; opening a real connection fails the test.
 */
import { afterAll, beforeAll, expect, it, mock, spyOn } from "bun:test"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createElement } from "react"
import { IDBKeyRange, indexedDB } from "fake-indexeddb"
import { finalizeEvent, getPublicKey } from "nostr-tools"
import { ConduitDB } from "../src/db"
import { db } from "../src/platform-web/storage-dexie/database"
import {
  dexieAccountNetworkMutationRepository,
  publishAccountNetworkMutation,
  reviewAccountNetworkMutation,
  withAccountMutationLock,
} from "../src/engine/account/account-network-mutation"
import { reconcileAccountNetworkPreferences } from "../src/engine/account/network-preferences"
import * as inboxSetup from "../src/engine/account/private-inbox-setup"
import * as auth from "../src/react/AuthContext"
import * as conduitSession from "../src/react/ConduitSessionContext"
import { INBOX_DECLARATION_QUERY_KEY } from "../src/react/useInboxDeclaration"
import { usePrivateInboxSetup } from "../src/react/usePrivateInboxSetup"
import { installHookWindow, renderHook } from "./support/render-hook"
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
  /** Per relay, overriding `mode`. */
  const modeOf = new Map<string, Writes>()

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
        const writeMode = modeOf.get(relayUrl) ?? mode
        if (writeMode === "unanswered") {
          await new Promise<void>((resolve) => unanswered.push(resolve))
          return "timed_out"
        }
        if (writeMode === "refused") throw new Error("connection refused")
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
    signer,
    dependencies,
    stored,
    signed,
    writes,
    writesAre(next: Writes) {
      mode = next
      modeOf.clear()
      if (next !== "unanswered") unanswered.splice(0).forEach((end) => end())
    },
    writesTo(relayUrl: string, next: Writes) {
      modeOf.set(relayUrl, next)
    },
    ensure: (extra: EnsurePrivateInboxDependencies = {}) =>
      ensurePrivateInbox({
        pubkey,
        signer,
        dependencies: { ...dependencies, ...extra },
      }),
    /** Network settings makes relay A the account's relay and private inbox. */
    async saveNetworkSettings() {
      const reviewed = reviewAccountNetworkMutation(
        await reconcileAccountNetworkPreferences(pubkey, {
          requestingAccountPubkey: pubkey,
          authenticatedPubkey: pubkey,
          ...dependencies.reconcileOptions,
        }),
        {
          type: "set_roles",
          relays: [
            { url: relayA, read: true, publish: true, privateInbox: true },
          ],
          removedRelayUrls: [],
        }
      )
      return await publishAccountNetworkMutation({
        reviewed,
        authenticatedPubkey: pubkey,
        signer,
        dependencies: dependencies.mutation,
      })
    },
    /** Resolves once the running setup, if any, has let go of the lock. */
    runEnded: () =>
      withAccountMutationLock(pubkey, undefined, async () => undefined),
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
  expect(
    test.writes
      .slice(6)
      .map((write) => write.relayUrl)
      .sort()
  ).toEqual([relayA, relayB].sort())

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
    // The writes in flight end; past the wait nothing more is sent.
    test.writesAre("refused")
  }
  await new Promise((resolve) => setTimeout(resolve, 20))
  // Both relays were sent the list at once (known issues 23; was: relay A
  // alone, which held the whole wait).
  expect(
    test.writes
      .slice(2)
      .map((write) => write.relayUrl)
      .sort()
  ).toEqual([relayA, relayB].sort())
  expect(test.signed).toHaveLength(1)
})

it("known issues 23: a first relay that takes the write and never answers does not keep the second from getting the list, and its acceptance is recorded (was: the second relay was never tried)", async () => {
  const test = account(62)
  const first = await test.ensure()
  expect(first).toMatchObject({ status: "created", delivered: false })
  const list = test.signed[0]!

  test.writesTo(relayA, "unanswered")
  test.writesTo(relayB, "accepted")
  reload()
  await test.ensure({ pendingDeliveryWaitMs: 50 })
  expect(test.stored.map(exactBytes)).toEqual([exactBytes(list)])
  expect(
    test.writes
      .slice(2)
      .map((write) => write.relayUrl)
      .sort()
  ).toEqual([relayA, relayB].sort())

  // Relay A's write times out; relay B's acceptance is kept.
  test.writesAre("refused")
  await test.runEnded()
  const outcomes = (
    await dexieAccountNetworkMutationRepository.get(test.pubkey)
  ).inboxDeclaration?.pendingDistribution?.relayOutcomes
  expect(
    outcomes?.find((outcome) => outcome.relayUrl === relayB)?.publishStatus
  ).toBe("acked")
  expect(test.signed).toHaveLength(1)
})

it("known issues 20: a relay list Network settings staged while relays refused it is sent again by the next setup, as signed, after the caller has its answer (was: only from Network settings)", async () => {
  const test = account(60)
  test.writesAre("accepted")
  expect(await test.ensure()).toMatchObject({ delivered: true })

  // Relays refuse Network settings' new relay list; the inbox list stands.
  test.writesAre("refused")
  reload()
  expect(await test.saveNetworkSettings()).toMatchObject({ status: "staged" })
  expect(test.signed.map((event) => event.kind)).toEqual([10050, 10002])
  const relayList = test.signed[1]!
  const relayListWrites = () =>
    test.writes.filter((write) => write.event.id === relayList.id)
  const firstAttempts = relayListWrites().length
  expect(firstAttempts).toBeGreaterThan(0)

  // Relays that never answer: the caller has its answer while the setup is
  // still sending the relay list; nothing is signed and the list stays
  // pending.
  test.writesAre("unanswered")
  reload()
  const ready = { status: "already_ready" as const, relayUrls: [relayA] }
  expect(
    await Promise.race([
      test.ensure(),
      new Promise((resolve) =>
        setTimeout(() => resolve("still waiting"), 1_000)
      ),
    ])
  ).toEqual(ready)
  for (
    let turn = 0;
    turn < 100 && relayListWrites().length === firstAttempts;
    turn++
  )
    await new Promise((resolve) => setTimeout(resolve, 10))
  // Both of its relays at once (known issues 23; was one: the first held
  // the whole wait).
  expect(relayListWrites()).toHaveLength(firstAttempts + 2)
  test.writesAre("refused")
  await test.runEnded()
  expect(test.signed).toHaveLength(2)
  const pending = (await dexieAccountNetworkMutationRepository.get(test.pubkey))
    .ownerRelayList?.pendingDistribution
  expect(pending?.signedEvent.id).toBe(relayList.id)
  expect(
    pending?.relayOutcomes?.map((outcome) => outcome.publishStatus)
  ).not.toContain("acked")

  // Past the setup's wait nothing is sent.
  const attempted = relayListWrites().length
  reload()
  expect(await test.ensure({ pendingDeliveryWaitMs: 0 })).toEqual(ready)
  await test.runEnded()
  expect(relayListWrites()).toHaveLength(attempted)

  // Relays are back: the next setup sends the bytes Network settings signed.
  test.writesAre("accepted")
  reload()
  expect(await test.ensure()).toEqual(ready)
  await test.runEnded()
  expect(test.signed).toHaveLength(2)
  const delivered = test.stored.filter((event) => event.kind === 10002)
  expect(delivered.length).toBeGreaterThan(0)
  for (const event of delivered) {
    expect(exactBytes(event)).toEqual(exactBytes(relayList))
  }

  // Accepted: nothing more is sent.
  const sent = test.writes.length
  reload()
  expect(await test.ensure()).toEqual(ready)
  await test.runEnded()
  expect(test.writes).toHaveLength(sent)
  expect(test.signed).toHaveLength(2)
})

it("known issues 20: when the setup has sent Network settings' relay list after its answer, the Network settings view's sources are told: its preferences are read again and the inbox status invalidated (was: it kept showing the list pending)", async () => {
  const test = account(61)
  test.writesAre("accepted")
  expect(await test.ensure()).toMatchObject({ delivered: true })
  test.writesAre("refused")
  reload()
  expect(await test.saveNetworkSettings()).toMatchObject({ status: "staged" })
  const relayList = test.signed[1]!
  test.writesAre("accepted")
  reload()

  // The app's hook over the real setup, with this test's simulated relays.
  const refetchPreferences = mock(async () => null)
  const client = new QueryClient()
  const invalidated: unknown[] = []
  const realEnsure = inboxSetup.ensurePrivateInbox
  const restoreWindow = installHookWindow()
  const stubs = [
    spyOn(auth, "useAuth").mockReturnValue({
      accountPubkey: test.pubkey,
      pubkey: test.pubkey,
      signer: test.signer,
      signerReadiness: "ready",
      authGeneration: 1,
    } as never),
    spyOn(conduitSession, "useConduitSession").mockReturnValue({
      accountNetworkPreferences: { refetch: refetchPreferences },
    } as never),
    spyOn(inboxSetup, "ensurePrivateInbox").mockImplementation((input) =>
      realEnsure({
        ...input,
        dependencies: {
          ...test.dependencies,
          ...input.dependencies,
          mutation: {
            ...test.dependencies.mutation,
            ...input.dependencies?.mutation,
          },
        },
      })
    ),
    spyOn(client, "invalidateQueries").mockImplementation((async (filters: {
      queryKey?: unknown
    }) => {
      invalidated.push(filters.queryKey)
    }) as never),
  ]
  const view = await renderHook(
    () => usePrivateInboxSetup(),
    undefined,
    (probe) => createElement(QueryClientProvider, { client }, probe)
  )
  try {
    let outcome: unknown
    await view.run(async () => {
      outcome = await view.result.ensure()
    })
    expect(outcome).toEqual({ status: "already_ready", relayUrls: [relayA] })
    await view.run(() => test.runEnded())

    expect(
      test.stored.filter((event) => event.id === relayList.id).length
    ).toBeGreaterThan(0)
    expect(refetchPreferences).toHaveBeenCalled()
    expect(invalidated).toContainEqual([
      INBOX_DECLARATION_QUERY_KEY,
      test.pubkey,
    ])
  } finally {
    await view.unmount()
    for (const stub of stubs) stub.mockRestore()
    restoreWindow()
    client.clear()
  }
})
