// Sign-in session record: the session shapes per signer, the storage port, the stored-record parser, session equality and the connection rules.

import {
  AUTH_SESSION_VERSION,
  type AuthSessionMetadata,
} from "./auth-session-model"
import {
  parseNip46AuthSession,
  type Nip46AuthSession,
} from "./nip46-auth-session"

export type AuthMethod = AuthSession["type"]
export type AuthSessionDisposition = "retain_for_restore" | "discard"

/** Content-free metadata/authority failure, independent of signer transport. */
export class AuthSessionError extends Error {
  readonly operation?: string
  constructor(
    readonly code: "unavailable",
    message: string,
    options?: { cause?: unknown; operation?: string }
  ) {
    super(message, { cause: options?.cause })
    this.name = "AuthSessionError"
    this.operation = options?.operation
  }
}

function isHexKey(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value)
}

export interface Nip07AuthSession extends AuthSessionMetadata {
  type: "nip07"
}

export interface LocalKeyAuthSession extends AuthSessionMetadata {
  type: "local"
  localKeyRevision: string
  removalPending?: true
}

export type AuthSession =
  Nip07AuthSession | Nip46AuthSession | LocalKeyAuthSession

export interface AuthStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export function parseAuthSession(raw: string | null): AuthSession | null {
  if (raw === null) return null

  const legacyPubkey = raw.toLowerCase()
  if (isHexKey(legacyPubkey)) {
    return {
      version: AUTH_SESSION_VERSION,
      type: "nip07",
      userPubkey: legacyPubkey,
    }
  }

  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== "object" || value === null) return null
    const record = value as Record<string, unknown>
    if (record.version !== AUTH_SESSION_VERSION) return null

    if (record.type === "nip07" && isHexKey(record.userPubkey)) {
      return {
        version: AUTH_SESSION_VERSION,
        type: "nip07",
        userPubkey: record.userPubkey,
        ...(typeof record.authClaim === "string"
          ? { authClaim: record.authClaim }
          : {}),
      }
    }

    if (
      record.type === "local" &&
      isHexKey(record.userPubkey) &&
      typeof record.localKeyRevision === "string" &&
      /^[a-zA-Z0-9-]{1,80}$/.test(record.localKeyRevision)
    ) {
      return {
        version: AUTH_SESSION_VERSION,
        type: "local",
        userPubkey: record.userPubkey,
        localKeyRevision: record.localKeyRevision,
        ...(record.removalPending === true
          ? { removalPending: true as const }
          : {}),
        ...(typeof record.authClaim === "string"
          ? { authClaim: record.authClaim }
          : {}),
      }
    }
    return parseNip46AuthSession(record)
  } catch {
    return null
  }
}

export function authSessionsEqual(
  left: AuthSession | null,
  right: AuthSession | null
): boolean {
  // A removal marker changes restoration eligibility, not credential identity.
  const identity = (session: AuthSession | null) => {
    if (session?.type !== "local") return session
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- existing code; core was not linted before the restructure
    const { removalPending: _removalPending, ...rest } = session
    return rest
  }
  return JSON.stringify(identity(left)) === JSON.stringify(identity(right))
}

export function shouldRetireAuthSessionAfterAuthorityChange(
  invalidatedSession: AuthSession | null,
  storedSession: AuthSession | null
): boolean {
  return (
    invalidatedSession !== null &&
    (storedSession === null ||
      !authSessionsEqual(invalidatedSession, storedSession))
  )
}

export function canStartAuthConnection(
  mode: "interactive" | "restore",
  recoveryRequired: boolean,
  retirementBlocked = false
): boolean {
  return !retirementBlocked && (mode === "restore" || !recoveryRequired)
}

export type InvalidatedAuthSessionCleanupStatus =
  "removed" | "absent" | "replacement"

export interface InvalidatedAuthSessionCleanupOptions {
  storage?: AuthStorage
  retireCredentials: (
    expected: AuthSession,
    replacement: AuthSession | null,
    metadataVerified: boolean
  ) => Promise<void>
  withLock?: <T>(task: () => Promise<T>) => Promise<T>
  /** Logout or failed installation, when the caller owns the exact session. */
  retireExpectedCredentialsOnMetadataFailure?: boolean
  /** Local keys retain revoked public removal metadata until deletion commits. */
  retireCredentialsBeforeMetadata?: boolean
}

export interface AuthRevisionClaim {
  revision: string
  persisted: boolean
}

export interface AuthSessionAuthorityRevocation {
  freshRevisionPersisted: boolean
  authorityRevoked: boolean
  sessionRetained: boolean
}

export interface AuthSessionAuthorityRevocationOptions {
  sessionDisposition?: AuthSessionDisposition
}

/** A saved provider is the restore target, never a fallback to another provider. */
export function resolveAuthConnectionMethod(
  mode: "interactive" | "restore",
  savedSession: AuthSession | null,
  requested?: AuthMethod
): AuthMethod | undefined {
  if (mode === "interactive") return requested ?? "nip07"
  if (requested && savedSession && requested !== savedSession.type) {
    throw new AuthSessionError(
      "unavailable",
      "The saved signer method changed. Reconnect the intended account.",
      { operation: "restore session" }
    )
  }
  return savedSession?.type
}

export function isAccountAuthMethod(value: unknown): value is AuthMethod {
  return value === "nip07" || value === "nip46" || value === "local"
}
