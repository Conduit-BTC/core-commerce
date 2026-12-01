import {
  NWCClient,
  Nip47NetworkError,
  Nip47PublishError,
  Nip47PublishTimeoutError,
  Nip47ReplyTimeoutError,
  Nip47TimeoutError,
  Nip47WalletError,
} from "@getalby/sdk/nwc"
import type {
  NewNWCClientOptions,
  Nip47GetBalanceResponse,
  Nip47GetBudgetResponse,
  Nip47GetInfoResponse,
  Nip47PayInvoiceRequest,
  Nip47PayResponse,
} from "@getalby/sdk/nwc"
import type { ConduitAppId } from "../../protocol/kernel"
import { getErrorMessage } from "../../protocol/kernel/client-error"
import {
  getNwcPayInvoiceAmount,
  parseGetInfoResult,
  type NwcConnection,
  type NwcGetInfoResult,
} from "./nwc"

export type NwcSessionStatus =
  | "disconnected"
  | "warming"
  | "reachable"
  | "unreachable"
  | "unsupported"
  | "error"

export type NwcSessionPaymentPhase = "before_publish" | "after_publish"
export type NwcSessionBalanceStatus =
  "unchecked" | "checking" | "available" | "unavailable" | "error"
export type NwcSessionBudgetStatus =
  "unchecked" | "checking" | "available" | "unavailable" | "error"

export interface NwcSessionBalanceState {
  status: NwcSessionBalanceStatus
  /** Raw wallet-reported millisats. Never persisted. */
  balanceMsats: number | null
  fetchedAt: number | null
  error: string | null
}

export interface NwcSessionBudgetState {
  status: NwcSessionBudgetStatus
  /** Raw wallet-reported millisats. Never persisted. */
  usedMsats: number | null
  /** Raw wallet-reported millisats. Never persisted. */
  totalMsats: number | null
  /** Raw wallet-reported millisats. Never persisted. */
  remainingMsats: number | null
  renewsAt: number | null
  renewalPeriod: string | null
  fetchedAt: number | null
  error: string | null
}

export interface NwcSessionSnapshot {
  status: NwcSessionStatus
  connection: NwcConnection | null
  info: NwcGetInfoResult | null
  balance: NwcSessionBalanceState
  budget: NwcSessionBudgetState
  lastWarmAt: number | null
  error: string | null
}

export type NwcSessionPaymentResult =
  | {
      status: "paid"
      preimage: string
      paymentHash?: string
      feeMsats?: number
    }
  | {
      status: "pre_publish_failed"
      phase: "before_publish"
      reason: string
      admissionRejected?: true
    }
  | {
      status: "published_timeout"
      phase: "after_publish"
      reason: string
    }
  | {
      status: "wallet_error"
      phase: "after_publish"
      reason: string
      /** NIP-47 error code when the wallet supplied one. */
      errorCode: string | null
    }

export interface NwcSessionPayInvoiceInput {
  beforeSend?: () => Promise<void>
  invoice: string
  amountMsats?: number
  timeoutMs: number
  appId: ConduitAppId
  metadata?: Record<string, unknown>
}

type NwcSessionClientLike = {
  getInfo(): Promise<Nip47GetInfoResponse>
  getBalance(): Promise<Nip47GetBalanceResponse>
  getBudget?(): Promise<Nip47GetBudgetResponse>
  payInvoice(request: Nip47PayInvoiceRequest): Promise<Nip47PayResponse>
  close(): void
  pool?: {
    maxWaitForConnection?: number
    ensureRelay?(
      url: string,
      params?: { connectionTimeout?: number }
    ): Promise<unknown>
  }
}

type NwcSessionClientFactory = (
  connection: NwcConnection
) => NwcSessionClientLike
type NwcSessionListener = (snapshot: NwcSessionSnapshot) => void

const NWC_WARM_RELAY_TIMEOUT_MS = 10_000
const NWC_BALANCE_TIMEOUT_MS = 10_000
const NWC_PAYMENT_RELAY_CONNECT_TIMEOUTS_MS = [10_000, 15_000, 20_000] as const
/** A payment waits for a wallet refresh no longer than its last relay connect. */
const NWC_PAYMENT_WARM_WAIT_MS = 20_000
/** An unreachable wallet a screen shows is tried again after this long. */
const NWC_REWARM_DELAY_MS = 15_000
/** What the wallet shows when its relay cannot be reached. */
const NWC_RELAY_UNREACHABLE_MESSAGE =
  "Couldn't reach this wallet's relay. Trying again."

let clientFactory: NwcSessionClientFactory = createSdkNwcClient
let paymentWarmWaitMs = NWC_PAYMENT_WARM_WAIT_MS
let rewarmDelayMs = NWC_REWARM_DELAY_MS

export class BuyerNwcSession {
  private connection: NwcConnection | null = null
  private connectionKey: string | null = null
  private client: NwcSessionClientLike | null = null
  private warmPromise: Promise<NwcSessionSnapshot> | null = null
  private balancePromise: Promise<NwcSessionSnapshot> | null = null
  private listeners = new Set<NwcSessionListener>()
  private snapshot: NwcSessionSnapshot = disconnectedSnapshot()
  private version = 0
  private balanceRefreshVersion = 0
  private budgetRefreshVersion = 0
  private rewarmTimer: ReturnType<typeof setTimeout> | null = null

  setConnection(connection: NwcConnection | null): NwcSessionSnapshot {
    const nextKey = connection ? getConnectionKey(connection) : null

    if (this.connectionKey === nextKey) {
      return this.snapshot
    }

    this.clearRewarm()
    this.resetClient()
    this.warmPromise = null
    this.balancePromise = null
    this.connection = connection
    this.connectionKey = nextKey
    this.version += 1
    this.balanceRefreshVersion += 1
    this.budgetRefreshVersion += 1
    this.snapshot = connection
      ? {
          status: "unreachable",
          connection,
          info: null,
          balance: emptyBalanceState(),
          budget: emptyBudgetState(),
          lastWarmAt: null,
          error: null,
        }
      : disconnectedSnapshot()

    this.notify()
    return this.snapshot
  }

  getSnapshot(): NwcSessionSnapshot {
    return this.snapshot
  }

  subscribe(listener: NwcSessionListener): () => void {
    this.listeners.add(listener)
    listener(this.snapshot)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
   * Freshness-aware warm for capability handoff between routes. A probe
   * younger than `maxAgeMs` with a live reachable result is reused instead
   * of re-opening relays; payment-time transport validation is unaffected.
   */
  ensureWarm(maxAgeMs: number): Promise<NwcSessionSnapshot> {
    const snapshot = this.snapshot
    if (
      this.connection &&
      snapshot.connection === this.connection &&
      snapshot.lastWarmAt !== null &&
      Date.now() - snapshot.lastWarmAt <= maxAgeMs &&
      (snapshot.status === "reachable" || snapshot.status === "unsupported")
    ) {
      return Promise.resolve(snapshot)
    }
    return this.warm()
  }

  warm(): Promise<NwcSessionSnapshot> {
    if (!this.connection) {
      this.snapshot = disconnectedSnapshot()
      return Promise.resolve(this.snapshot)
    }

    if (this.warmPromise) return this.warmPromise

    const connection = this.connection
    const version = this.version
    this.snapshot = {
      ...this.snapshot,
      status: "warming",
      connection,
      error: null,
    }
    this.notify()

    this.warmPromise = this.warmConnection(connection, version).finally(() => {
      if (this.version === version) this.warmPromise = null
    })

    return this.warmPromise
  }

  /**
   * The snapshot a payment checks. A wallet refresh in flight is awaited
   * instead of read as unreachable, and a wallet an earlier refresh left
   * unreachable gets one fresh one. The wait is bounded; on timeout the
   * snapshot still reads warming and the payment fails before publish.
   */
  async settleForPayment(): Promise<NwcSessionSnapshot> {
    const warming =
      this.warmPromise ??
      (this.snapshot.status === "unreachable" ? this.warm() : null)
    if (warming)
      await withTimeout(warming, paymentWarmWaitMs, "get_info").catch(() => {})
    return this.snapshot
  }

  async payInvoice(
    input: NwcSessionPayInvoiceInput
  ): Promise<NwcSessionPaymentResult> {
    void input.appId

    if (!this.connection) {
      return {
        status: "pre_publish_failed",
        phase: "before_publish",
        reason: "No Connected Wallet is connected.",
      }
    }

    // A receiving-only grant is reachable, but never authorizes spending.
    if (this.snapshot.info?.methods.includes("pay_invoice") === false) {
      return {
        status: "pre_publish_failed",
        phase: "before_publish",
        reason:
          "This Connected Wallet does not support outgoing payments via NWC.",
      }
    }

    const amount = getNwcPayInvoiceAmount(input)
    const preconnectResult = await this.prepareClientForPayment()
    if (!preconnectResult.ok) return preconnectResult.result

    const request: Nip47PayInvoiceRequest = {
      invoice: input.invoice,
      ...(input.metadata !== undefined && { metadata: input.metadata }),
    }
    if (amount !== undefined) request.amount = amount

    try {
      await input.beforeSend?.()
    } catch (error) {
      return {
        status: "pre_publish_failed",
        phase: "before_publish",
        reason: getErrorMessage(error, "Payment is no longer authorized."),
        admissionRejected: true,
      }
    }

    try {
      const result = await withTimeout(
        preconnectResult.client.payInvoice(request),
        input.timeoutMs,
        "pay_invoice"
      )
      const preimage =
        typeof result.preimage === "string" ? result.preimage : ""
      if (!preimage) {
        return {
          status: "published_timeout",
          phase: "after_publish",
          reason: "NWC pay_invoice response did not include a payment proof.",
        }
      }

      this.snapshot = {
        ...this.snapshot,
        status: "reachable",
        connection: this.connection,
        balance:
          this.snapshot.info?.methods.includes("get_balance") &&
          this.snapshot.balance.status === "available"
            ? emptyBalanceState()
            : this.snapshot.balance,
        budget:
          this.snapshot.info?.methods.includes("get_budget") &&
          this.snapshot.budget.status === "available"
            ? emptyBudgetState()
            : this.snapshot.budget,
        error: null,
      }
      this.notify()

      return {
        status: "paid",
        preimage,
        feeMsats:
          typeof result.fees_paid === "number" ? result.fees_paid : undefined,
      }
    } catch (error) {
      const reason = getErrorMessage(error, "NWC payment failed.")
      if (isNip47WalletError(error)) {
        return {
          status: "wallet_error",
          phase: "after_publish",
          reason: getNip47WalletErrorMessage(error, reason),
          errorCode: getNip47ErrorCode(error),
        }
      }

      if (isNwcPrePublishError(error)) {
        this.snapshot = {
          ...this.snapshot,
          status: "unreachable",
          connection: this.connection,
          lastWarmAt: Date.now(),
          error: NWC_RELAY_UNREACHABLE_MESSAGE,
        }
        this.notify()
        this.scheduleRewarm(this.version)

        return {
          status: "pre_publish_failed",
          phase: "before_publish",
          reason: "Failed to connect to NWC relay(s).",
        }
      }

      return {
        status: "published_timeout",
        phase: "after_publish",
        reason: isNwcAmbiguousPaymentError(error)
          ? "NWC request timed out."
          : reason,
      }
    }
  }

  close(): void {
    this.clearRewarm()
    this.client?.close()
    this.client = null
    this.connection = null
    this.connectionKey = null
    this.warmPromise = null
    this.balancePromise = null
    this.version += 1
    this.balanceRefreshVersion += 1
    this.budgetRefreshVersion += 1
    this.snapshot = disconnectedSnapshot()
    this.notify()
  }

  /**
   * Freshness-aware balance read for route mounts: a balance and budget the
   * wallet reported within `maxAgeMs` are reused instead of asking it again.
   * A payment clears them, and an explicit refresh calls `refreshBalance`.
   */
  refreshBalanceIfStale(maxAgeMs: number): Promise<NwcSessionSnapshot> {
    const { info, balance, budget } = this.snapshot
    const fresh = (
      state: NwcSessionBalanceState | NwcSessionBudgetState,
      method: string
    ) =>
      !info?.methods.includes(method) ||
      ((state.status === "available" || state.status === "unavailable") &&
        state.fetchedAt !== null &&
        Date.now() - state.fetchedAt <= maxAgeMs)
    if (info && fresh(balance, "get_balance") && fresh(budget, "get_budget"))
      return Promise.resolve(this.snapshot)
    return this.refreshBalance()
  }

  refreshBalance(): Promise<NwcSessionSnapshot> {
    if (this.balancePromise) return this.balancePromise
    const operation = this.readBalance().finally(() => {
      if (this.balancePromise === operation) this.balancePromise = null
    })
    this.balancePromise = operation
    return operation
  }

  private async readBalance(): Promise<NwcSessionSnapshot> {
    const connection = this.connection
    if (!connection) {
      this.snapshot = disconnectedSnapshot()
      this.notify()
      return this.snapshot
    }

    const info = this.snapshot.info
    const refreshes: Array<Promise<NwcSessionSnapshot>> = []

    if (info?.methods.includes("get_balance")) {
      refreshes.push(this.refreshBalanceState(connection))
    } else {
      this.snapshot = {
        ...this.snapshot,
        balance: unavailableBalanceState(),
      }
      this.notify()
    }

    if (info?.methods.includes("get_budget")) {
      refreshes.push(this.refreshBudgetState(connection))
    } else {
      this.snapshot = {
        ...this.snapshot,
        budget: unavailableBudgetState(),
      }
      this.notify()
    }

    if (refreshes.length === 0) return this.snapshot
    await Promise.all(refreshes)
    return this.snapshot
  }

  private async refreshBalanceState(
    connection: NwcConnection
  ): Promise<NwcSessionSnapshot> {
    const version = this.version
    const balanceRefreshVersion = ++this.balanceRefreshVersion
    this.snapshot = {
      ...this.snapshot,
      balance: {
        ...this.snapshot.balance,
        status: "checking",
        error: null,
      },
    }
    this.notify()

    try {
      const client = this.getOrCreateClient(connection)
      await connectNwcRelays(client, connection, NWC_WARM_RELAY_TIMEOUT_MS)
      const result = await withTimeout(
        client.getBalance(),
        NWC_BALANCE_TIMEOUT_MS,
        "get_balance"
      )
      if (
        !this.isCurrentConnection(connection, version) ||
        balanceRefreshVersion !== this.balanceRefreshVersion
      ) {
        return this.snapshot
      }

      this.snapshot = {
        ...this.snapshot,
        balance: {
          status: "available",
          balanceMsats: parseGetBalanceMsats(result),
          fetchedAt: Date.now(),
          error: null,
        },
      }
      this.notify()
    } catch (error) {
      if (
        !this.isCurrentConnection(connection, version) ||
        balanceRefreshVersion !== this.balanceRefreshVersion
      ) {
        return this.snapshot
      }

      this.snapshot = {
        ...this.snapshot,
        balance: {
          ...this.snapshot.balance,
          status: "error",
          error: getNwcSessionErrorMessage(
            error,
            "Could not refresh wallet balance."
          ),
        },
      }
      this.notify()
    }

    return this.snapshot
  }

  private async refreshBudgetState(
    connection: NwcConnection
  ): Promise<NwcSessionSnapshot> {
    const version = this.version
    const budgetRefreshVersion = ++this.budgetRefreshVersion
    this.snapshot = {
      ...this.snapshot,
      budget: {
        ...this.snapshot.budget,
        status: "checking",
        error: null,
      },
    }
    this.notify()

    try {
      const client = this.getOrCreateClient(connection)
      if (typeof client.getBudget !== "function") {
        if (
          !this.isCurrentConnection(connection, version) ||
          budgetRefreshVersion !== this.budgetRefreshVersion
        ) {
          return this.snapshot
        }

        this.snapshot = {
          ...this.snapshot,
          budget: unavailableBudgetState(),
        }
        this.notify()
        return this.snapshot
      }
      await connectNwcRelays(client, connection, NWC_WARM_RELAY_TIMEOUT_MS)
      const result = await withTimeout(
        client.getBudget(),
        NWC_BALANCE_TIMEOUT_MS,
        "get_budget"
      )
      if (
        !this.isCurrentConnection(connection, version) ||
        budgetRefreshVersion !== this.budgetRefreshVersion
      ) {
        return this.snapshot
      }

      this.snapshot = {
        ...this.snapshot,
        budget: parseGetBudgetState(result),
      }
      this.notify()
    } catch (error) {
      if (
        !this.isCurrentConnection(connection, version) ||
        budgetRefreshVersion !== this.budgetRefreshVersion
      ) {
        return this.snapshot
      }

      this.snapshot = {
        ...this.snapshot,
        budget: {
          ...this.snapshot.budget,
          status: "error",
          error: getNwcSessionErrorMessage(
            error,
            "Could not refresh wallet budget."
          ),
        },
      }
      this.notify()
    }

    return this.snapshot
  }

  private async warmConnection(
    connection: NwcConnection,
    version: number
  ): Promise<NwcSessionSnapshot> {
    try {
      const client = this.getOrCreateClient(connection)
      await connectNwcRelays(client, connection, NWC_WARM_RELAY_TIMEOUT_MS)
      const result = await withTimeout(client.getInfo(), 10_000, "get_info")
      const info = parseGetInfoResult(result)
      const status = info.methods.some((method) =>
        ["pay_invoice", "make_invoice", "lookup_invoice"].includes(method)
      )
        ? "reachable"
        : "unsupported"

      if (!this.isCurrentConnection(connection, version)) return this.snapshot

      this.snapshot = {
        status,
        connection,
        info,
        balance: info.methods.includes("get_balance")
          ? emptyBalanceState()
          : unavailableBalanceState(),
        budget: info.methods.includes("get_budget")
          ? emptyBudgetState()
          : unavailableBudgetState(),
        lastWarmAt: Date.now(),
        error:
          status === "unsupported"
            ? "This external wallet does not advertise payment or receiving methods."
            : null,
      }
      this.notify()
    } catch (error) {
      if (!this.isCurrentConnection(connection, version)) return this.snapshot

      this.resetClient()
      this.snapshot = {
        status: "unreachable",
        connection,
        info: this.snapshot.info,
        balance: this.snapshot.balance,
        budget: this.snapshot.budget,
        lastWarmAt: Date.now(),
        error: getNwcSessionErrorMessage(
          error,
          "Wallet saved, but its NWC relay is currently unreachable."
        ),
      }
      this.notify()
      this.scheduleRewarm(version)
    }

    return this.snapshot
  }

  private isCurrentConnection(
    connection: NwcConnection,
    version: number
  ): boolean {
    return (
      this.version === version &&
      this.connectionKey === getConnectionKey(connection)
    )
  }

  private async prepareClientForPayment(): Promise<
    | { ok: true; client: NwcSessionClientLike }
    | {
        ok: false
        result: Extract<NwcSessionPaymentResult, { phase: "before_publish" }>
      }
  > {
    const connection = this.connection
    if (!connection) {
      return {
        ok: false,
        result: {
          status: "pre_publish_failed",
          phase: "before_publish",
          reason: "No Connected Wallet is connected.",
        },
      }
    }

    for (const timeoutMs of NWC_PAYMENT_RELAY_CONNECT_TIMEOUTS_MS) {
      const client = this.getOrCreateClient(connection)
      try {
        await connectNwcRelays(client, connection, timeoutMs)
        return { ok: true, client }
      } catch {
        this.resetClient()
      }
    }

    // The SDK publish path is the source of truth. A browser-side preconnect
    // false negative must not skip a valid NWC payment request.
    return { ok: true, client: this.getOrCreateClient(connection) }
  }

  private getOrCreateClient(connection: NwcConnection): NwcSessionClientLike {
    if (!this.client) this.client = clientFactory(connection)
    return this.client
  }

  private resetClient(): void {
    this.client?.close()
    this.client = null
  }

  private notify(): void {
    for (const listener of this.listeners) listener(this.snapshot)
  }

  /**
   * A wallet left unreachable while a screen shows it is tried again, so it
   * does not stay "Unavailable" until the page is reloaded. Once it answers,
   * its balance and budget are read as after a mount: checkout compares them
   * with the order total. Nothing runs once no screen listens or the
   * connection changed.
   */
  private scheduleRewarm(version: number): void {
    if (this.rewarmTimer || this.listeners.size === 0) return
    this.rewarmTimer = setTimeout(() => {
      this.rewarmTimer = null
      if (
        this.version === version &&
        this.snapshot.status === "unreachable" &&
        this.listeners.size > 0
      )
        void this.warm().then((snapshot) => {
          if (this.version === version && snapshot.status === "reachable")
            return this.refreshBalance()
        })
    }, rewarmDelayMs)
  }

  private clearRewarm(): void {
    if (this.rewarmTimer) clearTimeout(this.rewarmTimer)
    this.rewarmTimer = null
  }
}

const buyerNwcSessions = new Map<string, BuyerNwcSession>()

export function getBuyerNwcSession(walletId: string): BuyerNwcSession {
  let session = buyerNwcSessions.get(walletId)
  if (!session) {
    session = new BuyerNwcSession()
    buyerNwcSessions.set(walletId, session)
  }
  return session
}

export function getBuyerNwcSessionSnapshots(
  walletIds: readonly string[]
): Record<string, NwcSessionSnapshot> {
  return Object.fromEntries(
    walletIds.map((walletId) => [
      walletId,
      getBuyerNwcSession(walletId).getSnapshot(),
    ])
  )
}

export function closeBuyerNwcSession(walletId: string): void {
  const session = buyerNwcSessions.get(walletId)
  if (!session) {
    return
  }
  session.close()
  buyerNwcSessions.delete(walletId)
}

function createSdkNwcClient(connection: NwcConnection): NwcSessionClientLike {
  const options: NewNWCClientOptions = connection.uri
    ? {
        nostrWalletConnectUrl: connection.uri,
        requireSecret: true,
      }
    : {
        relayUrls: connection.relays,
        secret: connection.secret,
        walletPubkey: connection.walletPubkey,
        lud16: connection.lud16,
        requireSecret: true,
      }

  return new NWCClient(options)
}

async function connectNwcRelays(
  client: NwcSessionClientLike,
  connection: NwcConnection,
  timeoutMs: number
): Promise<void> {
  const pool = client.pool
  if (!pool || typeof pool.ensureRelay !== "function") return

  pool.maxWaitForConnection = Math.max(
    pool.maxWaitForConnection ?? 0,
    timeoutMs
  )

  try {
    await withTimeout(
      Promise.any(
        connection.relays.map((relay) =>
          pool.ensureRelay!(relay, { connectionTimeout: timeoutMs })
        )
      ),
      timeoutMs + 1_000,
      "relay_connect"
    )
  } catch {
    // Promise.any's own message differs by browser ("No Promise in
    // Promise.any was resolved", "All promises were rejected", or none).
    throw new NwcRelayUnreachableError()
  }
}

class NwcRelayUnreachableError extends Error {
  constructor() {
    super(NWC_RELAY_UNREACHABLE_MESSAGE)
    this.name = "NwcRelayUnreachableError"
  }
}

/** A wallet error as the wallet card shows it: never a raw transport message. */
function getNwcSessionErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof NwcRelayUnreachableError || isNwcPrePublishError(error))
    return NWC_RELAY_UNREACHABLE_MESSAGE
  return getErrorMessage(error, fallback) || fallback
}

function parseGetBalanceMsats(result: Nip47GetBalanceResponse): number {
  if (typeof result.balance !== "number" || !Number.isFinite(result.balance)) {
    throw new Error("Invalid NWC get_balance response: missing balance")
  }

  return result.balance
}

function parseGetBudgetState(
  result: Nip47GetBudgetResponse
): NwcSessionBudgetState {
  if (
    typeof result !== "object" ||
    result === null ||
    !("used_budget" in result) ||
    !("total_budget" in result)
  ) {
    // Read now: the wallet reports no budget for this connection.
    return { ...unavailableBudgetState(), fetchedAt: Date.now() }
  }

  const usedMsats = readFiniteNumber(result, "used_budget")
  const totalMsats = readFiniteNumber(result, "total_budget")
  if (usedMsats === null || totalMsats === null) {
    throw new Error("Invalid NWC get_budget response: missing budget")
  }

  return {
    status: "available",
    usedMsats,
    totalMsats,
    remainingMsats: Math.max(0, totalMsats - usedMsats),
    renewsAt: readFiniteNumber(result, "renews_at"),
    renewalPeriod: readString(result, "renewal_period"),
    fetchedAt: Date.now(),
    error: null,
  }
}

function readFiniteNumber(
  value: Record<string, unknown>,
  key: string
): number | null {
  const candidate = value[key]
  return typeof candidate === "number" && Number.isFinite(candidate)
    ? candidate
    : null
}

function readString(
  value: Record<string, unknown>,
  key: string
): string | null {
  const candidate = value[key]
  return typeof candidate === "string" ? candidate : null
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  method: string
): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined

  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => {
          reject(new Error(`NWC ${method} timed out after ${timeoutMs}ms`))
        }, timeoutMs)
      }),
    ])
  } finally {
    if (timeout) clearTimeout(timeout)
  }
}

function disconnectedSnapshot(): NwcSessionSnapshot {
  return {
    status: "disconnected",
    connection: null,
    info: null,
    balance: emptyBalanceState(),
    budget: emptyBudgetState(),
    lastWarmAt: null,
    error: null,
  }
}

function emptyBalanceState(): NwcSessionBalanceState {
  return {
    status: "unchecked",
    balanceMsats: null,
    fetchedAt: null,
    error: null,
  }
}

function unavailableBalanceState(): NwcSessionBalanceState {
  return {
    status: "unavailable",
    balanceMsats: null,
    fetchedAt: null,
    error: null,
  }
}

function emptyBudgetState(): NwcSessionBudgetState {
  return {
    status: "unchecked",
    usedMsats: null,
    totalMsats: null,
    remainingMsats: null,
    renewsAt: null,
    renewalPeriod: null,
    fetchedAt: null,
    error: null,
  }
}

function unavailableBudgetState(): NwcSessionBudgetState {
  return {
    status: "unavailable",
    usedMsats: null,
    totalMsats: null,
    remainingMsats: null,
    renewsAt: null,
    renewalPeriod: null,
    fetchedAt: null,
    error: null,
  }
}

function getConnectionKey(connection: NwcConnection): string {
  return JSON.stringify({
    walletPubkey: connection.walletPubkey,
    relays: connection.relays,
    secret: connection.secret,
  })
}

function getErrorConstructorName(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null
  const constructor = (error as { constructor?: { name?: unknown } })
    .constructor
  return typeof constructor?.name === "string" ? constructor.name : null
}

function getNip47ErrorCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null
  const code = (error as { code?: unknown }).code
  return typeof code === "string" ? code : null
}

function isNip47WalletError(error: unknown): boolean {
  return (
    error instanceof Nip47WalletError ||
    getErrorConstructorName(error) === "Nip47WalletError"
  )
}

function getNip47WalletErrorMessage(error: unknown, fallback: string): string {
  const code = getNip47ErrorCode(error)
  return code ? `${code}: ${fallback}` : fallback
}

function isNwcPrePublishError(error: unknown): boolean {
  const name = getErrorConstructorName(error)
  return (
    error instanceof Nip47NetworkError ||
    error instanceof Nip47PublishError ||
    name === "Nip47NetworkError" ||
    name === "Nip47PublishError"
  )
}

function isNwcAmbiguousPaymentError(error: unknown): boolean {
  const name = getErrorConstructorName(error)
  return (
    error instanceof Nip47TimeoutError ||
    error instanceof Nip47PublishTimeoutError ||
    error instanceof Nip47ReplyTimeoutError ||
    name === "Nip47TimeoutError" ||
    name === "Nip47PublishTimeoutError" ||
    name === "Nip47ReplyTimeoutError"
  )
}

export const __buyerNwcSessionTestInternals = {
  __setClientFactory(factory: NwcSessionClientFactory | null): void {
    clientFactory = factory ?? createSdkNwcClient
  },
  __setPaymentWarmWaitMs(ms: number | null): void {
    paymentWarmWaitMs = ms ?? NWC_PAYMENT_WARM_WAIT_MS
  },
  __setRewarmDelayMs(ms: number | null): void {
    rewarmDelayMs = ms ?? NWC_REWARM_DELAY_MS
  },
}
