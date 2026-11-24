// Sign-in connection rules: the status, signer readiness and recovery shapes, the restore-attempt bookkeeping, the connect options, the retained account and exact-delivery retry scope rules, the signer client metadata and the failed-attempt resolution shape.

import type { ClientMetadata } from "nostr-tools/nip46"
import {
  type AuthMethod,
  type AuthSession,
  authSessionsEqual,
} from "./auth-session"

export type AuthStatus =
  "disconnected" | "restoring" | "connecting" | "connected" | "error"

export interface RemoteSignerRecoveryState {
  restoreError: string | null
}

export type AuthSignerReadiness =
  "disconnected" | "pending" | "ready" | "unavailable" | "incompatible"

export type AuthConnectMode = "interactive" | "restore"

export function shouldReuseConnectedAuthSession(
  mode: AuthConnectMode,
  connected: boolean
): boolean {
  return mode === "restore" && connected
}

export interface AuthRestorePendingState {
  attempt: number
  active: boolean
  owner: string | null
}

export function beginAuthRestorePending(
  state: AuthRestorePendingState,
  owner: string
): AuthRestorePendingState {
  return {
    attempt: state.attempt + 1,
    active: true,
    owner,
  }
}

export function isAuthRestoreAttemptCurrent(
  state: AuthRestorePendingState,
  attempt: number
): boolean {
  return state.active && state.attempt === attempt
}

export function settleAuthRestorePending(
  state: AuthRestorePendingState,
  attempt?: number
): { state: AuthRestorePendingState; settled: boolean } {
  if (attempt !== undefined && attempt !== state.attempt) {
    return { state, settled: false }
  }

  return {
    state: {
      attempt: state.attempt + 1,
      active: false,
      owner: null,
    },
    settled: true,
  }
}

export interface AuthConnectOptions {
  /** Input is consumed/cleared only inside the security-critical local module. */
  localKeyInput?: HTMLInputElement
  mode?: AuthConnectMode
  method?: AuthMethod
  nip46Flow?: "bunker" | "nostrconnect"
  bunkerUri?: string
}

export function getRetainedAuthAccountPubkey(
  session: AuthSession | null,
  preserveSessionIdentity: boolean
): string | null {
  return preserveSessionIdentity && session?.type === "nip46"
    ? session.userPubkey
    : null
}

export function isExactDeliveryRetryScopeCurrent(input: {
  owner: string
  generation: number
  currentGeneration: number
  connected: boolean
  connecting: boolean
  activeSession: AuthSession | null
  recoverySession: AuthSession | null
  recoveryAvailable: boolean
  retirementBlocked: boolean
  retainedRevision: string | null
  currentRevision: string
  storedSession: AuthSession | null
}): boolean {
  if (
    input.generation !== input.currentGeneration ||
    input.connecting ||
    input.retirementBlocked
  )
    return false
  if (input.connected) {
    const active = input.activeSession
    return Boolean(
      active &&
      active.userPubkey === input.owner &&
      active.authClaim === input.currentRevision &&
      (active.type !== "nip46" ||
        authSessionsEqual(active, input.storedSession))
    )
  }
  const recovery = input.recoverySession
  return Boolean(
    input.recoveryAvailable &&
    recovery?.type === "nip46" &&
    recovery.userPubkey === input.owner &&
    input.retainedRevision &&
    input.retainedRevision === input.currentRevision &&
    authSessionsEqual(recovery, input.storedSession)
  )
}

/** What a remote signer shows about the app: its name, page origin and icon. */
export function resolveSignerClientMetadata(
  origin: string | undefined,
  signerClientIcon: string | undefined,
  name: string
): ClientMetadata {
  const metadata: ClientMetadata = { name, url: origin }
  if (!signerClientIcon) return metadata
  try {
    metadata.image = new URL(signerClientIcon, origin).href
  } catch {
    // An icon that cannot resolve to an absolute URL is left out.
  }
  return metadata
}

export type FailedAuthAttemptResolution =
  | { kind: "continue"; failure: unknown }
  | { kind: "ignore" }
  | {
      kind: "authority-retry"
      message: string
      reject: boolean
    }
  | {
      kind: "cleanup-error"
      message: string
      reject: boolean
    }
