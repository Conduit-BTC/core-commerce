import { config } from "../../config"
import { EVENT_KINDS } from "../../protocol/kernel"
import { AccountNetworkMutationError } from "../../protocol/network/account-network-mutation"
import {
  dexieAccountNetworkMutationRepository,
  publishAccountNetworkMutationHoldingLock,
  retryAccountNetworkMutationHoldingLock,
  withAccountMutationLock,
  type AccountLockRequest,
  type AccountNetworkMutationDependencies,
  type AccountNetworkMutationResult,
  type ReviewedAccountNetworkMutation,
} from "./account-network-mutation"
import type { AccountNetworkMutationSnapshot } from "../ports/account-network-mutation-repository"
import {
  invalidateInboxDeclaration,
  type ResolveInboxDeclarationOptions,
} from "../messaging/private-message-retained-evidence"
import { type InboxDeclarationResolution } from "../../protocol/messaging/inbox-declaration-resolution"
import { resolveInboxDeclaration } from "../messaging/private-message-routing"
import { normalizeOwnerSelectedRelayUrls } from "../runtime/relay-settings"
import type { NetworkPreferenceRelayOutcome } from "../../protocol/network/model"
import {
  NostrSignerError,
  type NostrEventSigner,
} from "../ports/nostr-event-signer"
import {
  reconcileAccountNetworkPreferences,
  type AccountNetworkPreferencesReconciliation,
  type ReconcileAccountNetworkPreferencesOptions,
} from "./network-preferences"

/** NIP-17 recommends a small inbox set; Network settings enforces the same cap. */
const MAX_DEFAULT_PRIVATE_INBOX_RELAYS = 3

/**
 * How long a setup sends earlier lists again, from its start: the lookup it
 * comes before took up to about 9 s (3 s to connect, 6 s to read).
 */
const PENDING_DELIVERY_WAIT_MS = 9_000

export type EnsurePrivateInboxOutcome =
  | { status: "already_ready"; relayUrls: string[] }
  | {
      /** Signed by this run, or by an earlier one no relay had accepted. */
      status: "created"
      relayUrls: string[]
      eventId: string
      /** False while no relay has accepted the staged declaration yet. */
      delivered: boolean
    }
  | {
      status: "could_not_check"
      reason: "lookup_partial" | "lookup_unavailable"
    }
  | {
      status: "needs_user_action"
      reason: "signed_empty" | "malformed" | "no_default_relay"
    }
  | { status: "signer_declined" }
  | { status: "failed"; message: string }

export interface EnsurePrivateInboxDependencies {
  /** Defaults to `defaultPrivateInboxRelayUrls()`. */
  inboxRelayUrls?: readonly string[]
  resolveInbox?: typeof resolveInboxDeclaration
  resolveOptions?: ResolveInboxDeclarationOptions
  reconcile?: typeof reconcileAccountNetworkPreferences
  reconcileOptions?: ReconcileAccountNetworkPreferencesOptions
  /** Runs inside the account's Network mutation lock. */
  publish?: typeof publishAccountNetworkMutationHoldingLock
  mutation?: AccountNetworkMutationDependencies
  /** The lock the browser's tabs share; defaults to Web Locks. */
  requestLock?: AccountLockRequest
  /** Defaults to `PENDING_DELIVERY_WAIT_MS`. */
  pendingDeliveryWaitMs?: number
}

interface EnsurePrivateInboxInput {
  /** The signed-in account; the signer must hold this key. */
  pubkey: string
  signer: NostrEventSigner
  /** Live session fence; a changed account or signer stops the workflow. */
  shouldContinue?: () => boolean
  /** Called once, immediately before the single signer request. */
  onSignatureRequest?: () => void
  dependencies?: EnsurePrivateInboxDependencies
}

/**
 * The relays a new private inbox lists: `config.dmInboxDefaultRelayUrls` (the
 * app's default relay, and its second inbox relay when set). The Network
 * screen recommends the same list.
 */
export function defaultPrivateInboxRelayUrls(): string[] {
  return normalizeOwnerSelectedRelayUrls(config.dmInboxDefaultRelayUrls).slice(
    0,
    MAX_DEFAULT_PRIVATE_INBOX_RELAYS
  )
}

/** Outcome for every declaration state that must not be published over. */
function outcomeWithoutPublishing(
  declaration: InboxDeclarationResolution
): EnsurePrivateInboxOutcome | null {
  switch (declaration.state) {
    case "declared":
      return { status: "already_ready", relayUrls: [...declaration.relayUrls] }
    case "lookup_partial":
    case "lookup_unavailable":
      return { status: "could_not_check", reason: declaration.state }
    case "signed_empty":
    case "malformed":
      return { status: "needs_user_action", reason: declaration.state }
    case "not_observed":
      return null
  }
}

/**
 * Freeze a review that adds only kind 10050. The signed relay list is carried
 * unchanged so its Publish relays still receive the declaration, and so an
 * account without a relay list is never asked to sign one here.
 */
function reviewPrivateInboxSetup(
  reconciliation: AccountNetworkPreferencesReconciliation,
  inboxRelayUrls: readonly string[]
): ReviewedAccountNetworkMutation {
  const inbox = new Set(inboxRelayUrls)
  const preferences = reconciliation.ownerRelayList.preferences
  const relays = [
    ...preferences.map((preference) => ({
      url: preference.url,
      read: preference.readEnabled,
      publish: preference.writeEnabled,
      privateInbox: inbox.has(preference.url),
    })),
    ...inboxRelayUrls
      .filter(
        (url) => !preferences.some((preference) => preference.url === url)
      )
      .map((url) => ({ url, read: false, publish: false, privateInbox: true })),
  ].sort((left, right) => left.url.localeCompare(right.url))
  return {
    pubkey: reconciliation.projection.pubkey,
    action: { type: "set_roles", relays, removedRelayUrls: [] },
    relayList: {
      eventId: reconciliation.ownerRelayList.current?.signedEvent.id ?? null,
      createdAt:
        reconciliation.ownerRelayList.current?.signedEvent.created_at ?? null,
      state: reconciliation.ownerRelayList.state,
    },
    inboxDeclaration: {
      eventId: null,
      createdAt: null,
      state: reconciliation.inboxDeclaration.state,
    },
    localExcludedRelayUrls: [...reconciliation.localExcludedRelayUrls].sort(),
    previousInboxRelayUrls: [],
    changedKinds: [EVENT_KINDS.PRIVATE_MESSAGE_RELAYS],
    signerRequestCount: 1,
    warnings: [],
  }
}

/** A relay acknowledged the list, or returned it when read back. */
function acceptedByARelay(
  outcomes: readonly NetworkPreferenceRelayOutcome[]
): boolean {
  return outcomes.some(
    (outcome) =>
      outcome.publishStatus === "acked" || outcome.readbackStatus === "observed"
  )
}

/** A list signed and staged earlier that no relay has accepted yet. */
function noRelayAcceptedYet(
  pending:
    { relayOutcomes?: readonly NetworkPreferenceRelayOutcome[] } | undefined
): boolean {
  return !!pending?.relayOutcomes && !acceptedByARelay(pending.relayOutcomes)
}

/**
 * Send the relay list (kind 10002) Network settings staged, which no relay
 * accepted yet, again: its exact stored bytes, never a new signature (only
 * Network settings stages one). The caller already has its answer; this
 * still holds the lock and stops when the run's wait ends, so the lock is
 * held no longer than by a setup that sends its inbox list again. A failure
 * leaves the list pending, for the next setup or Network settings. The
 * mutation's `refreshRuntime` is told once, when the attempt ends.
 */
async function sendStagedRelayListAgain(
  pubkey: string,
  input: EnsurePrivateInboxInput,
  waitEndsAt: number
): Promise<void> {
  const remainingMs = waitEndsAt - Date.now()
  if (remainingMs <= 0) return
  const { refreshRuntime, ...mutation } = input.dependencies?.mutation ?? {}
  const sessionContinues = mutation.shouldContinue ?? input.shouldContinue
  let waiting = true
  const timer = setTimeout(() => (waiting = false), remainingMs)
  try {
    await retryAccountNetworkMutationHoldingLock({
      pubkey,
      authenticatedPubkey: pubkey,
      kind: EVENT_KINDS.RELAY_LIST,
      dependencies: {
        ...mutation,
        shouldContinue: () => waiting && sessionContinues?.() !== false,
      },
    })
  } catch {
    // Still pending.
  } finally {
    clearTimeout(timer)
  }
  // Delivered, or outcomes recorded before it stopped: the caller has long
  // had its answer, so this is how its Network view hears of it, once.
  try {
    await refreshRuntime?.(pubkey)
  } catch {
    // The view refreshes on its next read.
  }
}

function stagedOutcome(
  result: AccountNetworkMutationResult,
  relayUrls: readonly string[]
): EnsurePrivateInboxOutcome {
  const checkpoint = result.checkpoints.find(
    (candidate) => candidate.kind === EVENT_KINDS.PRIVATE_MESSAGE_RELAYS
  )
  if (!checkpoint) {
    return {
      status: "failed",
      message: "The private inbox declaration was not staged.",
    }
  }
  return {
    status: "created",
    relayUrls: [...relayUrls],
    eventId: checkpoint.signedEvent.id,
    delivered:
      !checkpoint.pending || acceptedByARelay(checkpoint.relayOutcomes),
  }
}

async function runEnsurePrivateInbox(
  pubkey: string,
  input: EnsurePrivateInboxInput,
  /** What storage held when the run took the lock. */
  staged: AccountNetworkMutationSnapshot | undefined,
  /** Answers the caller before the run (and its lock) ends; first answer wins. */
  answer: (outcome: EnsurePrivateInboxOutcome) => void
): Promise<EnsurePrivateInboxOutcome> {
  const dependencies = input.dependencies ?? {}
  const mutation: AccountNetworkMutationDependencies = {
    shouldContinue: input.shouldContinue,
    ...dependencies.mutation,
    onPhase: (phase) => {
      if (phase === "awaiting_signatures") input.onSignatureRequest?.()
      dependencies.mutation?.onPhase?.(phase)
    },
  }
  try {
    // Step 0: a list signed earlier that no relay accepted yet (relays down,
    // or the tab closed) is the account's list. Deliver its exact stored
    // bytes again; never sign another. Past the wait the caller hears "not
    // delivered" and the retry stops at its next step, leaving the list
    // pending for the next setup.
    const inbox = staged?.inboxDeclaration
    if (inbox && noRelayAcceptedYet(inbox.pendingDistribution)) {
      let waiting = true
      const timer = setTimeout(() => {
        waiting = false
        answer({
          status: "created",
          relayUrls: [...inbox.current.secureRelayUrls],
          eventId: inbox.current.signedEvent.id,
          delivered: false,
        })
      }, dependencies.pendingDeliveryWaitMs ?? PENDING_DELIVERY_WAIT_MS)
      try {
        const result = await retryAccountNetworkMutationHoldingLock({
          pubkey,
          authenticatedPubkey: pubkey,
          kind: EVENT_KINDS.PRIVATE_MESSAGE_RELAYS,
          dependencies: {
            ...mutation,
            shouldContinue: () =>
              waiting && mutation.shouldContinue?.() !== false,
          },
        })
        invalidateInboxDeclaration(pubkey)
        return stagedOutcome(result, inbox.current.secureRelayUrls)
      } finally {
        clearTimeout(timer)
      }
    }

    // Step 1: the ordinary cached lookup answers the common ready case.
    const observed = await (
      dependencies.resolveInbox ?? resolveInboxDeclaration
    )(pubkey, {
      requestingAccountPubkey: pubkey,
      authenticatedPubkey: pubkey,
      allowLocalRelayUrlsForPubkey: pubkey,
      shouldContinue: input.shouldContinue,
      ...dependencies.resolveOptions,
    })
    const observedOutcome = outcomeWithoutPublishing(observed)
    if (observedOutcome) return observedOutcome

    // Step 2: kind 10050 is replaceable, so absence must be confirmed by the
    // same fresh reconciliation Network settings reviews before publishing.
    const reconciliation = await (
      dependencies.reconcile ?? reconcileAccountNetworkPreferences
    )(pubkey, {
      requestingAccountPubkey: pubkey,
      authenticatedPubkey: pubkey,
      shouldContinue: input.shouldContinue,
      ...dependencies.reconcileOptions,
    })
    const confirmedOutcome = outcomeWithoutPublishing(
      reconciliation.inboxDeclaration
    )
    if (confirmedOutcome) return confirmedOutcome

    const excluded = new Set(reconciliation.localExcludedRelayUrls)
    const inboxRelayUrls = normalizeOwnerSelectedRelayUrls(
      dependencies.inboxRelayUrls ?? defaultPrivateInboxRelayUrls()
    )
      .filter((url) => !excluded.has(url))
      .slice(0, MAX_DEFAULT_PRIVATE_INBOX_RELAYS)
    if (inboxRelayUrls.length === 0) {
      return { status: "needs_user_action", reason: "no_default_relay" }
    }

    // Step 3: the existing Network publish path signs, stages and delivers.
    const result = await (
      dependencies.publish ?? publishAccountNetworkMutationHoldingLock
    )({
      reviewed: reviewPrivateInboxSetup(reconciliation, inboxRelayUrls),
      authenticatedPubkey: pubkey,
      signer: input.signer,
      dependencies: mutation,
    })
    invalidateInboxDeclaration(pubkey)
    return stagedOutcome(result, inboxRelayUrls)
  } catch (error) {
    if (
      error instanceof NostrSignerError &&
      error.code === "authorization_denied"
    ) {
      return { status: "signer_declined" }
    }
    return {
      status: "failed",
      message:
        error instanceof AccountNetworkMutationError ||
        error instanceof NostrSignerError
          ? error.message
          : "The private inbox could not be set up.",
    }
  }
}

const inFlight = new Map<string, Promise<EnsurePrivateInboxOutcome>>()

/**
 * Ensure the signed-in account can receive NIP-17 private messages.
 *
 * A kind-10050 declaration is published only when a complete lookup proves the
 * account has none ("not_observed"), and then only through the Account Network
 * mutation path, listing the app's default private inbox relays. Incomplete
 * lookups, signed-empty and malformed declarations are never published over.
 * Concurrent calls for one account share a single run and one signer request.
 * The whole run, lookup included, holds the account's Network mutation lock,
 * which the browser's tabs and Network settings share: a run that waited
 * finds the declaration staged meanwhile (shared storage) and signs nothing.
 * A staged declaration no relay has accepted yet is delivered again, as it
 * was signed, before any lookup; the caller waits for that no longer than the
 * lookup took. A staged relay list no relay has accepted yet is sent again
 * after the caller has its answer, within the same wait from the run's start.
 * Calls in this tab until the run ends get the same answer.
 */
export function ensurePrivateInbox(
  input: EnsurePrivateInboxInput
): Promise<EnsurePrivateInboxOutcome> {
  const pubkey = input.pubkey.trim().toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(pubkey)) {
    return Promise.resolve({
      status: "failed",
      message: "A valid account public key is required.",
    })
  }
  const running = inFlight.get(pubkey)
  if (running) return running
  let answer!: (outcome: EnsurePrivateInboxOutcome) => void
  const answered = new Promise<EnsurePrivateInboxOutcome>((resolve) => {
    answer = resolve
  })
  void withAccountMutationLock(
    pubkey,
    input.dependencies?.requestLock,
    async () => {
      const waitEndsAt =
        Date.now() +
        (input.dependencies?.pendingDeliveryWaitMs ?? PENDING_DELIVERY_WAIT_MS)
      // Storage that cannot be read holds nothing to send again, and the
      // lookup goes on as before.
      const staged = await (
        input.dependencies?.mutation?.repository ??
        dexieAccountNetworkMutationRepository
      )
        .get(pubkey)
        .catch(() => undefined)
      const outcome = await runEnsurePrivateInbox(pubkey, input, staged, answer)
      if (noRelayAcceptedYet(staged?.ownerRelayList?.pendingDistribution)) {
        answer(outcome)
        await sendStagedRelayListAgain(pubkey, input, waitEndsAt)
      }
      return outcome
    }
  )
    .catch((): EnsurePrivateInboxOutcome => ({
      status: "failed",
      message: "The private inbox could not be set up.",
    }))
    .then((outcome) => {
      // The run ended: the next call starts a new one.
      if (inFlight.get(pubkey) === answered) inFlight.delete(pubkey)
      answer(outcome)
    })
  inFlight.set(pubkey, answered)
  return answered
}

/** Forget this tab's running setups, as another tab would see them (tests). */
export function __resetPrivateInboxSetupForTests(): void {
  inFlight.clear()
}
