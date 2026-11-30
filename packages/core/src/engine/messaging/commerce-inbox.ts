import { planLegacyDirectMessageRead } from "../runtime/commerce-read-relay-plan"
import { getOrderCompanionRules } from "../runtime/nip89-app-identity"
import type { RelayTarget } from "../../protocol/network/relay-authority"
import { sha256 } from "@noble/hashes/sha2.js"
import { bytesToHex } from "@noble/hashes/utils.js"
import { sendPrivateAttachment } from "./private-file-upload"
import { sendAccountInboxRumor } from "./inbox-send"
import type { AccountInboxSendResult } from "./inbox-send"
import { retryPrivateDeliveries } from "./private-message-delivery"
import {
  decodeCommerceMessageRumor,
  commerceMessageSearchText,
  commerceReplyCounterparty,
  type DecodedCommerceMessage,
} from "../../protocol/messaging/commerce-message-codec"
import {
  CommerceInboxStore,
  readRetainedInboxProjections,
} from "../../platform-web/storage-dexie/commerce-inbox-store"
import {
  projectDirectOrFileRumor,
  isInboxTransportDeliveryRow,
  INBOX_DECODE_RULES_VERSION,
  isAutoRecoverableDecode,
  type InboxProjectionRow,
  type InboxDecodeState,
  type InboxProjection,
  type InboxRangeRow,
} from "../../protocol/messaging/inbox-store-model"
import {
  getCommerceInboxRangeRow,
  loadCommerceInboxDeliveryRows,
  loadCommerceInboxRangeRows,
  loadOlderPageTransaction,
  observeCommerceInboxTables,
  reconcileRecentHistoryTransaction,
} from "../../platform-web/storage-dexie/commerce-inbox-repository"
import {
  unwrapPrivateMessageEnvelope,
  type PrivateMessageRumor,
  createLegacyDmDecrypt,
  decryptLegacyDirectMessage,
} from "./private-message-primitives"
import {
  type ParsedDirectMessage,
  type DecryptFailure,
  type LegacyDmDecryptFailure,
} from "../../protocol/messaging/private-message"
import {
  NostrSignerError,
  classifyNostrSignerError,
  type NostrKeySigner,
  type SignedNostrEvent,
} from "../ports/nostr-event-signer"
import type { ParsedOrderMessage } from "../../protocol/orders/order-message"
import {
  assertProtectedReadAuthorization,
  getProtectedReadAuthorization,
  subscribeProtectedReadSignerRevocation,
  type ProtectedReadAuthorization,
} from "../account/protected-read-authorization"
import {
  readProtectedInbox,
  type ProtectedInboxReadResult,
  type ReadProtectedInboxOptions,
} from "../runtime/protected-inbox-read"
import {
  visitProtectedInboxHistoryPage,
  bindProtectedInboxHistoryCursor,
  isCompleteProtectedInboxRead,
} from "../runtime/protected-inbox-history"
import {
  planInboxReadRelays,
  resolveInboxDeclaration,
} from "./private-message-routing"
import { type InboxDeclarationResolution } from "../../protocol/messaging/inbox-declaration-resolution"
import { getAccountSigner, SessionSigner } from "../account/session-signer"
import type { RelayFailureCode } from "../../platform-web/relay/relay-executor"

const INBOX_READ_FAILURE_CODES = new Set<RelayFailureCode>([
  "transport_unavailable",
  "authentication_required",
  "missing_challenge",
  "authentication_rejected",
  "authentication_timed_out",
  "signer_unavailable",
  "signer_authorization_denied",
  "authority_changed",
  "subscription_rejected",
  "challenge_invalid",
  "challenge_replayed",
  "challenge_loop",
  "challenge_superseded",
  "protocol_invalid",
  "protocol_limit_exceeded",
  "consumer_failed",
  "query_timed_out",
  "aborted",
])

/** Never project raw relay text or error objects into inbox diagnostics. */
function protectedInboxReadFailure(
  result: ProtectedInboxReadResult
): RelayFailureCode | undefined {
  return [
    ...result.relayResult.relays.map((relay) => relay.failure),
    result.auth.failure,
  ].find(
    (value): value is RelayFailureCode =>
      typeof value === "string" &&
      INBOX_READ_FAILURE_CODES.has(value as RelayFailureCode)
  )
}

interface InboxReadRelayPlan {
  relayTargets: RelayTarget[]
  relayUrls: string[]
}

async function transportReadPlans(
  principal: string,
  declaration: InboxDeclarationResolution,
  assertCurrent: () => void,
  includeLegacy = true,
  legacyRelayPlan?: InboxReadRelayPlan
) {
  const secure = planInboxReadRelays({
    declaration,
    authenticatedPubkey: principal,
  })
  const plans: Array<
    InboxReadRelayPlan & {
      transport: NonNullable<ReadProtectedInboxOptions["transport"]>
    }
  > = [
    {
      relayTargets: secure.relayTargets,
      relayUrls: secure.relayUrls,
      transport: "nip17",
    },
  ]
  if (includeLegacy) {
    const legacy =
      legacyRelayPlan ??
      (await planLegacyDirectMessageRead(principal, () => {
        assertCurrent()
        return true
      }))
    assertCurrent()
    plans.push(
      { ...legacy, transport: "nip04_incoming" },
      { ...legacy, transport: "nip04_outgoing" }
    )
  }
  return plans
}

export interface CommerceInboxReadEvidence {
  sourceIndex: number
  transport: NonNullable<ReadProtectedInboxOptions["transport"]>
  observedAt: number
  coverage: "complete" | "partial" | "unavailable"
  authentication: ProtectedInboxReadResult["auth"]["state"]
  status: ProtectedInboxReadResult["relayResult"]["status"]
  received: number
  malformed: number
  unusable: number
  /** Optional bounded category; never a raw provider/relay error. */
  failure?: RelayFailureCode
}
export interface CommerceInboxDiagnostic {
  states: Partial<Record<InboxDecodeState, number>>
  transportStates: Record<
    "nip17" | "nip04",
    Partial<Record<InboxDecodeState, number>>
  >
  sources: CommerceInboxReadEvidence[]
  historyRanges: Array<{
    sourceIndex: number
    transport: NonNullable<ReadProtectedInboxOptions["transport"]>
    status: InboxRangeRow["status"]
    observedAt: number
    observedCount: number
    admissionRejected?: true
    historyAttempted?: boolean
  }>
  received: number
  observedAt: number | null
  coverage: "complete" | "partial" | "unavailable"
  authentication: ProtectedInboxReadResult["auth"] | null
  historyUnresolved: number
  outgoingPending: number
  legacyReceived: number
  clientSealMetadataAccepted: number
  storageUnavailable: boolean
}
export interface CommerceInboxSnapshot {
  /** Account-local labels; excluded from exported diagnostics. */
  sourceRelays: Array<{ sourceIndex: number; relayUrl: string }>
  decryptFailures: DecryptFailure[]
  legacyDecryptFailures: LegacyDmDecryptFailure[]
  directMessages: ParsedDirectMessage[]
  orderMessages: ParsedOrderMessage[]
  externalRecords: DecodedCommerceMessage[]
  unreadIds: ReadonlySet<string>
  diagnostics: CommerceInboxDiagnostic
  pending: boolean
  declaration?: InboxDeclarationResolution
}
const emptySnapshot = (): CommerceInboxSnapshot => ({
  sourceRelays: [],
  decryptFailures: [],
  legacyDecryptFailures: [],
  directMessages: [],
  orderMessages: [],
  externalRecords: [],
  unreadIds: new Set(),
  pending: false,
  diagnostics: {
    states: {},
    transportStates: { nip17: {}, nip04: {} },
    sources: [],
    historyRanges: [],
    received: 0,
    observedAt: null,
    coverage: "unavailable",
    authentication: null,
    historyUnresolved: 0,
    outgoingPending: 0,
    legacyReceived: 0,
    clientSealMetadataAccepted: 0,
    storageUnavailable: false,
  },
})
function projectRetainedInboxRecords(
  projections: Array<{ row: InboxProjectionRow; projection: InboxProjection }>
) {
  const directMessages: ParsedDirectMessage[] = []
  const orderMessages: ParsedOrderMessage[] = []
  const externalRecords: DecodedCommerceMessage[] = []
  const unreadIds = new Set<string>()
  for (const { row, projection } of projections) {
    if (projection.kind === "direct") directMessages.push(projection.message)
    else if (projection.kind === "order") orderMessages.push(projection.message)
    else if (
      projection.kind === "record" &&
      projection.record.category !== "unrelated"
    )
      externalRecords.push(projection.record)
    if (row.read === 0) unreadIds.add(row.logicalId)
  }
  // Advisory companion is suppressed only by its exact authenticated order.
  const orders = new Set(
    orderMessages
      .filter((m) => m.type === "order")
      .map((m) => `${m.id}:${m.orderId}:${m.senderPubkey}:${m.recipientPubkey}`)
  )
  const visibleDirect = directMessages.filter((m) => {
    const c = m.orderCompanionIdentity
    return (
      !c ||
      !orders.has(
        `${c.orderRumorId}:${c.orderId}:${c.senderPubkey}:${c.recipientPubkey}`
      )
    )
  })
  return {
    directMessages: visibleDirect.sort((a, b) => a.createdAt - b.createdAt),
    orderMessages: orderMessages.sort((a, b) => a.createdAt - b.createdAt),
    externalRecords,
    unreadIds,
  }
}

/** Retained account identity permits local reading only; coverage stays unavailable. */
export async function readRetainedCommerceInbox(
  ...args: Parameters<typeof readRetainedInboxProjections>
): Promise<CommerceInboxSnapshot> {
  const projections = await readRetainedInboxProjections(...args)
  return { ...emptySnapshot(), ...projectRetainedInboxRecords(projections) }
}

const owners = new Map<string, CommerceInbox>()

/** One account/session owner. Domain projections share ingestion, not authority. */
export class CommerceInbox {
  readonly store: CommerceInboxStore
  private snapshot = emptySnapshot()
  private sourceIndexes = new Map<string, number>()
  private sourceIndex(relayUrl: string): number {
    const previous = this.sourceIndexes.get(relayUrl)
    if (previous !== undefined) return previous
    const index = this.sourceIndexes.size + 1
    this.sourceIndexes.set(relayUrl, index)
    return index
  }
  private sourceRelays() {
    return [...this.sourceIndexes].map(([relayUrl, sourceIndex]) => ({
      relayUrl,
      sourceIndex,
    }))
  }
  private listeners = new Set<() => void>()
  private initialized?: Promise<void>
  private work?: Promise<void>
  private syncing?: Promise<CommerceInboxSnapshot>
  private queuedFreshSync?: Promise<CommerceInboxSnapshot>
  private refreshing?: Promise<void>
  private recovering?: Promise<void>
  private lastPaint = 0
  private stopped = false
  private backgroundPaused = false
  private readonly claimOwner = crypto.randomUUID()
  private readonly unsubscribeStorage: () => void
  constructor(
    readonly authorization: ProtectedReadAuthorization,
    readonly signer: NostrKeySigner,
    store?: CommerceInboxStore
  ) {
    this.store = store ?? new CommerceInboxStore(authorization)
    const subscription = observeCommerceInboxTables(this.store).subscribe({
      next: () => {
        if (this.initialized && !this.stopped)
          void this.refresh().catch(() => this.storageFailed())
      },
      error: () => this.storageFailed(),
    })
    this.unsubscribeStorage = () => subscription.unsubscribe()
  }
  getSnapshot = (): CommerceInboxSnapshot => {
    try {
      this.assertCurrent()
      return this.snapshot
    } catch {
      return emptySnapshot()
    }
  }
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  private emit(): void {
    for (const listener of this.listeners) listener()
  }
  assertCurrent(): void {
    if (this.stopped) throw new Error("Inbox session ended")
    assertProtectedReadAuthorization(this.authorization, this.store.principal)
  }
  stop(): void {
    this.stopped = true
    this.unsubscribeStorage()
    this.store.clearOpenedViews()
    this.snapshot = emptySnapshot()
    this.sourceIndexes.clear()
    this.emit()
    this.listeners.clear()
  }
  private storageFailed(): void {
    if (this.stopped) return
    this.snapshot = {
      ...this.snapshot,
      diagnostics: { ...this.snapshot.diagnostics, storageUnavailable: true },
    }
    this.emit()
  }
  async initialize(): Promise<void> {
    this.assertCurrent()
    if (!this.initialized)
      this.initialized = (async () => {
        await this.store.migrateLegacy()
        await this.refresh()
        // On start: open again what a signer failure left (known issues
        // batch 22; nothing queued such rows again after a reload).
        void this.recoverDecode().catch(() => {})
      })().catch((error: unknown) => {
        this.initialized = undefined
        this.storageFailed()
        throw error
      })
    await this.initialized
    this.assertCurrent()
  }
  async refresh(): Promise<void> {
    if (this.refreshing) return await this.refreshing
    this.refreshing = this.refreshView().finally(() => {
      this.refreshing = undefined
    })
    return await this.refreshing
  }
  private async refreshView(): Promise<void> {
    this.assertCurrent()
    const [projections, wrappers, ranges, deliveries] = await Promise.all([
      this.store.projections(),
      this.store.wrappers(),
      loadCommerceInboxRangeRows(this.store),
      loadCommerceInboxDeliveryRows(this.store),
    ])
    this.assertCurrent()
    const decryptFailures: DecryptFailure[] = []
    const legacyDecryptFailures: LegacyDmDecryptFailure[] = []
    const states: CommerceInboxDiagnostic["states"] = {}
    const transportStates: CommerceInboxDiagnostic["transportStates"] = {
      nip17: {},
      nip04: {},
    }
    for (const row of wrappers) {
      if (
        [
          "permission_declined",
          "provider_unavailable",
          "retryable_failure",
          "invalid_envelope",
          "malformed",
        ].includes(row.state)
      ) {
        const malformed =
          row.state === "invalid_envelope" || row.state === "malformed"
        if (row.event.kind === 4)
          legacyDecryptFailures.push({
            eventId: row.event.id,
            reason: malformed ? "malformed" : "decrypt_failed",
            retryable: !malformed,
          })
        else
          decryptFailures.push({
            wrapId: row.event.id,
            reason: malformed ? "malformed" : "nip44_failed",
          })
      }
      states[row.state] = (states[row.state] ?? 0) + 1
      const transport = row.event.kind === 4 ? "nip04" : "nip17"
      transportStates[transport][row.state] =
        (transportStates[transport][row.state] ?? 0) + 1
    }
    const historyRanges = ranges.map((range) => ({
      sourceIndex: this.sourceIndex(range.relayUrl),
      transport: range.id.endsWith(":nip17")
        ? ("nip17" as const)
        : range.id.endsWith(":nip04_outgoing")
          ? ("nip04_outgoing" as const)
          : ("nip04_incoming" as const),
      status: range.status,
      observedAt: range.observedAt,
      observedCount: range.observedCount,
      admissionRejected: range.admissionRejected,
      historyAttempted: range.historyAttempted,
    }))
    this.snapshot = {
      ...this.snapshot,
      sourceRelays: this.sourceRelays(),
      decryptFailures,
      legacyDecryptFailures,
      ...projectRetainedInboxRecords(projections),
      diagnostics: {
        ...this.snapshot.diagnostics,
        states,
        transportStates,
        historyRanges,
        received: wrappers.filter((row) => row.event.kind === 1059).length,
        legacyReceived: wrappers.filter((row) => row.event.kind === 4).length,
        clientSealMetadataAccepted: wrappers.filter(
          (row) => row.clientSealMetadata
        ).length,
        outgoingPending: deliveries.filter(
          (row) => isInboxTransportDeliveryRow(row) && row.state !== "accepted"
        ).length,
        historyUnresolved: ranges.filter((r) => r.status !== "source_eose")
          .length,
      },
    }
    this.lastPaint = Date.now()
    this.emit()
    // A send stores its own copy straight into the store, outside any read,
    // so nothing started opening it: it waited for the next read (up to 30 s)
    // while the view counted it as an update not yet opened ("Some recent
    // order updates may be missing"). Open it now, as a read would.
    if (states.queued) this.kick()
  }
  async ingest(
    event: SignedNostrEvent,
    sources: readonly string[] = []
  ): Promise<void> {
    this.assertCurrent()
    await this.initialize()
    try {
      await this.store.receive(event, sources)
    } catch (error) {
      if (!(error instanceof NostrSignerError)) this.storageFailed()
      throw error
    }
    this.assertCurrent()
    this.kick()
  }
  /** `retry`: as `CommerceInboxStore.claim` takes it, for the first pass. */
  private kick(retry: boolean | "recoverable" = false): void {
    if (this.work || this.stopped || (this.backgroundPaused && retry !== true))
      return
    this.work = this.drain(retry).finally(() => {
      this.work = undefined
    })
    void this.work.catch(() => {
      if (!this.stopped) this.storageFailed()
    })
  }
  private async drain(retry: boolean | "recoverable"): Promise<void> {
    this.snapshot = { ...this.snapshot, pending: true }
    this.emit()
    try {
      for (;;) {
        this.assertCurrent()
        const candidates = await this.store.wrappers()
        let claimed = false
        for (const candidate of candidates) {
          if (
            retry !== true &&
            !(retry === "recoverable" && isAutoRecoverableDecode(candidate)) &&
            candidate.rulesVersion === INBOX_DECODE_RULES_VERSION &&
            !["queued", "waiting_for_signer", "opening"].includes(
              candidate.state
            )
          )
            continue
          const row = await this.store.claim(
            candidate.id,
            this.claimOwner,
            retry
          )
          if (!row) continue
          claimed = true
          const heartbeat = setInterval(() => {
            void this.store
              .heartbeat(row.id, this.claimOwner)
              .catch(() => this.storageFailed())
          }, 10_000)
          let phase: "opening" | "classifying" | "persisting" = "opening"
          try {
            if (row.event.kind === 4) {
              const outcome = await decryptLegacyDirectMessage(
                row.event,
                this.store.principal,
                createLegacyDmDecrypt(this.signer)
              )
              this.assertCurrent()
              await this.store.commit(
                row,
                this.claimOwner,
                outcome.status === "ok"
                  ? "opened"
                  : outcome.status === "ignored"
                    ? "unrelated"
                    : "retryable_failure",
                outcome.status === "ok"
                  ? { kind: "direct", message: outcome.message }
                  : undefined
              )
              continue
            }
            const rumor = await unwrapPrivateMessageEnvelope(
              row.event,
              this.signer,
              {
                onClientSealMetadataAccepted: () => {
                  row.clientSealMetadata = true
                },
              }
            )
            this.assertCurrent()
            if (rumor.kind === 5) {
              await this.store.deleteRecords(
                rumor.tags.filter((t) => t[0] === "e").map((t) => t[1] ?? ""),
                rumor.pubkey
              )
              await this.store.commit(row, this.claimOwner, "opened")
              continue
            }
            phase = "classifying"
            const record = decodeCommerceMessageRumor(
              rumor as PrivateMessageRumor
            )
            let projection: InboxProjection | undefined
            let state: InboxDecodeState = "opened"
            if (record.category === "unrelated") state = "unrelated"
            else if (record.category === "commerce") {
              if (record.parsedOrderMessage)
                projection = {
                  kind: "order",
                  message: record.parsedOrderMessage,
                }
              else {
                projection = { kind: "record", record }
                state =
                  record.status === "malformed" ? "malformed" : "unsupported"
              }
            } else {
              const message = projectDirectOrFileRumor(
                rumor,
                this.store.principal,
                getOrderCompanionRules(),
                record
              ).message
              projection = { kind: "direct", message }
            }
            phase = "persisting"
            const expiry = rumor.tags.find(
              (tag) => tag[0] === "expiration"
            )?.[1]
            await this.store.commit(
              row,
              this.claimOwner,
              state,
              projection,
              expiry && /^\d+$/.test(expiry) ? Number(expiry) * 1000 : undefined
            )
          } catch (error) {
            this.assertCurrent()
            const code =
              error && typeof error === "object" && "code" in error
                ? String(error.code)
                : classifyNostrSignerError(error).code
            if (phase === "persisting") this.storageFailed()
            const state: InboxDecodeState =
              phase === "classifying"
                ? "malformed"
                : phase === "persisting"
                  ? "retryable_failure"
                  : code === "authorization_denied" ||
                      code === "background_paused"
                    ? "permission_declined"
                    : code === "unavailable" ||
                        code === "provider_unavailable" ||
                        code === "timeout"
                      ? "provider_unavailable"
                      : // The signer says the ciphertext itself is invalid:
                        // opening it again cannot succeed.
                        code === "invalid_response" ||
                          code === "invalid_ciphertext"
                        ? "invalid_envelope"
                        : "retryable_failure"
            await this.store.commit(row, this.claimOwner, state)
            if (state === "permission_declined") {
              this.backgroundPaused = true
              return
            }
            if (state === "provider_unavailable") return
          } finally {
            clearInterval(heartbeat)
            if (Date.now() - this.lastPaint >= 100) await this.refresh()
          }
        }
        retry = false
        if (!claimed) break
      }
    } finally {
      if (!this.stopped) {
        await this.refresh()
        this.snapshot = { ...this.snapshot, pending: false }
        this.emit()
      }
    }
  }
  async waitForDecode(): Promise<CommerceInboxSnapshot> {
    await this.initialize()
    this.kick()
    if (this.work) await this.work
    this.assertCurrent()
    return this.snapshot
  }
  async retryDecode(): Promise<CommerceInboxSnapshot> {
    this.assertCurrent()
    this.backgroundPaused = false
    if (this.signer instanceof SessionSigner)
      this.signer.resumeBackgroundOperations()
    await this.initialize()
    // A read running beside the retry (a notice's Retry also reads) may have
    // started an ordinary pass, which skips failed rows: retry after it.
    while (this.work) await this.work.catch(() => {})
    this.kick(true)
    if (this.work) await this.work
    return this.snapshot
  }
  /**
   * Opens again, once, the gift wraps a signer failure left unopened
   * (`isAutoRecoverableDecode`): on start and when the tab is shown again.
   * Nothing while background decryption is paused after a decline, here or
   * in the session signer, and it never resumes it: only `retryDecode`, an
   * explicit retry, may ask a signer that declined again. Concurrent calls
   * share one pass.
   */
  recoverDecode(): Promise<void> {
    this.recovering ??= (async () => {
      await this.initialize()
      while (this.work) await this.work.catch(() => {})
      const { provider_unavailable, retryable_failure } =
        this.snapshot.diagnostics.transportStates.nip17
      if (
        (!provider_unavailable && !retryable_failure) ||
        (this.signer instanceof SessionSigner &&
          this.signer.backgroundOperationsPaused)
      )
        return
      this.kick("recoverable")
      if (this.work) await this.work
    })().finally(() => {
      this.recovering = undefined
    })
    return this.recovering
  }
  private async reconcileRecentHistory(
    relayUrl: string,
    transport: NonNullable<ReadProtectedInboxOptions["transport"]>,
    result: ProtectedInboxReadResult
  ): Promise<void> {
    const complete = isCompleteProtectedInboxRead(
      result,
      50,
      this.store.principal,
      undefined,
      undefined,
      transport
    )
    const restart = !complete || result.events.length >= 50
    const recentReadKey = bytesToHex(
      sha256(
        new TextEncoder().encode(
          `${complete}:${result.events
            .map((event) => event.id)
            .sort()
            .join(":")}`
        )
      )
    )
    const id = this.store.key(`${relayUrl}:${transport}`)
    await reconcileRecentHistoryTransaction.call(
      this,
      id,
      recentReadKey,
      restart,
      relayUrl,
      result
    )
  }
  async syncRecent(
    options: {
      includeLegacy?: boolean
      legacyRelayPlan?: InboxReadRelayPlan
      declaration?: InboxDeclarationResolution
      read?: (
        options: ReadProtectedInboxOptions
      ) => Promise<ProtectedInboxReadResult>
    } = {}
  ): Promise<CommerceInboxSnapshot> {
    if (this.syncing) return await this.syncing
    this.syncing = (async () => {
      await this.initialize()
      const declaration =
        options.declaration ??
        (await resolveInboxDeclaration(this.store.principal, {
          requestingAccountPubkey: this.store.principal,
          authenticatedPubkey: this.store.principal,
          allowLocalRelayUrlsForPubkey: this.store.principal,
          shouldContinue: () => {
            this.assertCurrent()
            return true
          },
        }))
      const plans = await transportReadPlans(
        this.store.principal,
        declaration,
        () => this.assertCurrent(),
        options.includeLegacy,
        options.legacyRelayPlan
      )
      const results: ProtectedInboxReadResult[] = []
      const sources: CommerceInboxReadEvidence[] = []
      for (const plan of plans)
        for (const relayUrl of plan.relayUrls) {
          const { transport } = plan
          const pending: Promise<void>[] = []
          const rejected = new Set<string>()
          const ingestObserved = async (event: SignedNostrEvent) => {
            try {
              await this.ingest(event, [relayUrl])
            } catch (error) {
              if (
                !(error instanceof NostrSignerError) ||
                error.code !== "invalid_response"
              )
                throw error
              rejected.add(event.id)
            }
          }
          let result = await (options.read ?? readProtectedInbox)({
            principalPubkey: this.store.principal,
            transport,
            authorization: this.authorization,
            relayUrls: [relayUrl],
            relayTargets: plan.relayTargets.filter(
              (target) => target.url === relayUrl
            ),
            limit: 50,
            onEvent: (event) => {
              pending.push(ingestObserved(event))
            },
          })
          await Promise.all(pending)
          for (const event of result.events) await ingestObserved(event)
          if (rejected.size) result = { ...result, coverage: "partial" }
          await this.reconcileRecentHistory(relayUrl, transport, result)
          results.push(result)
          sources.push({
            sourceIndex: this.sourceIndex(relayUrl),
            transport,
            observedAt: Date.now(),
            coverage:
              result.coverage === "complete" &&
              result.relayResult.relays.some((r) => r.eventCount >= 50)
                ? "partial"
                : result.coverage,
            authentication: result.auth.state,
            status: result.relayResult.status,
            received: result.events.length,
            malformed: result.relayResult.relays.reduce(
              (n, r) => n + r.malformedCount,
              rejected.size
            ),
            unusable: result.relayResult.relays.reduce(
              (n, r) => n + r.unusableCount,
              0
            ),
            failure: protectedInboxReadFailure(result),
          })
          this.assertCurrent()
          this.snapshot = {
            ...this.snapshot,
            sourceRelays: this.sourceRelays(),
            diagnostics: {
              ...this.snapshot.diagnostics,
              sources: [...sources],
            },
          }
          this.emit()
        }
      const challengedCount = results.reduce(
        (n, r) => n + r.auth.challengedCount,
        0
      )
      const succeededCount = results.reduce(
        (n, r) => n + r.auth.succeededCount,
        0
      )
      const failedCount = results.reduce((n, r) => n + r.auth.failedCount, 0)
      const authentication: ProtectedInboxReadResult["auth"] = {
        challengedCount,
        succeededCount,
        failedCount,
        state: failedCount
          ? succeededCount
            ? "partial"
            : "unavailable"
          : succeededCount
            ? "authenticated"
            : "not_challenged",
        failure: results.find(
          (r) =>
            typeof r.auth.failure === "string" &&
            INBOX_READ_FAILURE_CODES.has(r.auth.failure as RelayFailureCode)
        )?.auth.failure,
      }
      const coverage =
        results.length &&
        results.every(
          (r) =>
            r.coverage === "complete" &&
            r.relayResult.relays.every((relay) => relay.eventCount < 50)
        )
          ? "complete"
          : results.some((r) => r.coverage !== "unavailable")
            ? "partial"
            : "unavailable"
      this.assertCurrent()
      this.snapshot = {
        ...this.snapshot,
        declaration,
        diagnostics: {
          ...this.snapshot.diagnostics,
          coverage,
          authentication,
          observedAt: Date.now(),
        },
      }
      this.emit()
      return await this.waitForDecode()
    })()
      .catch((error: unknown) => {
        this.assertCurrent()
        this.snapshot = {
          ...this.snapshot,
          diagnostics: {
            ...this.snapshot.diagnostics,
            coverage: "unavailable",
          },
        }
        this.emit()
        throw error
      })
      .finally(() => {
        this.syncing = undefined
      })
    return await this.syncing
  }
  /** An explicit refresh must start a read after any earlier read completes. */
  async refreshRecent(
    options: Parameters<CommerceInbox["syncRecent"]>[0] = {}
  ): Promise<CommerceInboxSnapshot> {
    this.assertCurrent()
    if (this.queuedFreshSync) return await this.queuedFreshSync
    if (!this.syncing) return await this.syncRecent(options)
    const earlier = this.syncing
    const fresh = (async () => {
      try {
        await earlier
      } catch {
        // A failed earlier read does not satisfy this explicit refresh.
      }
      // New clicks during this read must queue their own later read.
      this.queuedFreshSync = undefined
      this.assertCurrent()
      return await this.syncRecent(options)
    })()
    this.queuedFreshSync = fresh
    return await fresh
  }
  async loadOlder(
    options: {
      includeLegacy?: boolean
      legacyRelayPlan?: InboxReadRelayPlan
      declaration?: InboxDeclarationResolution
      relayUrls?: string[]
      read?: (
        options: ReadProtectedInboxOptions
      ) => Promise<ProtectedInboxReadResult>
    } = {}
  ): Promise<CommerceInboxSnapshot> {
    await this.initialize()
    const declaration =
      options.declaration ??
      this.snapshot.declaration ??
      (await resolveInboxDeclaration(this.store.principal, {
        requestingAccountPubkey: this.store.principal,
        authenticatedPubkey: this.store.principal,
        allowLocalRelayUrlsForPubkey: this.store.principal,
      }))
    const plans = await transportReadPlans(
      this.store.principal,
      declaration,
      () => this.assertCurrent(),
      options.includeLegacy,
      options.legacyRelayPlan
    )
    for (const plan of plans)
      for (const relayUrl of plan.relayUrls.filter(
        (url) => !options.relayUrls || options.relayUrls.includes(url)
      )) {
        const { transport } = plan
        this.assertCurrent()
        const id = this.store.key(`${relayUrl}:${transport}`)
        const stored = await getCommerceInboxRangeRow(this.store, id)
        let rejected = false
        const page = await visitProtectedInboxHistoryPage({
          principalPubkey: this.store.principal,
          transport,
          relayUrl,
          authorizedRelayUrls: plan.relayUrls,
          relayTargets: plan.relayTargets.filter(
            (target) => target.url === relayUrl
          ),
          authorization: this.authorization,
          read: options.read,
          cursor:
            stored?.status === "source_eose" || stored?.until === undefined
              ? undefined
              : bindProtectedInboxHistoryCursor(
                  { relayUrl, until: stored.until },
                  this.authorization
                ),
          visit: async (event) => {
            try {
              await this.ingest(event, [relayUrl])
            } catch (error) {
              if (
                !(error instanceof NostrSignerError) ||
                error.code !== "invalid_response"
              )
                throw error
              rejected = true
              return
            }
            await this.waitForDecode()
          },
        })
        this.assertCurrent()
        const completedPage =
          page.status === "advanced" || page.status === "source_eose"
        const admissionRejected = stored?.admissionRejected || rejected
        const pageStatus =
          admissionRejected && completedPage ? "partial" : page.status
        await loadOlderPageTransaction.call(
          this,
          id,
          stored,
          relayUrl,
          page,
          completedPage,
          pageStatus,
          admissionRejected
        )
      }
    await this.refresh()
    return this.snapshot
  }
  async search(query: string): Promise<DecodedCommerceMessage[]> {
    await this.initialize()
    this.assertCurrent()
    const term = query.trim().toLocaleLowerCase()
    return this.snapshot.externalRecords.filter((r) =>
      commerceMessageSearchText(r).toLocaleLowerCase().includes(term)
    )
  }
  async reply(
    record: DecodedCommerceMessage,
    content: string
  ): Promise<AccountInboxSendResult> {
    if (record.category !== "commerce")
      throw new Error("Only authenticated commerce records can be replied to")
    const result = await sendAccountInboxRumor({
      principal: this.store.principal,
      recipients: [
        commerceReplyCounterparty(this.store.principal, record.provenance),
      ],
      content,
      tags: [
        ["e", record.provenance.rumorId, "", "reply"],
        ["subject", "Commerce reply"],
        ...(record.fields.orderId ? [["order", record.fields.orderId]] : []),
      ],
    })
    if (result.localHistory === "unavailable") this.storageFailed()
    try {
      await this.refresh()
    } catch {
      this.storageFailed()
    }
    return result
  }
  async associate(
    record: DecodedCommerceMessage,
    orderId: string
  ): Promise<void> {
    if (
      record.category !== "commerce" ||
      !orderId.trim() ||
      orderId.length > 128
    )
      throw new Error("Invalid local association")
    await this.store.putProjection({
      kind: "record",
      record: { ...record, association: orderId.trim() },
    })
    await this.refresh()
  }
  async attach(
    recipients: string[],
    file: File
  ): Promise<AccountInboxSendResult> {
    const result = await sendPrivateAttachment(
      this.store.principal,
      recipients,
      file
    )
    if (result.localHistory === "unavailable") this.storageFailed()
    try {
      await this.refresh()
    } catch {
      this.storageFailed()
    }
    return result
  }
  async retrySends(): Promise<void> {
    this.assertCurrent()
    const signer = getAccountSigner()
    if (
      !signer ||
      signer !== this.signer ||
      signer !== this.authorization.signer ||
      signer.pubkey !== this.store.principal
    )
      throw new Error("Reconnect the intended account to retry saved sends")
    await retryPrivateDeliveries(this.store.principal, {
      store: this.store,
      shouldContinue: () => {
        this.assertCurrent()
        if (getAccountSigner() !== signer)
          throw new Error("Inbox signer session changed")
        return true
      },
      foregroundRelayAuthentication: {
        signer,
        method: signer.authMethod,
      },
    })
    await this.waitForDecode()
    await this.refresh()
  }
  async markRead(ids: readonly string[]): Promise<void> {
    await this.store.markRead(ids)
    await this.refresh()
  }
}

export function getCommerceInbox(principalPubkey: string): CommerceInbox {
  const authorization = getProtectedReadAuthorization(principalPubkey)
  const signer = getAccountSigner()
  if (!authorization || !signer || signer.pubkey !== principalPubkey)
    throw new Error("Connect the intended account to open its inbox")
  const key = authorization.sessionScope
  let owner = owners.get(key)
  if (!owner) {
    owner = new CommerceInbox(authorization, signer)
    owners.set(key, owner)
  }
  owner.assertCurrent()
  return owner
}
subscribeProtectedReadSignerRevocation((scope) => {
  owners.get(scope)?.stop()
  owners.delete(scope)
})

/** Content/identifier-free export suitable for shared diagnostic surfaces. */
export function exportCommerceInboxDiagnostics(
  snapshot: CommerceInboxSnapshot
): CommerceInboxDiagnostic {
  return structuredClone(snapshot.diagnostics)
}
