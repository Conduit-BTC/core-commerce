/**
 * Shared world for tests that run the real order publishers end to end:
 * every table of the app database on in-memory IndexedDB, the in-process
 * relay network (`in-process-relay.ts`) as the only transport, and real
 * keys for a buyer and a merchant, each with a signed kind-10050 inbox list
 * on that network. A party signs in with `signIn`, which installs its
 * account signer and protected-read authority as the app's session does.
 * fetch throws; nothing leaves the process.
 */
import { afterAll, afterEach, beforeAll, beforeEach, spyOn } from "bun:test"
import { IDBKeyRange, indexedDB } from "fake-indexeddb"
import { finalizeEvent, getPublicKey } from "nostr-tools"
import * as nip44 from "nostr-tools/nip44"
import { ConduitDB } from "../../packages/core/src/db"
import {
  SessionSigner,
  __resetInboxDeclarationCache,
  activateAccountSigner,
  retireAccountSigner,
  type NostrKeySigner,
  type SignedPublicNostrEvent,
} from "../../packages/core/src/internal"
import { db } from "../../packages/core/src/platform-web/storage-dexie/database"
import {
  __resetProtectedReadSigner,
  installProtectedReadSigner,
} from "../../packages/core/src/engine/account/protected-read-authorization"
import { __resetRelayHealth } from "../../packages/core/src/platform-web/relay/relay-health"
import {
  installInProcessRelayNetwork,
  type InProcessRelayNetwork,
} from "./in-process-relay"
import { stubFetch } from "./fetch-stub"

export type Party = {
  secret: Uint8Array
  pubkey: string
  /** Relays named in the party's signed kind-10050 inbox list. */
  inbox: string[]
}

export const buyer: Party = party(71, [
  "wss://inbox-one.buyer-fixture.net",
  "wss://inbox-two.buyer-fixture.net",
])
export const merchant: Party = party(72, ["wss://inbox.merchant-fixture.net"])

function party(fill: number, inbox: string[]): Party {
  const secret = new Uint8Array(32).fill(fill)
  return { secret, pubkey: getPublicKey(secret), inbox }
}

/** A signer that holds the key, as the local-key signer does. */
export function keySigner(owner: Party): NostrKeySigner {
  const key = (pubkey: string) => nip44.getConversationKey(owner.secret, pubkey)
  return {
    authMethod: "local",
    pubkey: owner.pubkey,
    getPublicKey: async () => owner.pubkey,
    signEvent: async (event) => finalizeEvent(event, owner.secret),
    encryptNip44: async (pubkey, plaintext) =>
      nip44.encrypt(plaintext, key(pubkey)),
    decryptNip44: async (pubkey, ciphertext) =>
      nip44.decrypt(ciphertext, key(pubkey)),
    decryptLegacy: async () => {
      throw new Error("Unexpected legacy decryption")
    },
  }
}

export function inboxList(owner: Party): SignedPublicNostrEvent {
  return JSON.parse(
    JSON.stringify(
      finalizeEvent(
        {
          kind: 10050,
          created_at: Math.floor(Date.now() / 1000) - 60,
          content: "",
          tags: owner.inbox.map((url) => ["relay", url]),
        },
        owner.secret
      )
    )
  )
}

let active: SessionSigner | null = null

/** Sign `owner` in: account signer plus protected-read authority. */
export function signIn(owner: Party): SessionSigner {
  const signer = keySigner(owner)
  installProtectedReadSigner(signer, owner.pubkey, () => true)
  const session = new SessionSigner(signer, {
    expectedPubkey: owner.pubkey,
    revision: `test-${owner.pubkey.slice(0, 8)}`,
    authMethod: "local",
    getCapabilities: () => ({
      signEvent: true,
      nip44: true,
      nip04Decrypt: false,
    }),
    hasAuthority: () => true,
  })
  activateAccountSigner(session)
  active = session
  return session
}

/**
 * Install the world for the calling test file. Every app table is swapped
 * to a fresh in-memory database, cleared before each test, and the relay
 * network is fresh for each test with both inbox lists on it.
 */
export function installOrderPublishWorld(): {
  net: () => InProcessRelayNetwork
} {
  const testDb = new ConduitDB(`order-publish-${crypto.randomUUID()}`, {
    indexedDB,
    IDBKeyRange,
  })
  const tables = testDb.tables.map((table) => table.name)
  const original = Object.fromEntries(
    tables.map((name) => [
      name,
      (db as unknown as Record<string, unknown>)[name],
    ])
  )
  const originalFetch = globalThis.fetch
  let restoreTransaction = () => {}
  let restoreTable = () => {}
  let network: InProcessRelayNetwork | null = null

  beforeAll(async () => {
    await testDb.open()
    for (const name of tables)
      (db as unknown as Record<string, unknown>)[name] = (
        testDb as unknown as Record<string, unknown>
      )[name]
    const transaction = spyOn(db, "transaction").mockImplementation(
      testDb.transaction.bind(testDb) as never
    )
    const table = spyOn(db, "table").mockImplementation(
      testDb.table.bind(testDb) as never
    )
    restoreTransaction = () => transaction.mockRestore()
    restoreTable = () => table.mockRestore()
    globalThis.fetch = stubFetch(async () => {
      throw new Error("fetch is not available in order publish tests")
    })
  })

  beforeEach(async () => {
    await Promise.all(testDb.tables.map((table) => table.clear()))
    network = installInProcessRelayNetwork()
    network.seed(inboxList(buyer))
    network.seed(inboxList(merchant))
  })

  afterEach(() => {
    network?.uninstall()
    network = null
    if (active) retireAccountSigner(active)
    active = null
    __resetProtectedReadSigner()
    __resetInboxDeclarationCache()
    __resetRelayHealth()
  })

  afterAll(async () => {
    restoreTransaction()
    restoreTable()
    globalThis.fetch = originalFetch
    for (const name of tables)
      (db as unknown as Record<string, unknown>)[name] = original[name]
    await testDb.delete()
  })

  return {
    net: () => {
      if (!network) throw new Error("The relay network is installed per test")
      return network
    },
  }
}

/**
 * Open a gift wrap with the recipient's key the way NIP-17/59 defines it,
 * independently of the app's unwrap code: the wrap's NIP-44 layer, the
 * kind-13 seal and its signature, then the rumor.
 */
export function openGiftWrap(wrap: SignedPublicNostrEvent, recipient: Party) {
  const seal = JSON.parse(
    nip44.decrypt(
      wrap.content,
      nip44.getConversationKey(recipient.secret, wrap.pubkey)
    )
  ) as SignedPublicNostrEvent
  const rumor = JSON.parse(
    nip44.decrypt(
      seal.content,
      nip44.getConversationKey(recipient.secret, seal.pubkey)
    )
  ) as {
    id: string
    pubkey: string
    kind: number
    created_at: number
    tags: string[][]
    content: string
    sig?: string
  }
  return { seal, rumor }
}
