/**
 * Known issues batch 22 (item 3): an order update that arrived while the
 * seller's tab sat idle (browser-extension signer) could not be opened and
 * stayed missing. The orders notice's Retry only read the relays again, and
 * a reload did not open it either; only "Retry opening" in the collapsed
 * recovery panel did.
 *
 * Now the notice's Retry also opens again what it counts as not opened
 * (retryDecode), even when the read it starts beside it is already opening
 * another message; and the inbox opens again, once, on start and when the
 * tab is shown again, the gift wraps a signer failure left
 * (provider_unavailable, retryable_failure). Never a declined, malformed or
 * legacy one, and nothing while the session signer is paused after a
 * decline: those wait for the button.
 *
 * The real inbox and its store on in-memory IndexedDB, with a signer holding
 * a throwaway key whose answers the test sets. No relay is read.
 */
import { afterEach, describe, expect, it } from "bun:test"
import { finalizeEvent, getPublicKey } from "nostr-tools"
import * as nip44 from "nostr-tools/nip44"
import { IDBKeyRange, indexedDB } from "fake-indexeddb"
import { ConduitDB } from "../packages/core/src/db"
import {
  CommerceInbox,
  getProtectedReadAuthorization,
  NostrSignerError,
  SessionSigner,
  type NostrKeySigner,
} from "../packages/core/src/internal"
import type { CommerceInboxSnapshot } from "../packages/core/src/engine/messaging/commerce-inbox"
import { CommerceInboxStore } from "../packages/core/src/platform-web/storage-dexie/commerce-inbox-store"
import {
  installProtectedReadSigner,
  __resetProtectedReadSigner,
} from "../packages/core/src/engine/account/protected-read-authorization"
import { wrapPrivateMessage } from "../packages/core/src/engine/messaging/private-message-primitives"
import type { InboxDecodeState } from "../packages/core/src/protocol/messaging/inbox-store-model"
import { observeInbox } from "../packages/core/src/react/useCommerceInbox"

const secret = new Uint8Array(32).fill(43)
const principal = getPublicKey(secret)
const buyerSecret = new Uint8Array(32).fill(44)
const buyer = getPublicKey(buyerSecret)
const databases: ConduitDB[] = []
const inboxes: CommerceInbox[] = []
const globals = globalThis as Record<string, unknown>

afterEach(async () => {
  for (const inbox of inboxes.splice(0)) inbox.stop()
  for (const database of databases.splice(0)) await database.delete()
  __resetProtectedReadSigner()
  delete globals.window
  delete globals.document
})

/** How the signer answers decryption requests, as the test sets it. */
type Answer = "ok" | "fails" | "declines" | "invalid"

function fixture({ session = false } = {}) {
  const signer = {
    answer: "ok" as Answer,
    /** While set, decryption waits for it. */
    hold: null as Promise<void> | null,
    decrypts: 0,
    legacyDecrypts: 0,
  }
  const key = (pubkey: string) => nip44.getConversationKey(secret, pubkey)
  const plain: NostrKeySigner = {
    authMethod: "local",
    pubkey: principal,
    getPublicKey: async () => principal,
    signEvent: async (event) => finalizeEvent(event, secret),
    encryptNip44: async (pubkey, plaintext) =>
      nip44.encrypt(plaintext, key(pubkey)),
    decryptNip44: async (pubkey, ciphertext) => {
      signer.decrypts += 1
      if (signer.hold) await signer.hold
      if (signer.answer === "declines")
        throw new NostrSignerError("authorization_denied")
      if (signer.answer === "invalid")
        throw new NostrSignerError("invalid_ciphertext")
      if (signer.answer === "fails")
        throw new Error("The extension could not open it")
      return nip44.decrypt(ciphertext, key(pubkey))
    },
    decryptLegacy: async () => {
      signer.legacyDecrypts += 1
      throw new Error("Unexpected legacy decryption")
    },
  } as NostrKeySigner
  const accountSigner = session
    ? new SessionSigner(plain, {
        expectedPubkey: principal,
        revision: "test",
        authMethod: "nip07",
        getCapabilities: () => ({
          signEvent: true,
          nip44: true,
          nip04Decrypt: true,
        }),
        hasAuthority: () => true,
      })
    : plain
  installProtectedReadSigner(accountSigner, principal, () => true)
  const authorization = getProtectedReadAuthorization(principal)
  if (!authorization) throw new Error("Fixture authority missing")
  const database = new ConduitDB(`decode-recovery-${crypto.randomUUID()}`, {
    indexedDB,
    IDBKeyRange,
  })
  databases.push(database)
  /** A new inbox over the same device store, as after a reload. */
  const open = () => {
    const inbox = new CommerceInbox(
      authorization,
      accountSigner,
      new CommerceInboxStore(authorization, database)
    )
    inboxes.push(inbox)
    return inbox
  }
  let sent = 0
  /** A gift wrap addressed to this account (its own copy of a message). */
  const giftWrap = () =>
    wrapPrivateMessage(
      {
        id: "",
        pubkey: principal,
        kind: 14,
        content: `Order update ${(sent += 1)}`,
        tags: [["p", buyer]],
        created_at: 1_800_000_000 + sent,
      },
      { pubkey: principal },
      plain
    )
  /** A legacy (kind 4) message to this account. */
  const legacyMessage = () =>
    finalizeEvent(
      {
        kind: 4,
        content: "legacy",
        tags: [["p", principal]],
        created_at: 1_800_000_000,
      },
      buyerSecret
    )
  return { signer, accountSigner, open, giftWrap, legacyMessage }
}

/** Store a message as a past session left it: in `state`, already tried. */
async function leftIn(
  inbox: CommerceInbox,
  event: Parameters<CommerceInboxStore["receive"]>[0],
  state: InboxDecodeState
) {
  await inbox.store.receive(event)
  const row = await inbox.store.claim(inbox.store.key(event.id), "past-tab")
  await inbox.store.commit(row!, "past-tab", state)
}

function states(inbox: CommerceInbox) {
  return inbox.getSnapshot().diagnostics.transportStates
}

/** Up to 1 s for the inbox to reach `done`, repainting as the table observer does. */
async function until(
  inbox: CommerceInbox,
  done: (snapshot: CommerceInboxSnapshot) => boolean
) {
  for (let i = 0; i < 100; i += 1) {
    await inbox.refresh()
    const snapshot = inbox.getSnapshot()
    if (!snapshot.pending && done(snapshot)) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe("a message a signer failure left unopened", () => {
  it("is opened again by the notice's Retry, even while the read beside it is opening another message", async () => {
    const { signer, open, giftWrap } = fixture()
    const inbox = open()
    await inbox.initialize()
    await leftIn(inbox, await giftWrap(), "retryable_failure")

    // The read the Retry starts brings a new message, and opening it waits
    // on the signer when the retry begins.
    let release!: () => void
    signer.hold = new Promise((resolve) => (release = resolve))
    await inbox.ingest(await giftWrap())
    const retried = inbox.retryDecode()
    signer.hold = null
    release()
    await retried

    expect(states(inbox).nip17).toEqual({ opened: 2 })
  })

  it("is opened again on start, after a reload; a declined, malformed or legacy one waits for the button", async () => {
    const { signer, open, giftWrap, legacyMessage } = fixture()
    const before = open()
    await before.initialize()
    await leftIn(before, await giftWrap(), "provider_unavailable")
    await leftIn(before, await giftWrap(), "retryable_failure")
    await leftIn(before, await giftWrap(), "permission_declined")
    await leftIn(before, await giftWrap(), "malformed")
    await leftIn(before, legacyMessage(), "retryable_failure")
    before.stop()

    const inbox = open()
    await inbox.initialize()
    await until(inbox, (snapshot) => !!snapshot.diagnostics.states.opened)

    expect(states(inbox).nip17).toEqual({
      opened: 2,
      permission_declined: 1,
      malformed: 1,
    })
    expect(states(inbox).nip04).toEqual({ retryable_failure: 1 })
    expect(signer.legacyDecrypts).toBe(0)
  })

  it("is opened again once when the tab is shown again, but not while the session signer is paused after a decline; the button resumes it", async () => {
    const { signer, accountSigner, open, giftWrap } = fixture({
      session: true,
    })
    const inbox = open()
    await inbox.initialize()

    // Through the session signer an extension error reads as unavailable.
    signer.answer = "fails"
    await inbox.ingest(await giftWrap())
    await until(
      inbox,
      (snapshot) => !!snapshot.diagnostics.states.provider_unavailable
    )
    expect(states(inbox).nip17).toEqual({ provider_unavailable: 1 })

    // Shown again: one more try, which fails the same way and stops there.
    const tried = signer.decrypts
    await inbox.recoverDecode()
    expect(signer.decrypts).toBe(tried + 1)
    expect(states(inbox).nip17).toEqual({ provider_unavailable: 1 })

    signer.answer = "ok"
    await inbox.recoverDecode()
    expect(states(inbox).nip17).toEqual({ opened: 1 })

    // A decline elsewhere in this session pauses background decryption.
    signer.answer = "declines"
    await expect(
      accountSigner.decryptNip44(buyer, "ciphertext")
    ).rejects.toThrow()
    signer.answer = "ok"
    await leftIn(inbox, await giftWrap(), "provider_unavailable")
    await inbox.refresh()
    const paused = signer.decrypts
    await inbox.recoverDecode()
    expect(signer.decrypts).toBe(paused)
    expect(states(inbox).nip17).toEqual({ opened: 1, provider_unavailable: 1 })

    await inbox.retryDecode()
    expect(states(inbox).nip17).toEqual({ opened: 2 })
  })
})

describe("known issues 23: a message whose ciphertext the signer calls invalid", () => {
  it("is not sent to the signer again on start or when the tab is shown (was: every time, as a signer failure)", async () => {
    const { signer, open, giftWrap } = fixture()
    const inbox = open()
    await inbox.initialize()
    signer.answer = "invalid"
    await inbox.ingest(await giftWrap())
    await until(
      inbox,
      (snapshot) => !!snapshot.diagnostics.states.invalid_envelope
    )
    expect(states(inbox).nip17).toEqual({ invalid_envelope: 1 })

    const tried = signer.decrypts
    await inbox.recoverDecode()
    inbox.stop()
    const reloaded = open()
    await reloaded.initialize()
    await reloaded.recoverDecode()
    expect(signer.decrypts).toBe(tried)
    expect(states(reloaded).nip17).toEqual({ invalid_envelope: 1 })
  })
})

describe("the inbox's wake-ups", () => {
  it("open again what a signer failure left when the tab is shown, not while it is hidden", async () => {
    const listeners = new Map<string, () => void>()
    globals.window = {
      addEventListener: (type: string, listener: () => void) =>
        listeners.set(type, listener),
      removeEventListener: (type: string) => listeners.delete(type),
    }
    const document = { visibilityState: "hidden" }
    globals.document = document
    let recoveries = 0
    const owner = {
      initialize: async () => {},
      getSnapshot: () => ({}),
      subscribe: () => () => {},
      syncRecent: async () => ({ diagnostics: { coverage: "complete" } }),
      recoverDecode: async () => {
        recoveries += 1
      },
    } as unknown as CommerceInbox
    const stop = observeInbox(
      owner,
      false,
      () => {},
      () => {},
      () => {}
    )
    listeners.get("visibilitychange")?.()
    expect(recoveries).toBe(0)
    document.visibilityState = "visible"
    listeners.get("visibilitychange")?.()
    expect(recoveries).toBe(1)
    stop()
    expect(listeners.has("visibilitychange")).toBe(false)
  })
})
