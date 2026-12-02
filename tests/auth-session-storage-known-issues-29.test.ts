/**
 * Sign-in session storage edge cases (known issues 29): the session write
 * reads back what it wrote, so a write the browser dropped or another tab
 * replaced is not reported saved, and session equality ignores the order a
 * record's keys were written in. A restore whose refreshed metadata is not
 * saved keeps the remote signer pairing. Storage is a Map; no browser, no
 * relay.
 */
import { describe, expect, it } from "bun:test"
import {
  AUTH_REVISION_STORAGE_KEY,
  AUTH_STORAGE_KEY,
  claimAuthRevision,
  readAuthSession,
  revokeAuthSessionAuthority,
  rollbackAuthSession,
  writeAuthSession,
} from "../packages/core/src/platform-web/storage/auth-session-store"
import {
  persistRemoteSignerSession,
  restoreRemoteSigner,
} from "../packages/core/src/platform-web/signers/remote-signer"
import {
  AuthConnectionInvariantError,
  shouldRetireRemoteSignerAfterRestoreFailure,
} from "../packages/core/src/platform-web/signers/auth-connect"
import { retireAuthSession } from "../packages/core/src/engine/account/auth-session-lifecycle"
import type { RemoteSignerKeyVault } from "../packages/core/src/platform-web/signers/remote-signer-vault"
import {
  authSessionsEqual,
  type AuthSession,
  type AuthStorage,
} from "../packages/core/src/protocol/identity/auth-session"
import type { Nip46AuthSession } from "../packages/core/src/protocol/identity/nip46-auth-session"

const user = "a".repeat(64)

/** Web Storage over a Map, with the two ways a write can fail to stick. */
class MapStorage implements AuthStorage {
  readonly items = new Map<string, string>()
  /** Keys whose writes are dropped without an error. */
  readonly dropped = new Set<string>()
  /** Another tab's write that lands right after each write here. */
  replaceWith: string | null = null
  getItem(key: string) {
    return this.items.get(key) ?? null
  }
  setItem(key: string, value: string) {
    if (this.dropped.has(key)) return
    this.items.set(key, this.replaceWith ?? value)
  }
  removeItem(key: string) {
    this.items.delete(key)
  }
}

const nip07: AuthSession = {
  version: 1,
  type: "nip07",
  userPubkey: user,
  authClaim: "claim-1",
}
/** The same session, its keys written in another order. */
const nip07Reordered = {
  authClaim: "claim-1",
  userPubkey: user,
  type: "nip07",
  version: 1,
} as AuthSession

const local: AuthSession = {
  version: 1,
  type: "local",
  userPubkey: user,
  localKeyRevision: "revision-1",
}

const nip46: Nip46AuthSession = {
  version: 1,
  type: "nip46",
  clientKeyId: "client-key-000001",
  remoteSignerPubkey: "b".repeat(64),
  relayUrls: ["wss://one.example", "wss://two.example"],
  userPubkey: user,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
}
const nip46Reordered = Object.fromEntries(
  Object.entries(nip46).reverse()
) as unknown as Nip46AuthSession

function keyVault() {
  const keys = new Map<string, string>()
  const removed: string[] = []
  const vault: RemoteSignerKeyVault = {
    prepare: async () => {},
    store: async (id, key) => {
      keys.set(id, key)
    },
    load: async (id) => keys.get(id) ?? null,
    remove: async (id) => {
      keys.delete(id)
      removed.push(id)
    },
  }
  return { vault, keys, removed }
}

describe("known issues 29: the session write reads back", () => {
  it("a write the browser drops without an error is not reported saved (was: saved)", () => {
    const storage = new MapStorage()
    storage.dropped.add(AUTH_STORAGE_KEY)
    expect(writeAuthSession(local, storage)).toBe(false)
    expect(storage.getItem(AUTH_STORAGE_KEY)).toBeNull()
  })

  it("a write another tab replaces at once is not reported saved, and the other tab's session is left alone", () => {
    const storage = new MapStorage()
    const other = JSON.stringify({ ...local, localKeyRevision: "revision-2" })
    storage.replaceWith = other
    expect(writeAuthSession(local, storage)).toBe(false)
    expect(storage.getItem(AUTH_STORAGE_KEY)).toBe(other)
  })

  it("a write that sticks is reported saved, in the parser's key order", () => {
    const storage = new MapStorage()
    expect(writeAuthSession(nip07Reordered, storage)).toBe(true)
    expect(storage.getItem(AUTH_STORAGE_KEY)).toBe(JSON.stringify(nip07))
    expect(readAuthSession(storage)).toEqual(nip07)
  })

  it("a remote signer session whose save is dropped is not reported saved, and its new connection key is removed", async () => {
    const storage = new MapStorage()
    storage.dropped.add(AUTH_STORAGE_KEY)
    const { vault, keys, removed } = keyVault()
    expect(
      await persistRemoteSignerSession(
        {
          session: nip46,
          clientPrivateKey: "c".repeat(64),
          clientKeyAlreadyPersisted: false,
        },
        storage,
        vault
      )
    ).toBe(false)
    expect(removed).toEqual([nip46.clientKeyId])
    expect(keys.size).toBe(0)
  })
})

describe("known issues 29: session equality ignores key order", () => {
  it("the same session with its keys in another order is equal (was: not); other values still differ", () => {
    expect(authSessionsEqual(nip07, nip07Reordered)).toBe(true)
    expect(authSessionsEqual(nip46, nip46Reordered)).toBe(true)
    expect(
      authSessionsEqual(nip07, { ...nip07Reordered, authClaim: "claim-2" })
    ).toBe(false)
    // Relay order is part of the value; only object keys are reordered.
    expect(
      authSessionsEqual(nip46, {
        ...nip46Reordered,
        relayUrls: [...nip46.relayUrls].reverse(),
      })
    ).toBe(false)
    // A removal marker is still not part of the identity.
    expect(
      authSessionsEqual(local, { ...local, removalPending: true } as never)
    ).toBe(true)
    expect(authSessionsEqual(null, null)).toBe(true)
    expect(authSessionsEqual(null, nip07)).toBe(false)
  })

  it("rolling back a failed install whose session was built in another key order restores the previous session (was: the failed one stayed installed)", () => {
    const storage = new MapStorage()
    const previous: AuthSession = { ...nip07, authClaim: "claim-0" }
    expect(writeAuthSession(previous, storage)).toBe(true)
    expect(writeAuthSession(nip07, storage)).toBe(true)

    expect(rollbackAuthSession(nip07Reordered, previous, storage)).toBe(true)
    expect(readAuthSession(storage)).toEqual(previous)
  })

  it("an abandoned remote signer connection removes the session it saved, whatever its key order (was: left in place)", async () => {
    const storage = new MapStorage()
    const { vault, removed } = keyVault()
    let checks = 0
    expect(
      await persistRemoteSignerSession(
        {
          session: nip46Reordered,
          clientPrivateKey: "c".repeat(64),
          clientKeyAlreadyPersisted: false,
        },
        storage,
        vault,
        // Current before the write, abandoned after it.
        () => ++checks === 1
      )
    ).toBe(false)
    expect(storage.getItem(AUTH_STORAGE_KEY)).toBeNull()
    expect(removed).toEqual([nip46.clientKeyId])
  })
})

describe("known issues 29: a restore whose metadata is not saved keeps the pairing", () => {
  const clientKey = "c".repeat(64)

  /** A paired remote signer as a page load finds it. */
  async function savedPairing(key = clientKey) {
    const storage = new MapStorage()
    const saved: Nip46AuthSession = { ...nip46, authClaim: "claim-0" }
    storage.setItem(AUTH_REVISION_STORAGE_KEY, "claim-0")
    expect(writeAuthSession(saved, storage)).toBe(true)
    const vault = keyVault()
    await vault.vault.store(saved.clientKeyId, key)
    return { storage, saved, ...vault }
  }

  /** The storage side of AuthContext's restore failure handler. */
  async function handleRestoreFailure(
    failure: unknown,
    { storage, saved, vault }: Awaited<ReturnType<typeof savedPairing>>
  ) {
    if (!shouldRetireRemoteSignerAfterRestoreFailure(failure)) return
    revokeAuthSessionAuthority(saved, storage, {
      sessionDisposition: "discard",
    })
    await retireAuthSession(saved, {
      storage,
      keyVault: vault,
      withLock: async (task) => task(),
    })
  }

  it("only the refreshed metadata write is dropped: the restore fails, the pairing key and session stay for a later attempt (was: key deleted)", async () => {
    const pairing = await savedPairing()
    const { storage, saved, vault, keys, removed } = pairing
    storage.dropped.add(AUTH_STORAGE_KEY)
    const claim = claimAuthRevision(storage)
    expect(claim.persisted).toBe(true)
    expect(
      await persistRemoteSignerSession(
        {
          session: { ...saved, authClaim: claim.revision },
          clientPrivateKey: clientKey,
          clientKeyAlreadyPersisted: true,
        },
        storage,
        vault
      )
    ).toBe(false)

    await handleRestoreFailure(
      new AuthConnectionInvariantError("storage", "not saved"),
      pairing
    )
    expect(removed).toEqual([])
    expect(keys.get(saved.clientKeyId)).toBe(clientKey)
    storage.dropped.clear()
    expect(readAuthSession(storage)).toEqual(saved)
  })

  it("an unreadable pairing key still retires the pairing (unchanged)", async () => {
    const pairing = await savedPairing("not a key")
    const { storage, saved, vault, removed } = pairing
    const failure = await restoreRemoteSigner(saved, {
      keyVault: vault,
      authStorage: storage,
    }).catch((error: unknown) => error)
    expect((failure as Error).message).toContain("key is unavailable")

    await handleRestoreFailure(failure, pairing)
    expect(removed).toEqual([saved.clientKeyId])
    expect(storage.getItem(AUTH_STORAGE_KEY)).toBeNull()
  })
})
