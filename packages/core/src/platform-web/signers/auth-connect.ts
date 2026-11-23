// Browser signer connection for sign-in: NIP-07 detection and capabilities, the NIP-07 connect attempt with its timeout, retry and messages, and the cleanup decision after a failed attempt.

import "./nip07-window"
import type { AccountSignerCapabilities } from "../../engine/ports/nostr-event-signer"
import {
  Nip07SessionSigner,
  type Nip07SessionSignerError,
} from "./nip07-signer"
import {
  abandonRemoteSignerConnection,
  rollbackAndAbandonRemoteSignerConnection,
  type RemoteSignerConnection,
} from "./remote-signer"
import { isTransientNip07BridgeError } from "./signing-retry"
import type {
  AuthConnectMode,
  FailedAuthAttemptResolution,
} from "../../protocol/identity/auth-connection"

export type AuthSignerCapabilities = AccountSignerCapabilities

const INTERACTIVE_SIGNER_APPROVAL_TIMEOUT_MS = 30_000
const RESTORE_SIGNER_APPROVAL_TIMEOUT_MS = 4_000
const INTERACTIVE_TRANSIENT_CONNECT_RETRY_DELAYS_MS = [250, 750] as const
const RESTORE_TRANSIENT_CONNECT_RETRY_DELAYS_MS = [250] as const

export const SIGNER_AUTHORITY_RETRY_MESSAGE =
  "This browser lost signer authority or could not read site storage. Check site storage permissions and reconnect."
export const REMOTE_SIGNER_CLEANUP_MESSAGE =
  "This browser could not erase a stale remote signer connection. Clear this site's storage before reconnecting."

export function hasNip07(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.nostr?.getPublicKey === "function" &&
    typeof window.nostr?.signEvent === "function"
  )
}

export function getNip07Capabilities(): AuthSignerCapabilities {
  return {
    signEvent: hasNip07(),
    nip44:
      typeof window !== "undefined" &&
      typeof window.nostr?.nip44?.encrypt === "function" &&
      typeof window.nostr?.nip44?.decrypt === "function",
    nip04Decrypt:
      typeof window !== "undefined" &&
      typeof window.nostr?.nip04?.decrypt === "function",
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function getMissingSignerMessage(mode: AuthConnectMode): string {
  if (mode === "restore") {
    return "Reconnect your signer to continue. Conduit could not find a complete NIP-07 signer in this browser."
  }

  return "No complete NIP-07 signer found. Install or unlock a Nostr signer, then try again."
}

function getSignerTimeoutMessage(mode: AuthConnectMode): string {
  if (mode === "restore") {
    return "Reconnect your signer to continue. Your browser signer may require a fresh button click before it shows an approval prompt."
  }

  return "Signer approval timed out. Unlock your signer, check for an extension approval prompt, then try again."
}

function getSignerBridgeReadyMessage(mode: AuthConnectMode): string {
  if (mode === "restore") {
    return "Reconnect your signer to continue. Your browser signer extension was not ready yet."
  }

  return "Your signer extension was not ready yet. Unlock or reopen your signer, then try again."
}

export function isTransientNip07ConnectError(error: unknown): boolean {
  return isTransientNip07BridgeError(error)
}

export function normalizeSignerConnectError(
  error: unknown,
  mode: AuthConnectMode
): Error {
  if (!(error instanceof Error)) {
    return new Error("Failed to connect signer")
  }

  if (/timed out/i.test(error.message)) {
    return new Error(getSignerTimeoutMessage(mode))
  }

  if (isTransientNip07ConnectError(error)) {
    return new Error(getSignerBridgeReadyMessage(mode))
  }

  if (/not available|not found/i.test(error.message)) {
    return new Error(getMissingSignerMessage(mode))
  }

  return error
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string
): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(message)), timeoutMs)
  })

  try {
    return await Promise.race([promise, timeout])
  } finally {
    if (timeoutId) clearTimeout(timeoutId)
  }
}

export async function connectNip07SignerForAuth(
  mode: AuthConnectMode,
  options: {
    approvalTimeoutMs?: number
    retryDelaysMs?: readonly number[]
    onSessionInvalidated?: (error: Nip07SessionSignerError) => void
  } = {}
): Promise<{
  signer: Nip07SessionSigner
  pubkey: string
}> {
  const retryDelays =
    options.retryDelaysMs ??
    (mode === "restore"
      ? RESTORE_TRANSIENT_CONNECT_RETRY_DELAYS_MS
      : INTERACTIVE_TRANSIENT_CONNECT_RETRY_DELAYS_MS)
  const approvalTimeoutMs =
    options.approvalTimeoutMs ??
    (mode === "restore"
      ? RESTORE_SIGNER_APPROVAL_TIMEOUT_MS
      : INTERACTIVE_SIGNER_APPROVAL_TIMEOUT_MS)
  let lastError: unknown

  for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
    const signer = new Nip07SessionSigner({
      onInvalidated: options.onSessionInvalidated,
    })

    try {
      const pubkey = await withTimeout(
        signer.getPublicKey(),
        approvalTimeoutMs,
        getSignerTimeoutMessage(mode)
      )
      return { signer, pubkey }
    } catch (error) {
      lastError = error

      const retryDelay = retryDelays[attempt]
      if (!isTransientNip07ConnectError(error) || retryDelay === undefined) {
        break
      }

      await sleep(retryDelay)
    }
  }

  throw normalizeSignerConnectError(lastError, mode)
}

export async function resolveFailedAuthAttempt(options: {
  failure: unknown
  uncommittedRemote: RemoteSignerConnection | null
  remotePersistenceStarted: boolean
  getAttemptState: () => {
    attemptIsCurrent: boolean
    attemptOwnsEpoch: boolean
    replacementActive: boolean
  }
  rollbackAndAbandon?: (
    connection: RemoteSignerConnection
  ) => Promise<void>
  abandon?: (connection: RemoteSignerConnection) => void
}): Promise<FailedAuthAttemptResolution> {
  let failure = options.failure
  let cleanupFailed = false

  if (options.uncommittedRemote) {
    if (options.remotePersistenceStarted) {
      try {
        await (
          options.rollbackAndAbandon ??
          rollbackAndAbandonRemoteSignerConnection
        )(options.uncommittedRemote)
      } catch (cleanupError) {
        failure = cleanupError
        cleanupFailed = true
      }
    } else {
      const abandon = options.abandon ?? abandonRemoteSignerConnection
      abandon(options.uncommittedRemote)
    }
  }

  const attemptState = options.getAttemptState()
  if (cleanupFailed) {
    if (
      attemptState.attemptOwnsEpoch ||
      !attemptState.replacementActive
    ) {
      return {
        kind: "cleanup-error",
        message: REMOTE_SIGNER_CLEANUP_MESSAGE,
        reject: attemptState.attemptOwnsEpoch,
      }
    }
    return { kind: "ignore" }
  }

  if (!attemptState.attemptIsCurrent) {
    if (attemptState.attemptOwnsEpoch) {
      return {
        kind: "authority-retry",
        message: SIGNER_AUTHORITY_RETRY_MESSAGE,
        reject: true,
      }
    }
    return { kind: "ignore" }
  }

  return { kind: "continue", failure }
}
