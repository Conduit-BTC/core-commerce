import { createWalletReceivingInvoice } from "../wallet/wallet-receiving"
import {
  receivingWalletBindingSchema,
  type ReceivingWalletBinding,
} from "../../protocol/checkout/receiving-wallet-binding"
import { getProfilePaymentAddress } from "../../protocol/identity/profile-frontier"
import { loadSelectedProfileContext } from "../account/profile-cache"
import { canMockInvoice, mockMakeInvoice } from "../wallet/mock-invoice"
import {
  fetchLnurlInvoice,
  fetchLnurlPayMetadata,
} from "../../wallets/lightning-address/lnurl"
import { getCommerceInbox } from "../messaging/commerce-inbox"
import {
  normalizeLightningInvoice,
  type LnurlPayMetadata,
} from "../../protocol/checkout/lightning-invoice"
import { normalizePubkey } from "../../protocol/kernel/pubkey"
import { normalizeLud16 } from "../../protocol/orders/merchant-payment-verification"
import {
  nwcGetInfo,
  nwcMakeInvoice,
  type NwcConnection,
  type NwcGetInfoResult,
} from "../../wallets/nwc/nwc"
import {
  publishMerchantOrderMessage,
  type PublishMerchantOrderMessageResult,
} from "./merchant-order-publish"
import { RelayPublishDiagnosticsError } from "../runtime/relay-publish"
import { validateLightningInvoiceForPayment } from "../wallet/lightning-network"
import { weblnMakeInvoice } from "../../wallets/webln/webln"
import type {
  MerchantOrderDelivery,
  PublishMerchantOrderMessageInput,
} from "../../protocol/orders/merchant-order-delivery"
import {
  type MerchantInvoiceSource,
  type MerchantPendingInvoice,
  type MerchantInvoiceScope,
  type RetryMerchantInvoiceInput,
  type MerchantInvoiceStatus,
  pendingInvoiceId,
} from "../../protocol/orders/merchant-invoice-rules"
import type { MerchantPendingInvoiceStore } from "../ports/merchant-pending-invoice-store"
import { DexieMerchantPendingInvoiceStore } from "../../platform-web/storage-dexie/merchant-pending-invoice-repository"
import { getStoreName } from "../runtime/nip89-app-identity"

export type MerchantInvoiceSelection =
  | { type: "wallet"; walletId: string }
  | { type: "profile_lud16" }
  | { type: "webln" }
  | { type: "nwc"; connection: NwcConnection }
  | { type: "manual"; invoice: string }

export type CreateMerchantInvoiceInput = MerchantInvoiceScope & {
  amountSats: number
  note?: string
  delivery: MerchantOrderDelivery
  source: MerchantInvoiceSelection
  authenticatedPubkey?: string | null
  shouldContinue?: () => boolean
}

interface MerchantInvoiceLockManager {
  request<T>(
    name: string,
    options: { mode: "exclusive"; ifAvailable: true },
    callback: (lock: { name: string } | null) => T | Promise<T>
  ): Promise<T>
}

export interface MerchantInvoiceDependencies {
  store: MerchantPendingInvoiceStore
  makeWalletInvoice?(
    owner: string,
    walletId: string,
    amountSats: number,
    description?: string
  ): Promise<{ invoice: string; receivingWallet: ReceivingWalletBinding }>
  getProfileLud16(merchantPubkey: string): Promise<string | null>
  fetchLnurlPayMetadata(lud16: string): Promise<LnurlPayMetadata>
  fetchLnurlInvoice(
    callback: string,
    amountMsats: number
  ): Promise<{ invoice: string }>
  makeWeblnInvoice(input: {
    amountSats: number
    memo?: string
  }): Promise<{ invoice: string }>
  getNwcInfo(
    connection: NwcConnection,
    timeoutMs: number
  ): Promise<NwcGetInfoResult>
  makeNwcInvoice(
    connection: NwcConnection,
    input: { amountMsats: number; description?: string }
  ): Promise<{ invoice: string }>
  makeMockInvoice(input: { amountSats: number; memo?: string }): {
    invoice: string
  }
  isMockPayments(): boolean
  publish(
    input: PublishMerchantOrderMessageInput
  ): Promise<PublishMerchantOrderMessageResult | void>
  hasAcceptedInvoice?(saved: MerchantPendingInvoice): Promise<boolean>
  now(): number
  nwcTimeoutMs?: number
  lockManager?: MerchantInvoiceLockManager | null
}

export interface MerchantInvoiceModule {
  getStatus(input: MerchantInvoiceScope): Promise<MerchantInvoiceStatus>
  createAndDeliver(
    input: CreateMerchantInvoiceInput
  ): Promise<PublishMerchantOrderMessageResult | void>
  retryDelivery(
    input: RetryMerchantInvoiceInput
  ): Promise<PublishMerchantOrderMessageResult | void>
}

function validateScope(input: MerchantInvoiceScope): MerchantInvoiceScope {
  const merchantPubkey = normalizePubkey(input.merchantPubkey)
  const buyerPubkey = normalizePubkey(input.buyerPubkey)
  const orderId = input.orderId
  if (!merchantPubkey || !buyerPubkey) {
    throw new Error("Valid merchant and buyer pubkeys are required.")
  }
  if (
    typeof orderId !== "string" ||
    !orderId.trim() ||
    orderId !== orderId.trim() ||
    orderId.length > 512
  ) {
    throw new Error("A valid order is required.")
  }
  return { merchantPubkey, buyerPubkey, orderId }
}

/** Resolve only the exact device-retained issuer; missing authority needs manual review. */
export async function loadMerchantInvoiceReceivingAuthority(
  input: MerchantInvoiceScope & { invoice: string; amountMsats: number },
  store: MerchantPendingInvoiceStore = new DexieMerchantPendingInvoiceStore()
): Promise<ReceivingWalletBinding | null> {
  const scope = validateScope(input)
  const saved = await store.get(scope.merchantPubkey, scope.orderId)
  if (
    !saved ||
    saved.merchantPubkey !== scope.merchantPubkey ||
    saved.buyerPubkey !== scope.buyerPubkey ||
    saved.orderId !== scope.orderId ||
    saved.source !== "wallet" ||
    saved.amountMsats !== input.amountMsats ||
    saved.invoice.trim().toLowerCase() !== input.invoice.trim().toLowerCase()
  )
    return null
  const binding = receivingWalletBindingSchema.safeParse(saved.receivingWallet)
  return binding.success ? binding.data : null
}

function assertAmount(amountSats: number): number {
  if (!Number.isSafeInteger(amountSats) || amountSats <= 0) {
    throw new Error("Invoice amount must be a positive whole number of sats.")
  }
  const amountMsats = amountSats * 1_000
  if (!Number.isSafeInteger(amountMsats)) {
    throw new Error("Invoice amount is too large.")
  }
  return amountMsats
}

function assertLnurlRange(
  metadata: LnurlPayMetadata,
  amountMsats: number
): void {
  if (
    amountMsats < metadata.minSendable ||
    amountMsats > metadata.maxSendable
  ) {
    throw new Error(
      "The configured Lightning address does not accept this invoice amount."
    )
  }
}

function validateGeneratedInvoice(
  invoice: string,
  expectedAmountMsats: number,
  nowMs: number
): Pick<MerchantPendingInvoice, "invoice" | "invoiceExpiresAt"> {
  const normalizedInvoice = normalizeLightningInvoice(invoice)
  const validation = validateLightningInvoiceForPayment({
    invoice: normalizedInvoice,
    expectedAmountMsats,
    nowSeconds: Math.floor(nowMs / 1_000),
  })
  if (!validation.ok) throw new Error(validation.reason)

  if (validation.metadata.expiresAt === null) {
    throw new Error("The invoice does not have a usable expiry.")
  }

  return {
    invoice: normalizedInvoice,
    invoiceExpiresAt: validation.metadata.expiresAt,
  }
}

function assertNwcDestinationMatch(
  profileLud16: string,
  connection: NwcConnection,
  info: NwcGetInfoResult
): void {
  const profile = normalizeLud16(profileLud16)
  if (!profile) {
    throw new Error(
      "A valid profile Lightning address is required for connected-wallet invoicing."
    )
  }
  if (!info.methods.includes("make_invoice")) {
    throw new Error("The connected wallet cannot create invoices.")
  }

  const reportedDestinations = [connection.lud16, info.lud16]
    .map(normalizeLud16)
    .filter((value): value is string => value !== null)
  if (reportedDestinations.length === 0) {
    throw new Error(
      "The connected wallet does not report a receiving destination."
    )
  }
  if (reportedDestinations.some((destination) => destination !== profile)) {
    throw new Error(
      "The connected wallet destination does not match the profile Lightning address."
    )
  }
}

async function acquireInvoice(
  source: MerchantInvoiceSelection,
  merchantPubkey: string,
  amountSats: number,
  amountMsats: number,
  orderId: string,
  dependencies: MerchantInvoiceDependencies
): Promise<{
  invoice: string
  source: MerchantInvoiceSource
  receivingWallet?: ReceivingWalletBinding
}> {
  const memo = `${getStoreName()} order ${orderId}`
  // A pasted invoice is sent as pasted, and checked as one, with mock
  // payments on too; only the sources that generate one use the mock invoice.
  if (dependencies.isMockPayments() && source.type !== "manual") {
    return {
      invoice: dependencies.makeMockInvoice({ amountSats, memo }).invoice,
      source: "mock",
    }
  }

  switch (source.type) {
    case "wallet": {
      if (!dependencies.makeWalletInvoice)
        throw new Error("Wallet invoice creation is unavailable.")
      const result = await dependencies.makeWalletInvoice(
        merchantPubkey,
        source.walletId,
        amountSats,
        memo
      )
      return { ...result, source: "wallet" }
    }

    case "profile_lud16": {
      const lud16 = normalizeLud16(
        await dependencies.getProfileLud16(merchantPubkey)
      )
      if (!lud16) {
        throw new Error("A valid profile Lightning address is required.")
      }
      const metadata = await dependencies.fetchLnurlPayMetadata(lud16)
      assertLnurlRange(metadata, amountMsats)
      return {
        invoice: (
          await dependencies.fetchLnurlInvoice(metadata.callback, amountMsats)
        ).invoice,
        source: source.type,
      }
    }
    case "webln":
      return {
        // A local timeout cannot cancel a wallet prompt or invoice request. Keep
        // this order exclusive until the original issuer response settles so a
        // late success cannot be followed by a second invoice.
        invoice: (await dependencies.makeWeblnInvoice({ amountSats, memo }))
          .invoice,
        source: source.type,
      }
    case "nwc": {
      const timeoutMs = dependencies.nwcTimeoutMs ?? 15_000
      const info = await dependencies.getNwcInfo(source.connection, timeoutMs)
      const profileLud16 = await dependencies.getProfileLud16(merchantPubkey)
      assertNwcDestinationMatch(profileLud16 ?? "", source.connection, info)
      return {
        invoice: (
          await dependencies.makeNwcInvoice(source.connection, {
            amountMsats,
            description: memo,
          })
        ).invoice,
        source: source.type,
      }
    }
    case "manual":
      return { invoice: source.invoice, source: source.type }
  }
}

function toPublishInput(
  pending: MerchantPendingInvoice,
  authenticatedPubkey?: string | null,
  shouldContinue?: () => boolean
): PublishMerchantOrderMessageInput {
  const amountSats = pending.amountMsats / 1_000
  return {
    merchantPubkey: pending.merchantPubkey,
    buyerPubkey: pending.buyerPubkey,
    orderId: pending.orderId,
    type: "payment_request",
    tags: [
      ["amount", String(amountSats)],
      ["currency", "SATS"],
      ["payment_method", "lightning"],
    ],
    payload: {
      invoice: pending.invoice,
      amount: amountSats,
      currency: "SATS",
      ...(pending.note ? { note: pending.note } : {}),
    },
    delivery: pending.delivery,
    signerInteraction: "external",
    authenticatedPubkey,
    shouldContinue,
  }
}

function getNavigatorLockManager(): MerchantInvoiceLockManager | null {
  if (
    typeof navigator === "undefined" ||
    !("locks" in navigator) ||
    !navigator.locks
  ) {
    return null
  }
  return navigator.locks as unknown as MerchantInvoiceLockManager
}

function assertSavedInvoiceBuyer(
  saved: MerchantPendingInvoice,
  buyerPubkey: string,
  action: string
): void {
  if (saved.buyerPubkey !== buyerPubkey) {
    throw new Error(
      `The saved invoice belongs to a different buyer and cannot be ${action}.`
    )
  }
}

/** The invoice check's message for an expired invoice. */
const SAVED_INVOICE_EXPIRED =
  "The invoice returned by the merchant is already expired."

/** From its expiry second on, a saved invoice is no longer offered or sent. */
function savedInvoiceExpired(
  saved: MerchantPendingInvoice,
  nowMs: number
): boolean {
  return saved.invoiceExpiresAt <= Math.floor(nowMs / 1_000)
}

async function deliverSavedInvoice(
  saved: MerchantPendingInvoice,
  dependencies: MerchantInvoiceDependencies,
  authenticatedPubkey?: string | null,
  shouldContinue?: () => boolean
): Promise<PublishMerchantOrderMessageResult | void> {
  if (saved.source !== "mock") {
    validateGeneratedInvoice(
      saved.invoice,
      saved.amountMsats,
      dependencies.now()
    )
  }
  const now = dependencies.now()
  const attempting: MerchantPendingInvoice = {
    ...saved,
    deliveryState: "pending",
    deliveryAttempted: false,
    updatedAt: now,
  }
  await dependencies.store.put(attempting)

  // Save the invoice before signer/readiness work, but fence retries only at
  // the immutable-delivery boundary. The fence must precede staging so a crash
  // cannot leave a recoverable send paired with a freely retryable invoice.
  let delivery: PublishMerchantOrderMessageResult | void
  try {
    delivery = await dependencies.publish({
      ...toPublishInput(attempting, authenticatedPubkey, shouldContinue),
      onRecipientDeliveryStarting: async () => {
        await dependencies.store.put({
          ...attempting,
          deliveryAttempted: true,
          updatedAt: dependencies.now(),
        })
      },
    })
  } catch (error) {
    if (
      error instanceof RelayPublishDiagnosticsError &&
      error.diagnostics.successfulRelayUrls.length === 0
    ) {
      await dependencies.store.put({
        ...attempting,
        deliveryAttempted: false,
        updatedAt: dependencies.now(),
      })
    }
    throw error
  }

  let stillCurrent: boolean
  try {
    stillCurrent = shouldContinue?.() !== false
  } catch {
    stillCurrent = false
  }
  if (!stillCurrent) {
    if (delivery) return { ...delivery, checkpointFailure: true }
    throw new Error("Merchant signer session changed after invoice delivery")
  }

  const sentAt = dependencies.now()
  try {
    await dependencies.store.put({
      ...attempting,
      deliveryState: "sent",
      deliveryAttempted: true,
      updatedAt: sentAt,
    })
  } catch (error) {
    // A real publisher returns an accepted receipt. A failed local status write
    // must not turn that known acceptance into a request to resend the invoice.
    if (delivery) return { ...delivery, checkpointFailure: true }
    throw error
  }
  return delivery
}

// Navigator locks coordinate tabs where supported. This JavaScript-realm
// fallback also coordinates module instances created by route remounts.
const inFlightInvoiceOrders = new Set<string>()

export function createMerchantInvoiceModule(
  dependencies: MerchantInvoiceDependencies
): MerchantInvoiceModule {
  const lockManager =
    dependencies.lockManager === undefined
      ? getNavigatorLockManager()
      : dependencies.lockManager

  async function runExclusive<T>(
    scopeId: string,
    action: () => Promise<T>
  ): Promise<T> {
    const localAction = async (): Promise<T> => {
      if (inFlightInvoiceOrders.has(scopeId)) {
        throw new Error("Another invoice action is already in progress.")
      }
      inFlightInvoiceOrders.add(scopeId)
      try {
        return await action()
      } finally {
        inFlightInvoiceOrders.delete(scopeId)
      }
    }

    if (!lockManager) return localAction()
    return lockManager.request(
      `conduit:merchant-invoice:${scopeId}`,
      { mode: "exclusive", ifAvailable: true },
      (lock) => {
        if (!lock) {
          throw new Error("Another invoice action is already in progress.")
        }
        return localAction()
      }
    )
  }

  return {
    async getStatus(input): Promise<MerchantInvoiceStatus> {
      const scope = validateScope(input)
      const saved = await dependencies.store.get(
        scope.merchantPubkey,
        scope.orderId
      )
      if (!saved) return { state: "none" }
      assertSavedInvoiceBuyer(saved, scope.buyerPubkey, "used")
      if (savedInvoiceExpired(saved, dependencies.now())) {
        return { state: "none" }
      }
      const expiresAt = saved.invoiceExpiresAt
      if (
        saved.deliveryState === "pending" &&
        (await dependencies.hasAcceptedInvoice?.(saved))
      )
        return { state: "accepted_unrecorded", expiresAt }
      if (saved.deliveryState === "pending" && saved.deliveryAttempted)
        return { state: "delivery_unknown", expiresAt }
      return { state: saved.deliveryState, expiresAt }
    },

    async createAndDeliver(
      input
    ): Promise<PublishMerchantOrderMessageResult | void> {
      const scope = validateScope(input)
      const scopeId = pendingInvoiceId(scope.merchantPubkey, scope.orderId)
      return runExclusive(scopeId, async () => {
        const existing = await dependencies.store.get(
          scope.merchantPubkey,
          scope.orderId
        )
        if (existing) {
          assertSavedInvoiceBuyer(existing, scope.buyerPubkey, "replaced")
          if (savedInvoiceExpired(existing, dependencies.now())) {
            await dependencies.store.delete(scope.merchantPubkey, scope.orderId)
          } else {
            if (
              existing.deliveryState === "pending" &&
              (await dependencies.hasAcceptedInvoice?.(existing))
            )
              throw new Error(
                "The saved invoice was already accepted. Do not send it again."
              )
            if (
              existing.deliveryState === "pending" &&
              existing.deliveryAttempted
            )
              throw new Error(
                "The saved invoice has an unresolved delivery attempt. Check exact delivery recovery before sending again."
              )
            throw new Error(
              existing.deliveryState === "pending"
                ? "A saved invoice still needs delivery. Retry it before creating another."
                : "An invoice was already sent for this order."
            )
          }
        }

        const amountMsats = assertAmount(input.amountSats)
        const acquired = await acquireInvoice(
          input.source,
          scope.merchantPubkey,
          input.amountSats,
          amountMsats,
          scope.orderId,
          dependencies
        )
        const now = dependencies.now()
        const validated =
          acquired.source === "mock"
            ? {
                invoice: acquired.invoice.trim(),
                invoiceExpiresAt: Math.floor(now / 1_000) + 3_600,
              }
            : validateGeneratedInvoice(acquired.invoice, amountMsats, now)
        const pending: MerchantPendingInvoice = {
          id: scopeId,
          ...scope,
          ...validated,
          amountMsats,
          ...(input.note?.trim() ? { note: input.note.trim() } : {}),
          delivery: input.delivery,
          source: acquired.source,
          ...(acquired.receivingWallet
            ? { receivingWallet: acquired.receivingWallet }
            : {}),
          deliveryState: "pending",
          updatedAt: now,
        }

        return deliverSavedInvoice(
          pending,
          dependencies,
          input.authenticatedPubkey,
          input.shouldContinue
        )
      })
    },

    async retryDelivery(
      input
    ): Promise<PublishMerchantOrderMessageResult | void> {
      const scope = validateScope(input)
      const scopeId = pendingInvoiceId(scope.merchantPubkey, scope.orderId)
      return runExclusive(scopeId, async () => {
        const saved = await dependencies.store.get(
          scope.merchantPubkey,
          scope.orderId
        )
        if (!saved) throw new Error("No saved invoice is available for retry.")
        assertSavedInvoiceBuyer(saved, scope.buyerPubkey, "retried")
        // Expired by the rule the status uses, so a mock invoice (never
        // checked as BOLT11) is refused too; nothing is written or sent.
        if (savedInvoiceExpired(saved, dependencies.now())) {
          throw new Error(SAVED_INVOICE_EXPIRED)
        }
        if (
          saved.deliveryState === "pending" &&
          (await dependencies.hasAcceptedInvoice?.(saved))
        )
          throw new Error(
            "The saved invoice was already accepted. Do not send it again."
          )
        if (saved.deliveryState === "pending" && saved.deliveryAttempted)
          throw new Error(
            "The saved invoice has an unresolved delivery attempt. Check exact delivery recovery before sending again."
          )
        return deliverSavedInvoice(
          saved,
          dependencies,
          input.authenticatedPubkey,
          input.shouldContinue
        )
      })
    },
  }
}

async function getStoredMerchantProfileLud16(
  merchantPubkey: string
): Promise<string | null> {
  const merchant = normalizePubkey(merchantPubkey)
  if (!merchant) return null
  return (
    getProfilePaymentAddress(await loadSelectedProfileContext(merchant)) ?? null
  )
}

async function hasAcceptedInvoiceInEncryptedHistory(
  saved: MerchantPendingInvoice
): Promise<boolean> {
  const owner = getCommerceInbox(saved.merchantPubkey)
  owner.assertCurrent()
  const projections = await owner.store.projections()
  owner.assertCurrent()
  // BOLT11 is case-insensitive; compare as the other invoice checks do.
  const invoice = saved.invoice.trim().toLowerCase()
  return projections.some(({ projection }) => {
    if (projection.kind !== "order") return false
    const message = projection.message
    return (
      message.type === "payment_request" &&
      message.orderId === saved.orderId &&
      message.senderPubkey === saved.merchantPubkey &&
      message.recipientPubkey === saved.buyerPubkey &&
      message.payload.invoice.trim().toLowerCase() === invoice
    )
  })
}

export function createDefaultMerchantInvoiceModule(
  store: MerchantPendingInvoiceStore = new DexieMerchantPendingInvoiceStore()
): MerchantInvoiceModule {
  return createMerchantInvoiceModule({
    store,
    getProfileLud16: getStoredMerchantProfileLud16,
    makeWalletInvoice: createWalletReceivingInvoice,
    fetchLnurlPayMetadata,
    fetchLnurlInvoice,
    makeWeblnInvoice: weblnMakeInvoice,
    getNwcInfo: (connection, timeoutMs) =>
      nwcGetInfo(connection, timeoutMs, "merchant"),
    hasAcceptedInvoice: hasAcceptedInvoiceInEncryptedHistory,
    // Invoice issuance is not safely retryable after a client-side timeout.
    // Keep awaiting the original NWC response while the per-order lock is held.
    makeNwcInvoice: (connection, input) =>
      nwcMakeInvoice(connection, input, null, "merchant"),
    makeMockInvoice: mockMakeInvoice,
    isMockPayments: canMockInvoice,
    publish: publishMerchantOrderMessage,
    now: Date.now,
  })
}
