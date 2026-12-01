/**
 * Known issues batch 3 (item 9): after the buyer messaged the seller, or the
 * seller accepted, invoiced, confirmed or shipped, the orders screens said
 * "Showing saved orders. Some recent order updates may be missing." for up
 * to 30 s, on a healthy single relay with a complete read.
 *
 * Cause: a send stores its own copy of the message (the gift wrap addressed
 * to the sender) straight into the inbox store, as "queued". Only a read
 * starts opening queued messages, and the next read came with the 30 s
 * timer, so the view counted one update as not yet opened. The inbox now
 * opens a queued message as soon as it sees one. A message that cannot be
 * opened still marks the read incomplete.
 *
 * The real inbox and its store on in-memory IndexedDB, with a signer holding
 * a throwaway key. No relay is read. In a browser the store's table observer
 * repaints the inbox after the send's write; Dexie's observer does not fire
 * on in-memory IndexedDB here, so the test repaints the way it does.
 */
import { afterEach, describe, expect, it } from "bun:test"
import { finalizeEvent, getPublicKey } from "nostr-tools"
import * as nip44 from "nostr-tools/nip44"
import { IDBKeyRange, indexedDB } from "fake-indexeddb"
import { ConduitDB } from "../packages/core/src/db"
import {
  CommerceInbox,
  getProtectedReadAuthorization,
  type NostrKeySigner,
} from "../packages/core/src/internal"
import { CommerceInboxStore } from "../packages/core/src/platform-web/storage-dexie/commerce-inbox-store"
import {
  installProtectedReadSigner,
  __resetProtectedReadSigner,
} from "../packages/core/src/engine/account/protected-read-authorization"
import { wrapPrivateMessage } from "../packages/core/src/engine/messaging/private-message-primitives"
import { projectCommerceInbox } from "../packages/core/src/engine/catalog/commerce"
import { deriveProtectedReadPresentationState } from "../packages/core/src/engine/runtime/protected-read-state"

const secret = new Uint8Array(32).fill(41)
const principal = getPublicKey(secret)
const buyer = "a".repeat(64)
const databases: ConduitDB[] = []
const inboxes: CommerceInbox[] = []

afterEach(async () => {
  for (const inbox of inboxes.splice(0)) inbox.stop()
  for (const database of databases.splice(0)) await database.delete()
  __resetProtectedReadSigner()
})

function openInbox() {
  const decrypt = { fails: false }
  const key = (pubkey: string) => nip44.getConversationKey(secret, pubkey)
  const signer: NostrKeySigner = {
    authMethod: "local",
    pubkey: principal,
    getPublicKey: async () => principal,
    signEvent: async (event) => finalizeEvent(event, secret),
    encryptNip44: async (pubkey, plaintext) =>
      nip44.encrypt(plaintext, key(pubkey)),
    decryptNip44: async (pubkey, ciphertext) => {
      if (decrypt.fails) throw new Error("The signer could not open it")
      return nip44.decrypt(ciphertext, key(pubkey))
    },
    decryptLegacy: async () => {
      throw new Error("Unexpected legacy decryption")
    },
  } as NostrKeySigner
  installProtectedReadSigner(signer, principal, () => true)
  const authorization = getProtectedReadAuthorization(principal)
  if (!authorization) throw new Error("Fixture authority missing")
  const database = new ConduitDB(`own-copy-${crypto.randomUUID()}`, {
    indexedDB,
    IDBKeyRange,
  })
  databases.push(database)
  const inbox = new CommerceInbox(
    authorization,
    signer,
    new CommerceInboxStore(authorization, database)
  )
  inboxes.push(inbox)
  /** What a send stores: its own copy, addressed to the sender. */
  const ownCopy = (content: string) =>
    wrapPrivateMessage(
      {
        id: "",
        pubkey: principal,
        kind: 14,
        content,
        tags: [["p", buyer]],
        created_at: 1_800_000_000,
      },
      { pubkey: principal },
      signer
    )
  return { inbox, ownCopy, decrypt }
}

/** Repaint as the table observer does, then up to 1 s for the view to show
 * the stored copy with nothing in progress. */
async function settle(inbox: CommerceInbox) {
  await inbox.refresh()
  for (let i = 0; i < 100; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10))
    const { pending, diagnostics } = inbox.getSnapshot()
    const { queued, waiting_for_signer, opening } = diagnostics.states
    if (diagnostics.received > 0 && !pending)
      if (!queued && !waiting_for_signer && !opening) return
  }
}

/**
 * The notice state an orders screen derives from this view, after a complete
 * read of the relay (as in the order runs; this test reads no relay).
 */
function readState(inbox: CommerceInbox, visibleCount: number) {
  const snapshot = inbox.getSnapshot()
  const view = projectCommerceInbox(
    {
      ...snapshot,
      diagnostics: { ...snapshot.diagnostics, coverage: "complete" },
    },
    principal
  ).merchant
  return deriveProtectedReadPresentationState({
    visibleCount,
    meta: view.meta,
  })
}

describe("the sender's own copy of a message it just sent", () => {
  it("is opened at once, so the screens do not say updates may be missing", async () => {
    const { inbox, ownCopy } = openInbox()
    await inbox.initialize()
    await inbox.store.receive(await ownCopy("Thanks, received."))
    await settle(inbox)
    expect(inbox.getSnapshot().diagnostics.states).toEqual({ opened: 1 })
    expect(readState(inbox, 1)).toBe("complete")
  })

  it("one that cannot be opened still marks the read incomplete", async () => {
    const { inbox, ownCopy, decrypt } = openInbox()
    await inbox.initialize()
    decrypt.fails = true
    await inbox.store.receive(await ownCopy("Thanks, received."))
    await settle(inbox)
    expect(inbox.getSnapshot().decryptFailures).toHaveLength(1)
    expect(readState(inbox, 1)).toBe("cached")
  })
})
