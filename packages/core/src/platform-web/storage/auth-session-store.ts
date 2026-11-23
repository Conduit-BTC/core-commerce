import { sha256 } from "@noble/hashes/sha2.js"
import { bytesToHex } from "@noble/hashes/utils.js"
import { generateId } from "../../utils"
import { withBrowserAuthOperationLock } from "../signers/auth-operation-lock"
import { getNip46CredentialIdentity } from "../../protocol/identity"
import {
  AuthSessionError,
  parseAuthSession,
  authSessionsEqual,
  type AuthSession,
  type LocalKeyAuthSession,
  type AuthStorage,
  type InvalidatedAuthSessionCleanupStatus,
  type InvalidatedAuthSessionCleanupOptions,
  type AuthRevisionClaim,
  type AuthSessionAuthorityRevocation,
  type AuthSessionAuthorityRevocationOptions,
} from "../../protocol/identity/auth-session"

export const AUTH_STORAGE_KEY = "conduit:auth"
export const AUTH_REVISION_STORAGE_KEY = "conduit:auth:revision"
const AUTH_SESSION_REVOCATION_STORAGE_PREFIX = "conduit:auth:revoked:"
const LOCAL_KEY_REMOVAL_STORAGE_KEY = "conduit:auth:local-removal"

export function getDefaultAuthStorage(): AuthStorage | undefined {
  if (typeof window === "undefined") return undefined
  try {
    return window.localStorage
  } catch {
    return undefined
  }
}

function getAuthSessionRevocationStorageKey(session: AuthSession): string {
  const identity =
    session.type === "nip46"
      ? getNip46CredentialIdentity(session)
      : {
          version: session.version,
          type: session.type,
          userPubkey: session.userPubkey,
          authClaim: session.authClaim ?? null,
          ...(session.type === "local"
            ? { localKeyRevision: session.localKeyRevision }
            : {}),
        }
  const digest = bytesToHex(
    sha256(new TextEncoder().encode(JSON.stringify(identity)))
  )
  return `${AUTH_SESSION_REVOCATION_STORAGE_PREFIX}${digest}`
}

export function isAuthSessionRevoked(
  session: AuthSession,
  storage: AuthStorage | undefined = getDefaultAuthStorage()
): boolean {
  if (session.type === "local" && session.removalPending) return true
  if (!storage) return false
  try {
    if (session.type === "local") {
      const pending = parseAuthSession(
        storage.getItem(LOCAL_KEY_REMOVAL_STORAGE_KEY)
      )
      if (
        pending?.type === "local" &&
        pending.userPubkey === session.userPubkey &&
        pending.localKeyRevision === session.localKeyRevision
      )
        return true
    }
    return storage.getItem(getAuthSessionRevocationStorageKey(session)) === "1"
  } catch {
    return true
  }
}

export function markAuthSessionRevoked(
  session: AuthSession,
  storage: AuthStorage | undefined = getDefaultAuthStorage()
): boolean {
  if (!storage) return false
  const key = getAuthSessionRevocationStorageKey(session)
  try {
    storage.setItem(key, "1")
    return storage.getItem(key) === "1"
  } catch {
    return false
  }
}

export function readAuthSession(
  storage: AuthStorage | undefined = getDefaultAuthStorage()
): AuthSession | null {
  if (!storage) return null
  try {
    const session = parseAuthSession(storage.getItem(AUTH_STORAGE_KEY))
    return session && !isAuthSessionRevoked(session, storage) ? session : null
  } catch {
    return null
  }
}

/** A failed local deletion remains removable after restart, never restorable. */
export function readPendingLocalKeyRemoval(
  storage: AuthStorage | undefined = getDefaultAuthStorage()
): LocalKeyAuthSession | null {
  if (!storage) return null
  try {
    const pending = parseAuthSession(
      storage.getItem(LOCAL_KEY_REMOVAL_STORAGE_KEY)
    )
    if (pending?.type === "local") return pending
    const session = parseAuthSession(storage.getItem(AUTH_STORAGE_KEY))
    return session?.type === "local" && isAuthSessionRevoked(session, storage)
      ? session
      : null
  } catch {
    return null
  }
}

/** Public removal journal; never contains key bytes or an import representation. */
export function writePendingLocalKeyRemoval(
  session: LocalKeyAuthSession,
  storage: AuthStorage | undefined = getDefaultAuthStorage()
): boolean {
  if (!storage) return false
  try {
    const publicSession = parseAuthSession(JSON.stringify(session))
    const encoded = JSON.stringify(publicSession)
    storage.setItem(LOCAL_KEY_REMOVAL_STORAGE_KEY, encoded)
    if (storage.getItem(LOCAL_KEY_REMOVAL_STORAGE_KEY) === encoded) return true
  } catch {
    // A quota/partial failure can reject a new journal entry while allowing
    // replacement of the existing auth record. Preserve exact public retry
    // identity there, and verify it; never overwrite a concurrent account.
  }
  try {
    const current = parseAuthSession(storage.getItem(AUTH_STORAGE_KEY))
    if (
      current?.type !== "local" ||
      current.localKeyRevision !== session.localKeyRevision ||
      current.userPubkey !== session.userPubkey
    )
      return false
    const encoded = JSON.stringify({ ...current, removalPending: true })
    storage.setItem(AUTH_STORAGE_KEY, encoded)
    return storage.getItem(AUTH_STORAGE_KEY) === encoded
  } catch {
    return false
  }
}

export function clearPendingLocalKeyRemoval(
  session: LocalKeyAuthSession,
  storage: AuthStorage | undefined = getDefaultAuthStorage()
): boolean {
  if (!storage) return false
  try {
    const pending = parseAuthSession(
      storage.getItem(LOCAL_KEY_REMOVAL_STORAGE_KEY)
    )
    if (
      pending?.type !== "local" ||
      pending.localKeyRevision !== session.localKeyRevision ||
      pending.userPubkey !== session.userPubkey
    )
      return true
    storage.removeItem(LOCAL_KEY_REMOVAL_STORAGE_KEY)
    return storage.getItem(LOCAL_KEY_REMOVAL_STORAGE_KEY) === null
  } catch {
    return false
  }
}

type AuthSessionStorageSnapshot =
  | { status: "empty" }
  | { status: "invalid" }
  | { status: "session"; session: AuthSession }

export function inspectAuthSessionStorage(
  storage: AuthStorage | undefined = getDefaultAuthStorage(),
  operation = "verify saved signer session"
): AuthSessionStorageSnapshot {
  if (!storage) {
    throw new AuthSessionError(
      "unavailable",
      "The browser could not verify the saved signer session.",
      { operation }
    )
  }

  let raw: string | null
  try {
    raw = storage.getItem(AUTH_STORAGE_KEY)
  } catch (cause) {
    throw new AuthSessionError(
      "unavailable",
      "The browser could not verify the saved signer session.",
      { cause, operation }
    )
  }
  if (raw === null) return { status: "empty" }

  const session = parseAuthSession(raw)
  return session ? { status: "session", session } : { status: "invalid" }
}

export function writeAuthSession(
  session: AuthSession,
  storage: AuthStorage | undefined = getDefaultAuthStorage()
): boolean {
  if (!storage) return false
  const parsed = parseAuthSession(JSON.stringify(session))
  if (!parsed || isAuthSessionRevoked(parsed, storage)) return false
  try {
    storage.setItem(AUTH_STORAGE_KEY, JSON.stringify(parsed))
    return true
  } catch {
    return false
  }
}

/** Roll back only this failed install; a concurrent replacement owns its data. */
export function rollbackAuthSession(
  expected: AuthSession,
  previous: AuthSession | null,
  storage: AuthStorage | undefined = getDefaultAuthStorage()
): boolean {
  if (!storage) return false
  try {
    const current = parseAuthSession(storage.getItem(AUTH_STORAGE_KEY))
    if (!authSessionsEqual(current, expected)) return true
    if (previous) storage.setItem(AUTH_STORAGE_KEY, JSON.stringify(previous))
    else storage.removeItem(AUTH_STORAGE_KEY)
    return authSessionsEqual(
      parseAuthSession(storage.getItem(AUTH_STORAGE_KEY)),
      previous
    )
  } catch {
    return false
  }
}

/**
 * Retire one invalidated session without deleting a concurrently installed
 * replacement. Metadata removal and key retirement are verified while the
 * shared browser auth lock is held.
 */
export async function cleanupInvalidatedAuthSession(
  expected: AuthSession,
  options: InvalidatedAuthSessionCleanupOptions
): Promise<InvalidatedAuthSessionCleanupStatus> {
  const storage = options.storage ?? getDefaultAuthStorage()
  const withLock = options.withLock ?? withBrowserAuthOperationLock

  return withLock(async () => {
    const operation = "retire invalidated signer session"
    if (options.retireCredentialsBeforeMetadata) {
      let replacement: AuthSession | null = null
      let metadataVerified = false
      try {
        const snapshot = inspectAuthSessionStorage(storage, operation)
        metadataVerified = true
        if (
          snapshot.status === "session" &&
          !authSessionsEqual(snapshot.session, expected)
        )
          replacement = snapshot.session
      } catch (error) {
        if (!options.retireExpectedCredentialsOnMetadataFailure) throw error
      }
      await options.retireCredentials(expected, replacement, metadataVerified)
    }
    let status: InvalidatedAuthSessionCleanupStatus = "absent"
    let metadataError: unknown = null
    let replacement: AuthSession | null = null

    try {
      const before = inspectAuthSessionStorage(storage, operation)
      if (before.status === "empty") {
        status = "absent"
      } else if (
        before.status === "session" &&
        !authSessionsEqual(before.session, expected)
      ) {
        status = "replacement"
      } else {
        try {
          storage?.removeItem(AUTH_STORAGE_KEY)
        } catch (cause) {
          throw new AuthSessionError(
            "unavailable",
            "The browser could not erase the invalidated signer session.",
            { cause, operation }
          )
        }

        const afterRemoval = inspectAuthSessionStorage(storage, operation)
        if (
          afterRemoval.status === "invalid" ||
          (afterRemoval.status === "session" &&
            authSessionsEqual(afterRemoval.session, expected))
        ) {
          throw new AuthSessionError(
            "unavailable",
            "The browser could not verify that the invalidated signer session was erased.",
            { operation }
          )
        }
        status = afterRemoval.status === "session" ? "replacement" : "removed"
      }

      const current = inspectAuthSessionStorage(storage, operation)
      replacement = current.status === "session" ? current.session : null
    } catch (cause) {
      metadataError = cause
    }

    if (metadataError && !options.retireExpectedCredentialsOnMetadataFailure) {
      throw metadataError
    }

    if (!options.retireCredentialsBeforeMetadata)
      await options.retireCredentials(expected, replacement, !metadataError)

    if (metadataError) throw metadataError
    return status
  })
}

export function forgetAuthSession(
  storage: AuthStorage | undefined = getDefaultAuthStorage()
): boolean {
  if (!storage) return false
  try {
    storage.removeItem(AUTH_STORAGE_KEY)
    return storage.getItem(AUTH_STORAGE_KEY) === null
  } catch {
    return false
  }
}

export function readAuthRevision(
  storage: AuthStorage | undefined = getDefaultAuthStorage()
): string {
  if (!storage) return ""
  try {
    return storage.getItem(AUTH_REVISION_STORAGE_KEY) ?? ""
  } catch {
    return ""
  }
}

/**
 * Acquire a fresh cross-tab authority claim and prove it was written. A caller
 * must not treat an older readable revision as its own when setItem() fails.
 */
export function claimAuthRevision(
  storage: AuthStorage | undefined = getDefaultAuthStorage()
): AuthRevisionClaim {
  const revision = generateId()
  if (!storage) return { revision, persisted: false }
  try {
    storage.setItem(AUTH_REVISION_STORAGE_KEY, revision)
    return {
      revision,
      persisted: storage.getItem(AUTH_REVISION_STORAGE_KEY) === revision,
    }
  } catch {
    return { revision, persisted: false }
  }
}

/**
 * Revoke one active session before asynchronous cleanup begins. Recoverable
 * metadata is retained only when a fresh cross-tab revision was written and
 * read back and the exact saved session remains available.
 */
export function revokeAuthSessionAuthority(
  expected: AuthSession,
  storage: AuthStorage | undefined = getDefaultAuthStorage(),
  options: AuthSessionAuthorityRevocationOptions = {}
): AuthSessionAuthorityRevocation {
  const claim = claimAuthRevision(storage)
  // Preserve exact retry identity before a failed revocation-marker write can
  // fall back to removing the auth record. In particular, overwriting the
  // existing record may still work when allocating a new storage key fails.
  if (
    expected.type === "local" &&
    options.sessionDisposition === "discard" &&
    writePendingLocalKeyRemoval(expected, storage)
  ) {
    return {
      freshRevisionPersisted: claim.persisted,
      authorityRevoked: true,
      sessionRetained: false,
    }
  }
  if (options.sessionDisposition !== "discard" && claim.persisted) {
    let sessionRetained: boolean
    try {
      const snapshot = inspectAuthSessionStorage(
        storage,
        "revoke signer authority"
      )
      sessionRetained =
        snapshot.status === "session" &&
        authSessionsEqual(snapshot.session, expected)
    } catch {
      sessionRetained = false
    }
    if (sessionRetained) {
      return {
        freshRevisionPersisted: true,
        authorityRevoked: true,
        sessionRetained: true,
      }
    }
  }

  const revocationMarked = markAuthSessionRevoked(expected, storage)
  if (revocationMarked) {
    return {
      freshRevisionPersisted: claim.persisted,
      authorityRevoked: true,
      sessionRetained: false,
    }
  }

  if (!storage) {
    return {
      freshRevisionPersisted: claim.persisted,
      authorityRevoked: false,
      sessionRetained: false,
    }
  }

  try {
    const before = inspectAuthSessionStorage(storage, "revoke signer authority")
    if (
      before.status === "empty" ||
      (before.status === "session" &&
        !authSessionsEqual(before.session, expected))
    ) {
      return {
        freshRevisionPersisted: false,
        authorityRevoked: true,
        sessionRetained: false,
      }
    }
    storage.removeItem(AUTH_STORAGE_KEY)
    const after = inspectAuthSessionStorage(storage, "revoke signer authority")
    const authorityRevoked =
      after.status === "empty" ||
      (after.status === "session" &&
        !authSessionsEqual(after.session, expected))
    return {
      freshRevisionPersisted: claim.persisted,
      authorityRevoked,
      sessionRetained: false,
    }
  } catch {
    return {
      freshRevisionPersisted: claim.persisted,
      authorityRevoked: false,
      sessionRetained: false,
    }
  }
}

export function bumpAuthRevision(
  storage: AuthStorage | undefined = getDefaultAuthStorage()
): string {
  if (!storage) return ""
  const revision = generateId()
  try {
    storage.setItem(AUTH_REVISION_STORAGE_KEY, String(revision))
    return revision
  } catch {
    return readAuthRevision(storage)
  }
}

/** Metadata is a restore candidate; only the current claim grants authority. */
export function hasAuthSessionAuthority(
  expected: AuthSession,
  metadataPersisted: boolean,
  storage: AuthStorage | undefined = getDefaultAuthStorage()
): boolean {
  if (!expected.authClaim || readAuthRevision(storage) !== expected.authClaim)
    return false
  return (
    !metadataPersisted || authSessionsEqual(readAuthSession(storage), expected)
  )
}
