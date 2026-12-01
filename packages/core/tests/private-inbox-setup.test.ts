/**
 * Automatic private inbox setup (kind 10050) for a signed-in account.
 *
 * The lookup, reconciliation and publish path are the real ones. Relays are
 * simulated in memory, storage uses the in-memory repositories, and
 * signatures are real. No browser, no React, no network.
 */
import { afterEach, describe, expect, it } from "bun:test"
import { finalizeEvent, getPublicKey } from "nostr-tools"
import {
  NostrSignerError,
  __resetAccountNetworkMutationLocksForTests,
  __resetInboxDeclarationCache,
  __resetOwnerRelayListEvidenceForTests,
  __resetPrivateInboxSetupForTests,
  admitPublicEvent,
  createInMemoryAccountNetworkLocalStateRepository,
  createInMemoryAccountNetworkMutationRepository,
  createInMemoryInboxDeclarationEvidenceRepository,
  createInMemoryOwnerRelayListEvidenceRepository,
  defaultPrivateInboxRelayUrls,
  ensurePrivateInbox,
  resolveInboxDeclaration,
  type EnsurePrivateInboxDependencies,
  type NostrEventSigner,
  type SignedPublicNostrEvent,
  type VerifiedNostrEvent,
} from "../src/internal"
import {
  publishAccountNetworkMutation,
  reviewAccountNetworkMutation,
} from "../src/engine/account/account-network-mutation"
import { reconcileAccountNetworkPreferences } from "../src/engine/account/network-preferences"

const secretKey = new Uint8Array(32).fill(57)
const pubkey = getPublicKey(secretKey)
const relayA = "wss://relay.conduit.market"
const relayB = "wss://relay.ditto.pub"

afterEach(() => {
  __resetInboxDeclarationCache()
  __resetOwnerRelayListEvidenceForTests()
  __resetAccountNetworkMutationLocksForTests()
})

async function signedDeclaration(
  tags: string[][]
): Promise<VerifiedNostrEvent> {
  const admission = await admitPublicEvent(
    finalizeEvent(
      { kind: 10050, content: "", created_at: 1_700_000_000, tags },
      secretKey
    )
  )
  if (admission.status !== "verified") throw new Error("Fixture admission")
  return admission.event
}

/** Two simulated discovery relays that store what is published to them. */
function harness(
  options: {
    stored?: VerifiedNostrEvent[]
    down?: string[]
    sign?: NostrEventSigner["signEvent"]
  } = {}
) {
  const stored: VerifiedNostrEvent[] = [...(options.stored ?? [])]
  const down = new Set(options.down ?? [])
  const published: Array<{ relayUrl: string; event: SignedPublicNostrEvent }> =
    []
  const signed: SignedPublicNostrEvent[] = []
  let inboxLookups = 0

  const fetchEventsWithDiagnostics = async (
    filter: { kinds?: number[]; authors?: string[] },
    read: { relayUrls?: readonly string[] }
  ) => {
    if (filter.kinds?.includes(10050)) inboxLookups += 1
    const relayUrls = [...(read.relayUrls ?? [])]
    const successfulRelayUrls = relayUrls.filter((url) => !down.has(url))
    return {
      events:
        successfulRelayUrls.length === 0
          ? []
          : stored.filter(
              (event) =>
                filter.kinds?.includes(event.kind) &&
                filter.authors?.includes(event.pubkey)
            ),
      attemptedRelayUrls: relayUrls,
      successfulRelayUrls,
      failedRelayUrls: relayUrls.filter((url) => down.has(url)),
      cappedRelayUrls: [],
    }
  }

  const signer: NostrEventSigner = {
    authMethod: "nip07",
    getPublicKey: async () => pubkey,
    signEvent:
      options.sign ??
      (async (event) => {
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
      }),
  }

  const inboxEvidence = createInMemoryInboxDeclarationEvidenceRepository()
  const ownerEvidence = createInMemoryOwnerRelayListEvidenceRepository()
  const localState = createInMemoryAccountNetworkLocalStateRepository()
  const lookup = {
    fetchEventsWithDiagnostics:
      fetchEventsWithDiagnostics as unknown as NonNullable<
        NonNullable<
          EnsurePrivateInboxDependencies["resolveOptions"]
        >["fetchEventsWithDiagnostics"]
      >,
  }
  const dependencies: EnsurePrivateInboxDependencies = {
    resolveOptions: {
      ...lookup,
      relayUrls: [relayA, relayB],
      evidenceRepository: inboxEvidence,
      ownerRelayListEvidenceRepository: ownerEvidence,
      accountNetworkLocalStateRepository: localState,
    },
    reconcileOptions: {
      relayUrls: [relayA, relayB],
      ownerRelayList: { ...lookup, evidenceRepository: ownerEvidence },
      inboxDeclaration: { ...lookup, evidenceRepository: inboxEvidence },
      localStateRepository: localState,
    },
    mutation: {
      repository: createInMemoryAccountNetworkMutationRepository(),
      publishToRelay: async ({ relayUrl, signedEvent }) => {
        published.push({ relayUrl, event: signedEvent })
        const admission = await admitPublicEvent(signedEvent)
        if (admission.status === "verified") stored.push(admission.event)
        return "acked"
      },
      fetchEvents: async () => {
        throw new Error("Readback is not simulated")
      },
    },
  }

  return {
    dependencies,
    signer,
    down,
    published,
    signed,
    inboxLookups: () => inboxLookups,
    ensure: () => ensurePrivateInbox({ pubkey, signer, dependencies }),
  }
}

/** The tabs' shared lock: each run starts once the one before it ended. */
function sharedTabLock() {
  const tails = new Map<string, Promise<unknown>>()
  return <T>(name: string, run: () => Promise<T>) => {
    const next = (tails.get(name) ?? Promise.resolve()).then(run, run)
    tails.set(
      name,
      next.catch(() => undefined)
    )
    return next
  }
}

/** A signer whose prompt stays open until `approve()`; `signing` once open. */
function heldSigner(signer: NostrEventSigner) {
  let atSigner!: () => void
  const signing = new Promise<void>((resolve) => (atSigner = resolve))
  let approve!: () => void
  const approved = new Promise<void>((resolve) => (approve = resolve))
  const held: NostrEventSigner = {
    ...signer,
    signEvent: async (event) => {
      atSigner()
      await approved
      return signer.signEvent(event)
    },
  }
  return { signer: held, signing, approve }
}

describe("ensurePrivateInbox", () => {
  it("lists the app's default relay as the default inbox", () => {
    expect(defaultPrivateInboxRelayUrls()).toEqual([relayA])
  })

  it("declared: reports ready and publishes nothing", async () => {
    const test = harness({
      stored: [await signedDeclaration([["relay", "wss://inbox.example"]])],
    })
    expect(await test.ensure()).toEqual({
      status: "already_ready",
      relayUrls: ["wss://inbox.example"],
    })
    expect(test.signed).toHaveLength(0)
    expect(test.published).toHaveLength(0)
  })

  it("declared on two relays: keeps both and publishes nothing", async () => {
    // A declaration made before the one-relay default is never rewritten.
    const test = harness({
      stored: [
        await signedDeclaration([
          ["relay", relayA],
          ["relay", relayB],
        ]),
      ],
    })
    expect(await test.ensure()).toEqual({
      status: "already_ready",
      relayUrls: [relayA, relayB],
    })
    expect(test.signed).toHaveLength(0)
    expect(test.published).toHaveLength(0)
  })

  it("not_observed: signs and publishes exactly one kind-10050 for the default relays", async () => {
    const test = harness()
    const outcome = await test.ensure()

    expect(outcome.status).toBe("created")
    expect(test.signed).toHaveLength(1)
    expect(test.signed[0]!.kind).toBe(10050)
    expect(test.signed[0]!.tags).toEqual([["relay", relayA]])
    // The same signed event goes to each shared discovery relay; an account
    // without a relay list is not asked to sign a kind 10002.
    expect(new Set(test.published.map((entry) => entry.event.id))).toEqual(
      new Set([test.signed[0]!.id])
    )
    expect(test.published.map((entry) => entry.relayUrl).sort()).toEqual([
      relayA,
      relayB,
    ])
    expect(outcome).toEqual({
      status: "created",
      relayUrls: [relayA],
      eventId: test.signed[0]!.id,
      delivered: true,
    })
  })

  it("not_observed: a second call finds the declaration and does not publish again", async () => {
    const test = harness()
    expect((await test.ensure()).status).toBe("created")
    const publishedAfterFirst = test.published.length

    expect(await test.ensure()).toEqual({
      status: "already_ready",
      relayUrls: [relayA],
    })
    expect(test.signed).toHaveLength(1)
    expect(test.published).toHaveLength(publishedAfterFirst)
  })

  it("not_observed: concurrent calls share one signature and one outcome", async () => {
    const test = harness()
    const [first, second] = await Promise.all([test.ensure(), test.ensure()])

    expect(first.status).toBe("created")
    expect(second).toEqual(first)
    expect(test.signed).toHaveLength(1)
  })

  it("known issues 16: two tabs at once take turns; the second finds the first's declaration and signs nothing (was: each tab signed one)", async () => {
    const test = harness()
    const dependencies = { ...test.dependencies, requestLock: sharedTabLock() }
    // The first tab's signer prompt stays open until the second tab started.
    const firstTab = heldSigner(test.signer)

    const first = ensurePrivateInbox({
      pubkey,
      signer: firstTab.signer,
      dependencies,
    })
    await firstTab.signing
    // Another tab shares no run with this one.
    __resetPrivateInboxSetupForTests()
    const second = ensurePrivateInbox({
      pubkey,
      signer: test.signer,
      dependencies,
    })
    firstTab.approve()

    expect((await first).status).toBe("created")
    expect(await second).toEqual({
      status: "already_ready",
      relayUrls: [relayA],
    })
    expect(test.signed).toHaveLength(1)
  })

  it("known issues 17: Network settings in one tab and checkout's inbox setup in another take turns; the setup finds the list Network settings staged and signs nothing (was: both signed, and Network settings failed)", async () => {
    const test = harness()
    const requestLock = sharedTabLock()
    // Network settings makes relay B the account's relay and private inbox;
    // its signer prompt stays open while checkout starts in the other tab.
    const reviewed = reviewAccountNetworkMutation(
      await reconcileAccountNetworkPreferences(
        pubkey,
        test.dependencies.reconcileOptions
      ),
      {
        type: "set_roles",
        relays: [
          { url: relayB, read: true, publish: true, privateInbox: true },
        ],
        removedRelayUrls: [],
      }
    )
    const settingsTab = heldSigner(test.signer)
    const settings = publishAccountNetworkMutation({
      reviewed,
      authenticatedPubkey: pubkey,
      signer: settingsTab.signer,
      dependencies: { ...test.dependencies.mutation, requestLock },
    })
    await settingsTab.signing
    // The checkout tab shares nothing in memory with the settings tab.
    __resetAccountNetworkMutationLocksForTests()
    const checkout = ensurePrivateInbox({
      pubkey,
      signer: test.signer,
      dependencies: { ...test.dependencies, requestLock },
    })
    // Checkout goes as far as it can before the prompt is approved.
    await new Promise((resolve) => setTimeout(resolve, 20))
    settingsTab.approve()

    expect((await settings).status).toBe("staged")
    expect(await checkout).toEqual({
      status: "already_ready",
      relayUrls: [relayB],
    })
    // Network settings' relay list and inbox list; nothing from checkout.
    expect(test.signed.map((event) => [event.kind, event.tags])).toEqual([
      [10002, [["r", relayB]]],
      [10050, [["relay", relayB]]],
    ])
  })

  it("lookup_partial: never publishes", async () => {
    const test = harness({ down: [relayB] })
    expect(await test.ensure()).toEqual({
      status: "could_not_check",
      reason: "lookup_partial",
    })
    expect(test.signed).toHaveLength(0)
    expect(test.published).toHaveLength(0)
  })

  it("lookup_unavailable: never publishes", async () => {
    const test = harness({ down: [relayA, relayB] })
    expect(await test.ensure()).toEqual({
      status: "could_not_check",
      reason: "lookup_unavailable",
    })
    expect(test.signed).toHaveLength(0)
    expect(test.published).toHaveLength(0)
  })

  it("never publishes when the confirming lookup turns incomplete", async () => {
    const test = harness()
    const outcome = await ensurePrivateInbox({
      pubkey,
      signer: test.signer,
      dependencies: {
        ...test.dependencies,
        resolveInbox: async (...args) => {
          const resolution = await resolveInboxDeclaration(...args)
          test.down.add(relayB)
          return resolution
        },
      },
    })
    expect(outcome).toEqual({
      status: "could_not_check",
      reason: "lookup_partial",
    })
    expect(test.inboxLookups()).toBe(2)
    expect(test.signed).toHaveLength(0)
    expect(test.published).toHaveLength(0)
  })

  it("signed_empty: leaves the declaration for the user to restore", async () => {
    const test = harness({ stored: [await signedDeclaration([])] })
    expect(await test.ensure()).toEqual({
      status: "needs_user_action",
      reason: "signed_empty",
    })
    expect(test.signed).toHaveLength(0)
    expect(test.published).toHaveLength(0)
  })

  it("malformed: leaves the declaration for the user to repair", async () => {
    const test = harness({
      stored: [await signedDeclaration([["relay", "not a relay url"]])],
    })
    expect(await test.ensure()).toEqual({
      status: "needs_user_action",
      reason: "malformed",
    })
    expect(test.signed).toHaveLength(0)
    expect(test.published).toHaveLength(0)
  })

  it("signer_declined: reports the refusal and publishes nothing", async () => {
    const test = harness({
      sign: async () => {
        throw new NostrSignerError("authorization_denied")
      },
    })
    expect(await test.ensure()).toEqual({ status: "signer_declined" })
    expect(test.published).toHaveLength(0)
  })

  it("failed: an invalid account key is rejected before any lookup", async () => {
    const test = harness()
    expect(
      (
        await ensurePrivateInbox({
          pubkey: "not-a-key",
          signer: {
            getPublicKey: async () => pubkey,
            signEvent: async () => {
              throw new Error("unused")
            },
          },
        })
      ).status
    ).toBe("failed")
    expect(test.inboxLookups()).toBe(0)
  })
})

describe("Network settings in two tabs", () => {
  /** A Network settings review making `relayUrl` the relay and private inbox. */
  async function reviewInboxOn(
    test: ReturnType<typeof harness>,
    relayUrl: string
  ) {
    return reviewAccountNetworkMutation(
      await reconcileAccountNetworkPreferences(
        pubkey,
        test.dependencies.reconcileOptions
      ),
      {
        type: "set_roles",
        relays: [
          { url: relayUrl, read: true, publish: true, privateInbox: true },
        ],
        removedRelayUrls: [],
      }
    )
  }

  it("known issues 17: a review that waited while the other tab staged is refused before signing, so the user reviews again (was: it silently replaced the other tab's lists)", async () => {
    const test = harness()
    const dependencies = {
      ...test.dependencies.mutation,
      requestLock: sharedTabLock(),
    }
    // Both tabs review before either one commits.
    const firstReview = await reviewInboxOn(test, relayB)
    const secondReview = await reviewInboxOn(test, relayA)
    const firstTab = heldSigner(test.signer)
    const first = publishAccountNetworkMutation({
      reviewed: firstReview,
      authenticatedPubkey: pubkey,
      signer: firstTab.signer,
      dependencies,
    })
    await firstTab.signing
    // The second tab shares nothing in memory with the first.
    __resetAccountNetworkMutationLocksForTests()
    let secondTabSignatures = 0
    const second = publishAccountNetworkMutation({
      reviewed: secondReview,
      authenticatedPubkey: pubkey,
      signer: {
        ...test.signer,
        signEvent: async (event) => {
          secondTabSignatures += 1
          return test.signer.signEvent(event)
        },
      },
      dependencies,
    })
    // The second tab goes as far as it can before the first is approved.
    await new Promise((resolve) => setTimeout(resolve, 20))
    firstTab.approve()

    expect((await first).status).toBe("staged")
    expect(
      await second.then(
        () => null,
        (error: unknown) => error
      )
    ).toMatchObject({
      code: "evidence_changed",
      message: "Durable signed Network evidence changed before staging.",
    })
    expect(secondTabSignatures).toBe(0)
    const stored = await dependencies.repository!.get(pubkey)
    expect(stored.inboxDeclaration?.current.secureRelayUrls).toEqual([relayB])
  })
})
