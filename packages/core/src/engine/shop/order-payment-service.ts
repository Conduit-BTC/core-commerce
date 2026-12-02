import {
  bindMerchantInvoiceForPayment,
  claimExternalOrderPaymentProof,
  claimOrderLifecyclePayment,
  claimExpiredOrderInvoiceForRetry,
  claimOrderLifecycleUpdatedAddressPayment,
  claimOrderLifecyclePrivateFallbackPayment,
  claimOrderPaymentProofDelivery,
  claimMerchantInvoiceWalletPayment,
  fenceClaimedOrderLifecyclePaymentAuthority,
  getOrderLifecycle,
  patchClaimedOrderLifecyclePayment,
  recordObservedOrderPaymentReceipt,
  recordOrderPaymentProofDelivery,
  recordOrderPaymentReceiptTimeout,
  recordOrderPaymentWalletSuccessRecovery,
  recordOrderPaymentPreparationFailure,
  renewOrderLifecyclePaymentClaim,
  renewOrderPaymentProofDeliveryClaim,
} from "../../platform-web/storage-dexie/order-lifecycle"
import { buildLightningPaymentProofMessage } from "../../protocol/orders/order-message"
import { config } from "../../config"
import {
  decodeLightningInvoicePaymentHash,
  normalizeLightningInvoice,
  isLightningPaymentPreimageForInvoice,
} from "../../protocol/checkout/lightning-invoice"
import {
  fetchLnurlInvoice,
  fetchLnurlPayMetadata,
  fetchZapInvoice,
} from "../../wallets/lightning-address/lnurl"
import { generateId } from "../../utils"
import {
  hasEffectiveMerchantInvoiceReopenEvidence,
  getOrderPublicZapSigner,
  getOrderLifecyclePaymentAdmission,
  isGuestOrderDataExpired,
  ORDER_PAYMENT_CLAIM_LEASE_MS,
  ORDER_PROOF_DELIVERY_CLAIM_LEASE_MS,
  type MerchantInvoiceReopenEvidence,
  type OrderPaymentClaimResult,
  type OrderPaymentWalletSuccessRecoveryInput,
} from "../../protocol/checkout/order-lifecycle-rules"
import { getAccountSigner } from "../account/session-signer"
import type {
  AccountSigner,
  UnsignedNostrEvent,
} from "../ports/nostr-event-signer"
import { loadSelectedProfileContext } from "../account/profile-cache"
import {
  isValidSignedPublicNostrEvent,
  type SignedPublicNostrEvent,
} from "../../protocol/kernel/signed-event"
import { normalizePubkey } from "../../protocol/kernel/pubkey"
import {
  validateLightningInvoiceForPayment,
  waitForZapReceipt,
} from "../wallet/lightning-network"
import type { OrderLifecycle } from "../../protocol/checkout/model"
import {
  savePaymentAttempt,
  updatePaymentAttempt,
} from "../../platform-web/storage-dexie/payment-attempt-repository"
import {
  clearOrderPaymentClaim,
  rememberOrderPaymentClaim,
} from "../../platform-web/storage/order-payment-session-store"
import {
  getCheckoutZapVisibility,
  type CheckoutZapMode,
  type CheckoutZapRequestDraft,
  type SignedCheckoutZapRequest,
} from "../../protocol/checkout/checkout-payment"
import {
  recoverCheckoutZapTargetAddress,
  requestCheckoutLnurlInvoice,
} from "./checkout-payment"
import {
  AMBIGUOUS_PAYMENT_WARNING,
  isAmbiguousCheckoutPaymentError,
  type CheckoutPaymentTarget,
} from "../../protocol/checkout/payment-rails"
import { payCheckoutInvoice } from "../wallet/payment-rails"
import {
  assessOrderPaymentAddress,
  type OrderPaymentAddressUpdate,
} from "../../protocol/checkout/order-payment-address"
import {
  checkOrderPaymentAddressForRenewal,
  checkOrderPaymentAddressUpdate,
} from "./order-payment-address"
import {
  buildPaymentProofRumor,
  publishBuyerOrderMessage,
  type BuyerOrderSigningIdentity,
} from "./order-publish"
import { getDeliveryNotice } from "../../protocol/orders/order-publish-rules"
import {
  buildProofContentJson,
  buildLifecyclePaymentProofContentJson,
  buildLifecycleResendProofContentJson,
  getPaymentSecretEvidence,
  type OrderPaymentRuntimeState,
  type OrderReceiptObservationOptions,
  canSubmitExternalPaymentReport,
  type MerchantInvoicePaymentAction,
  type MerchantInvoicePaymentValidation,
  hasPublicReceiptContext,
  canObserveOrderPublicZapReceipt,
} from "../../protocol/checkout/order-payment-rules"

async function signShopperCheckoutZapRequest(
  draft: CheckoutZapRequestDraft,
  expectedBuyerPubkeyInput: string,
  signer: AccountSigner
): Promise<SignedCheckoutZapRequest> {
  const expectedBuyerPubkey = normalizePubkey(expectedBuyerPubkeyInput)
  const signerPubkey = normalizePubkey(await signer.getPublicKey())
  if (!expectedBuyerPubkey || signerPubkey !== expectedBuyerPubkey) {
    throw new Error(
      "The connected signer does not match this checkout account. No public zap was requested."
    )
  }

  const unsignedZapRequest: UnsignedNostrEvent = {
    kind: draft.kind,
    pubkey: expectedBuyerPubkey,
    created_at: draft.createdAt,
    tags: draft.tags,
    content: draft.content,
  }
  const rawEvent: SignedPublicNostrEvent = {
    ...unsignedZapRequest,
    ...(await signer.signEvent(unsignedZapRequest)),
  }
  if (
    rawEvent.pubkey !== expectedBuyerPubkey ||
    !isValidSignedPublicNostrEvent(rawEvent)
  ) {
    throw new Error(
      "The signer returned an invalid public zap request. No invoice was requested."
    )
  }
  return { id: rawEvent.id, rawEvent }
}

/**
 * Route-independent order payment lifecycle service (CND-122).
 *
 * Owns the *payment half* of fast checkout — LNURL → invoice → pay → proof —
 * for an order that has ALREADY been delivered to the merchant. Because it lives
 * outside React, checkout can publish the order, create the durable lifecycle
 * record, and navigate straight to `/orders?order=<id>` while this service runs
 * the payment to completion in the background. Every transition is written to
 * the durable `orderLifecycles` record, so the Orders page renders live progress
 * (and survives a reload mid-flight).
 *
 * It NEVER publishes an order. Retrying after a post-delivery / pre-payment
 * failure continues the same `orderId` (idempotent), so it cannot create a
 * duplicate merchant order.
 *
 * Privacy: invoice/preimage/payment-hash live only in the local lifecycle
 * record and the proof DM. A verified public Zap Out receipt may trigger the
 * separate server-side aggregate settlement counter; no payment artifact is
 * forwarded to telemetry.
 */

const ZAP_RECEIPT_SCAN_MS = 5_000
/** One relay read: connect (1.5 s) plus fetch (2 s) in waitForZapReceipt. */
const ZAP_RECEIPT_LAST_LOOK_MS = 3_500
const PROOF_DELIVERY_HEARTBEAT_MS = Math.floor(
  ORDER_PROOF_DELIVERY_CLAIM_LEASE_MS / 3
)
const ZAP_RECEIPT_RESCAN_DELAY_MS = 10_000
const ZAP_RECEIPT_EXPIRY_GRACE_SECONDS = 10 * 60
const DEFAULT_INVOICE_EXPIRY_SECONDS = 60 * 60

export interface OrderPaymentContext {
  orderId: string
  buyerPubkey: string
  /** Signed-in account for final-I/O exclusions; absent for guest orders. */
  accountPubkey?: string | null
  /** Active authenticated account for owner-selected ws:// authority. */
  authenticatedPubkey?: string | null
  /** Live signed-in account authority; absent for guest orders. */
  shouldContinue?: () => boolean
  /** View freshness gate used only until an explicit invoice retry is claimed. */
  shouldContinueBeforePaymentClaim?: () => boolean
  /** Current Orders-view authority for starting or continuing payment. */
  shouldContinuePaymentAuthority?: () => boolean
  buyerIdentity?: BuyerOrderSigningIdentity
  merchantPubkey: string
  merchantLud16: string | null
  zapMode: CheckoutZapMode
  zapContent: string
  totalSats: number
  totalMsats: number
  items: Array<{ productAddress: string; quantity: number }>
  /** Legacy caller data is ignored; anonymous retries only request private invoices. */
  preparedAnonZap?: SignedCheckoutZapRequest
  paymentTarget: CheckoutPaymentTarget
  formatSatsAmount?: (sats: number) => string
  /** Caller-owned signer work that detached receipt proof delivery must follow. */
  beforeBackgroundProofDelivery?: () => Promise<unknown>
}

export interface OrderPaymentDependencies {
  getOrderLifecycle: typeof getOrderLifecycle
  bindMerchantInvoiceForPayment: typeof bindMerchantInvoiceForPayment
  getOrderLifecyclePaymentAdmission: typeof getOrderLifecyclePaymentAdmission
  loadSelectedProfileContext: typeof loadSelectedProfileContext
  checkOrderPaymentAddressUpdate: typeof checkOrderPaymentAddressUpdate
  checkOrderPaymentAddressForRenewal: typeof checkOrderPaymentAddressForRenewal
  claimOrderLifecycleUpdatedAddressPayment: typeof claimOrderLifecycleUpdatedAddressPayment
  claimExpiredOrderInvoiceForRetry: typeof claimExpiredOrderInvoiceForRetry
  fetchLnurlPayMetadata: typeof fetchLnurlPayMetadata
  requestCheckoutLnurlInvoice: typeof requestCheckoutLnurlInvoice
  payCheckoutInvoice: typeof payCheckoutInvoice
  claimOrderLifecyclePayment: typeof claimOrderLifecyclePayment
  claimOrderLifecyclePrivateFallbackPayment: typeof claimOrderLifecyclePrivateFallbackPayment
  claimOrderPaymentProofDelivery: typeof claimOrderPaymentProofDelivery
  claimExternalOrderPaymentProof: typeof claimExternalOrderPaymentProof
  claimMerchantInvoiceWalletPayment: typeof claimMerchantInvoiceWalletPayment
  patchClaimedOrderLifecyclePayment: typeof patchClaimedOrderLifecyclePayment
  fenceClaimedOrderLifecyclePaymentAuthority: typeof fenceClaimedOrderLifecyclePaymentAuthority
  recordOrderPaymentPreparationFailure: typeof recordOrderPaymentPreparationFailure
  recordOrderPaymentProofDelivery: typeof recordOrderPaymentProofDelivery
  recordOrderPaymentWalletSuccessRecovery: typeof recordOrderPaymentWalletSuccessRecovery
  renewOrderLifecyclePaymentClaim: typeof renewOrderLifecyclePaymentClaim
  renewOrderPaymentProofDeliveryClaim: typeof renewOrderPaymentProofDeliveryClaim
  publishBuyerOrderMessage: typeof publishBuyerOrderMessage
  savePaymentAttempt: typeof savePaymentAttempt
  updatePaymentAttempt: typeof updatePaymentAttempt
  rememberOrderPaymentClaim: typeof rememberOrderPaymentClaim
  clearOrderPaymentClaim: typeof clearOrderPaymentClaim
  schedulePaymentClaimHeartbeat: (
    handler: () => void,
    timeoutMs: number
  ) => ReturnType<typeof setInterval>
  cancelPaymentClaimHeartbeat: (timer: ReturnType<typeof setInterval>) => void
  reportPaymentClaimHeartbeatError: () => void
  observeOrderPublicZapReceipt: typeof observeOrderPublicZapReceipt
}

/** Calls the module binding when used, so a test's spy on order-publish applies. */
const publishThroughModule: typeof publishBuyerOrderMessage = (...args) =>
  publishBuyerOrderMessage(...args)

const defaultOrderPaymentDependencies: OrderPaymentDependencies = {
  getOrderLifecycle,
  bindMerchantInvoiceForPayment,
  getOrderLifecyclePaymentAdmission,
  loadSelectedProfileContext,
  checkOrderPaymentAddressUpdate,
  checkOrderPaymentAddressForRenewal,
  claimOrderLifecycleUpdatedAddressPayment,
  claimExpiredOrderInvoiceForRetry,
  fetchLnurlPayMetadata,
  requestCheckoutLnurlInvoice,
  payCheckoutInvoice,
  claimOrderLifecyclePayment,
  claimOrderLifecyclePrivateFallbackPayment,
  claimOrderPaymentProofDelivery,
  claimExternalOrderPaymentProof,
  claimMerchantInvoiceWalletPayment,
  patchClaimedOrderLifecyclePayment,
  fenceClaimedOrderLifecyclePaymentAuthority,
  recordOrderPaymentPreparationFailure,
  recordOrderPaymentProofDelivery,
  recordOrderPaymentWalletSuccessRecovery,
  renewOrderLifecyclePaymentClaim,
  renewOrderPaymentProofDeliveryClaim,
  publishBuyerOrderMessage: publishThroughModule,
  savePaymentAttempt,
  updatePaymentAttempt,
  rememberOrderPaymentClaim,
  clearOrderPaymentClaim,
  schedulePaymentClaimHeartbeat: (handler, timeoutMs) =>
    setInterval(handler, timeoutMs),
  cancelPaymentClaimHeartbeat: (timer) => clearInterval(timer),
  reportPaymentClaimHeartbeatError: () => {
    console.warn(
      "Payment recovery lease renewal failed; guarded payment checkpoints remain active."
    )
  },
  observeOrderPublicZapReceipt,
}

/** The storage and publishing a payment proof delivery goes through. */
type ProofDeliveryDependencies = Pick<
  OrderPaymentDependencies,
  | "claimOrderPaymentProofDelivery"
  | "renewOrderPaymentProofDeliveryClaim"
  | "publishBuyerOrderMessage"
  | "updatePaymentAttempt"
  | "recordOrderPaymentProofDelivery"
>

/**
 * The storage and publishing checkout uses, handed to the receipt observer it
 * starts, so the observer's proof delivery goes through the same ones.
 */
function proofDeliveryDependenciesOf(
  dependencies: ProofDeliveryDependencies
): ProofDeliveryDependencies {
  return {
    claimOrderPaymentProofDelivery: dependencies.claimOrderPaymentProofDelivery,
    renewOrderPaymentProofDeliveryClaim:
      dependencies.renewOrderPaymentProofDeliveryClaim,
    publishBuyerOrderMessage: dependencies.publishBuyerOrderMessage,
    updatePaymentAttempt: dependencies.updatePaymentAttempt,
    recordOrderPaymentProofDelivery:
      dependencies.recordOrderPaymentProofDelivery,
  }
}

interface OrderReceiptObservationDependencies extends ProofDeliveryDependencies {
  getOrderLifecycle: typeof getOrderLifecycle
  waitForZapReceipt: typeof waitForZapReceipt
  recordObservedOrderPaymentReceipt: typeof recordObservedOrderPaymentReceipt
  recordOrderPaymentReceiptTimeout: typeof recordOrderPaymentReceiptTimeout
  savePaymentAttempt: typeof savePaymentAttempt
  deliverReceiptLinkedProof: typeof deliverReceiptLinkedProof
}

const defaultOrderReceiptObservationDependencies: OrderReceiptObservationDependencies =
  {
    getOrderLifecycle,
    waitForZapReceipt,
    recordObservedOrderPaymentReceipt,
    recordOrderPaymentReceiptTimeout,
    savePaymentAttempt,
    deliverReceiptLinkedProof,
    claimOrderPaymentProofDelivery,
    renewOrderPaymentProofDeliveryClaim,
    publishBuyerOrderMessage: publishThroughModule,
    updatePaymentAttempt,
    recordOrderPaymentProofDelivery,
  }

type Listener = (state: OrderPaymentRuntimeState) => void

const runtimeStates = new Map<string, OrderPaymentRuntimeState>()
const listeners = new Map<string, Set<Listener>>()
/** Guards against concurrent payment attempts for the same order. */
const inFlight = new Set<string>()
/** Serializes explicit payment recovery transitions. */
const paymentRecoveryTransitions = new Set<string>()
const receiptObservers = new Set<string>()

function startProofDeliveryClaimHeartbeat(
  orderId: string,
  proofDeliveryClaimId: string,
  renewClaim: ProofDeliveryDependencies["renewOrderPaymentProofDeliveryClaim"]
): () => void {
  const timer = setInterval(() => {
    void renewClaim(orderId, proofDeliveryClaimId).catch(() => {
      console.warn(
        "Payment-proof delivery lease renewal failed; guarded delivery remains recoverable."
      )
    })
  }, PROOF_DELIVERY_HEARTBEAT_MS)
  return () => clearInterval(timer)
}
const receiptRescanTimers = new Map<string, ReturnType<typeof setTimeout>>()

type MerchantInvoicePaymentValidationOptions = {
  nowSeconds?: number
  allowExpired?: boolean
  reopenEvidence?: MerchantInvoiceReopenEvidence
}

/** Revalidate a projected merchant invoice at the Orders payment boundary. */
export function validateMerchantInvoicePaymentAction(
  lifecycle: OrderLifecycle | null | undefined,
  action: MerchantInvoicePaymentAction,
  options: MerchantInvoicePaymentValidationOptions = {}
): MerchantInvoicePaymentValidation {
  const hasReopenEvidence = lifecycle
    ? hasEffectiveMerchantInvoiceReopenEvidence(
        lifecycle,
        options.reopenEvidence
      )
    : false
  if (
    !lifecycle ||
    lifecycle.orderId !== action.orderId ||
    lifecycle.buyerPubkey !== action.recipientPubkey ||
    lifecycle.merchantPubkey !== action.senderPubkey ||
    lifecycle.checkoutMode !== "pay_later" ||
    lifecycle.orderDeliveryStatus !== "sent" ||
    lifecycle.phase === "completed" ||
    (lifecycle.phase === "cancelled" && !hasReopenEvidence) ||
    (options.reopenEvidence !== undefined && !hasReopenEvidence) ||
    lifecycle.proofDeliveryStatus !== "not_started"
  ) {
    return {
      ok: false,
      reason: "This invoice is no longer payable from this order.",
    }
  }

  const invoice = normalizeLightningInvoice(action.invoice)
  const awaitingInvoice =
    lifecycle.invoiceStatus === "not_requested" &&
    lifecycle.paymentStatus === "not_started" &&
    !lifecycle.invoice
  const sameActiveInvoice =
    lifecycle.invoiceStatus === "manual_required" &&
    lifecycle.paymentStatus === "manual_required" &&
    !!lifecycle.invoice &&
    normalizeLightningInvoice(lifecycle.invoice).toLowerCase() ===
      invoice.toLowerCase()
  if (!awaitingInvoice && !sameActiveInvoice) {
    return {
      ok: false,
      reason: "The order payment state changed. Review it before paying.",
    }
  }

  const paymentHash = decodeLightningInvoicePaymentHash(invoice)
  if (!paymentHash) {
    return {
      ok: false,
      reason:
        "The invoice returned by the merchant is missing a valid payment hash.",
    }
  }
  const validation = validateLightningInvoiceForPayment({
    invoice,
    expectedAmountMsats: lifecycle.totalMsats,
    nowSeconds: options.nowSeconds,
    allowExpired: options.allowExpired,
  })
  if (!validation.ok) return validation

  return {
    ok: true,
    invoice,
    paymentHash,
    expiresAt: validation.metadata.expiresAt!,
  }
}

export function isMerchantInvoicePaymentActionBound(
  lifecycle: OrderLifecycle | null | undefined,
  action: MerchantInvoicePaymentAction,
  reopenEvidence?: MerchantInvoiceReopenEvidence
): boolean {
  if (
    !lifecycle ||
    lifecycle.invoiceStatus !== "manual_required" ||
    lifecycle.paymentStatus !== "manual_required" ||
    !lifecycle.invoice ||
    !lifecycle.paymentHash ||
    lifecycle.invoiceExpiresAt === undefined
  ) {
    return false
  }

  const validation = validateMerchantInvoicePaymentAction(lifecycle, action, {
    allowExpired: true,
    reopenEvidence,
  })
  return (
    validation.ok &&
    normalizeLightningInvoice(lifecycle.invoice).toLowerCase() ===
      validation.invoice.toLowerCase() &&
    lifecycle.paymentHash.toLowerCase() === validation.paymentHash &&
    lifecycle.invoiceExpiresAt === validation.expiresAt
  )
}

/** Bind the exact projected invoice before exposing it to an external wallet. */
export async function prepareMerchantInvoicePaymentAction(
  action: MerchantInvoicePaymentAction,
  reopenEvidence?: MerchantInvoiceReopenEvidence,
  dependencyOverrides: Partial<OrderPaymentDependencies> = {}
): Promise<OrderLifecycle> {
  const dependencies = {
    ...defaultOrderPaymentDependencies,
    ...dependencyOverrides,
  }
  const lifecycle = await dependencies.getOrderLifecycle(action.orderId)
  const validation = validateMerchantInvoicePaymentAction(lifecycle, action, {
    reopenEvidence,
  })
  if (!validation.ok) throw new Error(validation.reason)
  if (!lifecycle) throw new Error("Order payment state is unavailable.")

  const binding = await dependencies.bindMerchantInvoiceForPayment(
    action.orderId,
    {
      buyerPubkey: action.recipientPubkey,
      merchantPubkey: action.senderPubkey,
      totalMsats: lifecycle.totalMsats,
      invoice: validation.invoice,
      paymentHash: validation.paymentHash,
      expiresAt: validation.expiresAt,
      ...(reopenEvidence ? { reopenEvidence } : {}),
    }
  )
  emit(action.orderId, { lifecycle: binding.lifecycle })
  if (binding.status !== "bound") {
    throw new Error(
      binding.status === "missing"
        ? "Order payment state is unavailable."
        : "Payment state changed in another tab. Refresh before trying again."
    )
  }
  return binding.lifecycle
}

function emit(orderId: string, partial: Partial<OrderPaymentRuntimeState>) {
  const prev =
    runtimeStates.get(orderId) ??
    ({
      orderId,
      running: false,
      stage: null,
      error: null,
      lifecycle: null,
    } satisfies OrderPaymentRuntimeState)
  const next: OrderPaymentRuntimeState = { ...prev, ...partial, orderId }
  runtimeStates.set(orderId, next)

  const set = listeners.get(orderId)
  if (set) for (const fn of set) fn(next)
}

class PaymentClaimSupersededError extends Error {
  readonly lifecycle: OrderLifecycle | null

  constructor(lifecycle: OrderLifecycle | null) {
    super("This payment attempt was superseded by browser recovery.")
    this.name = "PaymentClaimSupersededError"
    this.lifecycle = lifecycle
  }
}

async function patchClaimAndEmit(
  orderId: string,
  paymentClaimId: string,
  patch: Parameters<typeof patchClaimedOrderLifecyclePayment>[2],
  runtime: Partial<OrderPaymentRuntimeState> | undefined,
  patchClaimedPayment: typeof patchClaimedOrderLifecyclePayment
): Promise<OrderLifecycle> {
  const result = await patchClaimedPayment(orderId, paymentClaimId, patch)
  if (result.status !== "patched") {
    emit(orderId, {
      ...runtime,
      running: false,
      stage: null,
      lifecycle: result.lifecycle,
    })
    throw new PaymentClaimSupersededError(result.lifecycle)
  }
  emit(orderId, { ...runtime, lifecycle: result.lifecycle })
  return result.lifecycle
}

export function getOrderPaymentState(
  orderId: string
): OrderPaymentRuntimeState | undefined {
  return runtimeStates.get(orderId)
}

export function isOrderPaymentRunning(orderId: string): boolean {
  return inFlight.has(orderId) || paymentRecoveryTransitions.has(orderId)
}

export function subscribeOrderPayment(
  orderId: string,
  listener: Listener
): () => void {
  const set = listeners.get(orderId) ?? new Set<Listener>()
  set.add(listener)
  listeners.set(orderId, set)
  return () => {
    set.delete(listener)
    if (set.size === 0) listeners.delete(orderId)
  }
}

function clearReceiptRescan(orderId: string): void {
  const timer = receiptRescanTimers.get(orderId)
  if (timer) clearTimeout(timer)
  receiptRescanTimers.delete(orderId)
}

async function deliverReceiptLinkedProof(
  lifecycle: OrderLifecycle & {
    invoice: string
    zapRequestId: string
    zapRequestCreatedAt: number
    zapReceiptId: string
  },
  buyerIdentity?: BuyerOrderSigningIdentity,
  proofDeliveryClaimId?: string,
  accountPubkey?: string | null,
  authenticatedPubkey?: string | null,
  shouldContinue?: () => boolean,
  dependencies: ProofDeliveryDependencies = defaultOrderPaymentDependencies
): Promise<void> {
  if (lifecycle.proofDeliveryStatus === "sent") return

  const claimId = proofDeliveryClaimId ?? generateId()
  let locked = lifecycle
  if (!proofDeliveryClaimId) {
    const lockedResult = await dependencies.claimOrderPaymentProofDelivery(
      lifecycle.orderId,
      claimId
    )
    emit(lifecycle.orderId, { lifecycle: lockedResult.lifecycle })
    if (lockedResult.status !== "claimed") return
    locked = lockedResult.lifecycle as typeof lifecycle
  }
  if (locked.proofDeliveryClaimId !== claimId) return

  const stopHeartbeat = startProofDeliveryClaimHeartbeat(
    locked.orderId,
    claimId,
    dependencies.renewOrderPaymentProofDeliveryClaim
  )
  try {
    const content = buildLifecyclePaymentProofContentJson(locked, {
      action: "zap",
      source: "external",
      verificationState: "verified",
      note: `Public zap receipt observed for order ${lifecycle.orderId}`,
    })
    const proofRumor = buildPaymentProofRumor({
      merchantPubkey: locked.merchantPubkey,
      orderId: locked.orderId,
      amountSats: locked.totalSats,
      currency: "SATS",
      content,
      createdAt: locked.zapRequestCreatedAt,
    })
    await publishAndRecordPaymentProof(
      locked.orderId,
      locked,
      proofRumor,
      claimId,
      { buyerIdentity, accountPubkey, authenticatedPubkey, shouldContinue },
      dependencies,
      { recordsLastError: false }
    )
  } finally {
    stopHeartbeat()
  }
}

/** One sentence for the order's record: what failed after payment, and why. */
function failureSentence(what: string, caught: unknown): string {
  const reason =
    caught instanceof Error && caught.message.trim()
      ? caught.message.trim()
      : "unknown error"
  return `${what}: ${reason}${/[.!?]$/.test(reason) ? "" : "."}`
}

/** Publish a proof, then save the outcome on the payment attempt and order. */
async function publishAndRecordPaymentProof(
  orderId: string,
  locked: OrderLifecycle,
  proofRumor: ReturnType<typeof buildPaymentProofRumor>,
  proofDeliveryClaimId: string,
  session: Pick<
    OrderPaymentContext,
    "buyerIdentity" | "accountPubkey" | "authenticatedPubkey" | "shouldContinue"
  >,
  dependencies: ProofDeliveryDependencies,
  { recordsLastError }: { recordsLastError: boolean }
): Promise<void> {
  let proofPublished = false
  let deliveryNotice: string | null = null
  try {
    const proofDelivery = await dependencies.publishBuyerOrderMessage(
      proofRumor,
      locked.merchantPubkey,
      session.buyerIdentity ?? locked.buyerPubkey,
      {
        signerInteraction: "background_external",
        accountPubkey: session.accountPubkey,
        authenticatedPubkey: session.authenticatedPubkey,
        shouldContinue: session.shouldContinue,
      }
    )
    proofPublished = true
    deliveryNotice = getDeliveryNotice(proofDelivery, "Payment proof")
  } catch {
    // The payment stays recorded; proof delivery can be retried.
  }
  const proofDeliveryStatus = proofPublished ? "sent" : "retry_needed"
  await dependencies
    .updatePaymentAttempt(orderId, { proofDeliveryStatus })
    .catch(() =>
      console.warn(
        "Failed to persist the local payment-proof delivery outcome."
      )
    )
  try {
    const recorded = await dependencies.recordOrderPaymentProofDelivery(
      orderId,
      proofDeliveryStatus,
      proofPublished
        ? {
            ...(recordsLastError ? { lastError: undefined } : {}),
            deliveryNotice: deliveryNotice ?? undefined,
          }
        : recordsLastError
          ? { lastError: "Proof delivery failed" }
          : {},
      proofDeliveryClaimId
    )
    emit(orderId, { lifecycle: recorded.lifecycle })
  } catch {
    console.warn("Failed to persist the order payment-proof delivery outcome.")
  }
}

export async function observeOrderPublicZapReceipt(
  orderId: string,
  buyerIdentity?: BuyerOrderSigningIdentity,
  dependencyOverrides: Partial<OrderReceiptObservationDependencies> = {},
  accountPubkey?: string | null,
  authenticatedPubkey?: string | null,
  shouldContinue?: () => boolean,
  options: OrderReceiptObservationOptions = {}
): Promise<void> {
  const dependencies = {
    ...defaultOrderReceiptObservationDependencies,
    ...dependencyOverrides,
  }
  if (receiptObservers.has(orderId)) return
  receiptObservers.add(orderId)
  clearReceiptRescan(orderId)
  let scheduleRescan = false

  try {
    const lifecycle = await dependencies.getOrderLifecycle(orderId)
    if (!lifecycle || !canObserveOrderPublicZapReceipt(lifecycle)) return
    if (!hasPublicReceiptContext(lifecycle)) return

    if (lifecycle.zapReceiptStatus === "observed" && lifecycle.zapReceiptId) {
      if (options.mode === "observe_only") return
      await options.proofDeliveryBarrier?.catch(() => undefined)
      await dependencies.deliverReceiptLinkedProof(
        lifecycle as typeof lifecycle & {
          invoice: string
          zapRequestId: string
          zapReceiptId: string
        },
        buyerIdentity,
        undefined,
        accountPubkey,
        authenticatedPubkey,
        shouldContinue,
        dependencies
      )
      return
    }

    // Near or after the deadline this is the last look before a timeout is
    // recorded; it still gets the time of one relay read (receipts stay
    // bounded by the deadline through receiptNotAfterSeconds).
    const timeoutMs = Math.max(
      ZAP_RECEIPT_LAST_LOOK_MS,
      Math.min(
        ZAP_RECEIPT_SCAN_MS,
        lifecycle.zapReceiptObservationDeadline - Date.now()
      )
    )
    const receipt = await dependencies
      .waitForZapReceipt({
        zapRequestId: lifecycle.zapRequestId,
        requestCreatedAt: lifecycle.zapRequestCreatedAt,
        recipientPubkey: lifecycle.merchantPubkey,
        expectedAmountMsats: lifecycle.totalMsats,
        expectedLnurl: lifecycle.zapLnurl,
        expectedInvoice: lifecycle.invoice,
        lnurlNostrPubkey: lifecycle.zapReceiptPubkey,
        relayUrls: lifecycle.zapReceiptRelayUrls,
        accountPubkey,
        shouldContinue,
        receiptNotAfterSeconds: Math.floor(
          lifecycle.zapReceiptObservationDeadline / 1000
        ),
        timeoutMs,
      })
      .catch((error) => {
        if (shouldContinue?.() === false) throw error
        return null
      })

    if (receipt) {
      const proofDeliveryStatus =
        lifecycle.proofDeliveryStatus === "sent"
          ? "sent"
          : options.mode === "observe_only"
            ? "retry_needed"
            : "pending"
      const proofDeliveryClaimId =
        proofDeliveryStatus === "pending" ? generateId() : undefined
      const receiptRecord =
        await dependencies.recordObservedOrderPaymentReceipt(orderId, {
          zapRequestId: lifecycle.zapRequestId,
          zapReceiptId: receipt.id,
          proofDeliveryStatus,
          proofDeliveryClaimId,
        })
      emit(orderId, { lifecycle: receiptRecord.lifecycle })
      if (receiptRecord.status === "recorded") {
        const updated = receiptRecord.lifecycle
        const proofNeedsDelivery = updated.proofDeliveryStatus !== "sent"
        try {
          await dependencies.savePaymentAttempt({
            id: orderId,
            orderId,
            buyerPubkey: updated.buyerPubkey,
            merchantPubkey: updated.merchantPubkey,
            amountMsats: updated.totalMsats,
            currency: "SATS",
            invoice: updated.invoice!,
            zapRequestId: updated.zapRequestId,
            zapReceiptId: updated.zapReceiptId,
            proofDeliveryStatus:
              updated.proofDeliveryStatus === "sent"
                ? "sent"
                : updated.proofDeliveryStatus === "pending"
                  ? "pending"
                  : "retry_needed",
            createdAt: updated.createdAt,
            updatedAt: Date.now(),
          })
        } catch {
          // Lifecycle persistence remains authoritative for this local flow.
        }
        if (
          !proofNeedsDelivery ||
          options.mode === "observe_only" ||
          !receiptRecord.proofDeliveryClaimed ||
          !hasPublicReceiptContext(updated)
        )
          return
        await options.proofDeliveryBarrier?.catch(() => undefined)
        await dependencies.deliverReceiptLinkedProof(
          updated as typeof updated & {
            zapReceiptId: string
          },
          buyerIdentity,
          proofDeliveryClaimId,
          accountPubkey,
          authenticatedPubkey,
          shouldContinue,
          dependencies
        )
      }
      return
    }

    if (Date.now() >= lifecycle.zapReceiptObservationDeadline) {
      const timeout = await dependencies.recordOrderPaymentReceiptTimeout(
        orderId,
        lifecycle.zapRequestId
      )
      emit(orderId, { lifecycle: timeout.lifecycle })
      return
    }
    scheduleRescan = true
  } catch {
    scheduleRescan = shouldContinue?.() !== false
  } finally {
    receiptObservers.delete(orderId)
    if (
      scheduleRescan &&
      shouldContinue?.() !== false &&
      typeof window !== "undefined" &&
      !receiptRescanTimers.has(orderId)
    ) {
      const timer = setTimeout(() => {
        receiptRescanTimers.delete(orderId)
        void observeOrderPublicZapReceipt(
          orderId,
          buyerIdentity,
          dependencies,
          accountPubkey,
          authenticatedPubkey,
          shouldContinue,
          options
        )
      }, ZAP_RECEIPT_RESCAN_DELAY_MS)
      receiptRescanTimers.set(orderId, timer)
    }
  }
}

/**
 * Run (or retry) payment for an already-delivered order. Resolves when the flow
 * reaches a terminal state — paid (+proof attempt), manual/external required, or
 * pre-payment failure. Safe to call again after a failure: it continues the same
 * order and never republishes it.
 */
export async function runOrderPayment(
  ctx: OrderPaymentContext,
  dependencyOverrides: Partial<OrderPaymentDependencies> = {}
): Promise<OrderPaymentRuntimeState> {
  return runOrderPaymentInternal(ctx, dependencyOverrides)
}

class OrderPaymentAuthorityError extends Error {}

function preclaimPaymentContractPatch(
  lifecycle: OrderLifecycle
): Parameters<typeof patchClaimedOrderLifecyclePayment>[2] {
  return {
    paymentClaimId: undefined,
    merchantLightningAddress: lifecycle.merchantLightningAddress,
    checkoutMode: lifecycle.checkoutMode,
    publicZapSigner: lifecycle.publicZapSigner,
    publicZapFallback: lifecycle.publicZapFallback,
    zapContent: lifecycle.zapContent,
    walletPaymentAttemptId: lifecycle.walletPaymentAttemptId,
    invoiceStatus: lifecycle.invoiceStatus,
    paymentStatus: lifecycle.paymentStatus,
    proofDeliveryStatus: lifecycle.proofDeliveryStatus,
    zapReceiptStatus: lifecycle.zapReceiptStatus,
    invoice: lifecycle.invoice,
    paymentHash: lifecycle.paymentHash,
    preimage: lifecycle.preimage,
    feeMsats: lifecycle.feeMsats,
    zapRequestId: lifecycle.zapRequestId,
    zapRequestCreatedAt: lifecycle.zapRequestCreatedAt,
    zapReceiptId: lifecycle.zapReceiptId,
    zapReceiptRelayUrls: lifecycle.zapReceiptRelayUrls,
    zapLnurl: lifecycle.zapLnurl,
    zapReceiptPubkey: lifecycle.zapReceiptPubkey,
    invoiceExpiresAt: lifecycle.invoiceExpiresAt,
    zapReceiptObservationDeadline: lifecycle.zapReceiptObservationDeadline,
    phase: lifecycle.phase,
    lastError: lifecycle.lastError,
    deliveryNotice: lifecycle.deliveryNotice,
    completedAt: lifecycle.completedAt,
  }
}

function assertOrderPaymentSession(ctx: OrderPaymentContext): void {
  if (
    ctx.shouldContinue?.() === false ||
    (ctx.authenticatedPubkey && ctx.authenticatedPubkey !== ctx.buyerPubkey) ||
    (ctx.buyerIdentity?.kind === "guest_ephemeral" &&
      (ctx.buyerIdentity.pubkey !== ctx.buyerPubkey ||
        ctx.buyerIdentity.orderId !== ctx.orderId ||
        ctx.buyerIdentity.merchantPubkey !== ctx.merchantPubkey))
  ) {
    throw new OrderPaymentAuthorityError(
      "The connected account changed. Reopen the order before trying payment again."
    )
  }
}

function assertAdmittedPaymentAddress(
  status: Awaited<ReturnType<typeof checkOrderPaymentAddressUpdate>>["status"]
): void {
  switch (status) {
    case "unchanged":
    case "unavailable":
      return
    case "current_address_unusable":
      throw new OrderPaymentAuthorityError(
        "The merchant's current profile no longer has a usable Lightning address. No payment was attempted."
      )
    case "current_address_changed":
    case "updated":
      throw new OrderPaymentAuthorityError(
        "The merchant's payment address changed. Check the updated address on Orders before retrying. No payment was attempted."
      )
    case "current_profile_unheld":
      throw new OrderPaymentAuthorityError(
        "The merchant's newest profile could not be read from relays. Check the merchant's payment address on Orders before retrying. No payment was attempted."
      )
    case "not_eligible":
      throw new OrderPaymentAuthorityError(
        "This order no longer accepts payment with its saved Lightning address."
      )
  }
}

async function assertOrderPaymentProfileAdmission(
  lifecycle: OrderLifecycle,
  ctx: OrderPaymentContext,
  dependencies: OrderPaymentDependencies,
  checkAddress: OrderPaymentDependencies["checkOrderPaymentAddressUpdate"] = dependencies.checkOrderPaymentAddressUpdate
): Promise<void> {
  assertOrderPaymentSession(ctx)
  const result = await checkAddress(lifecycle, ctx)
  assertOrderPaymentSession(ctx)
  assertAdmittedPaymentAddress(result.status)
  // Include stronger observations and local-storage failure that arrived while
  // the network read was pending, before the claim clears retained invoices.
  const selected = await dependencies.loadSelectedProfileContext(
    ctx.merchantPubkey
  )
  assertOrderPaymentSession(ctx)
  assertAdmittedPaymentAddress(
    assessOrderPaymentAddress(
      selected,
      ctx.merchantPubkey,
      lifecycle.merchantLightningAddress ?? ""
    )
  )
}

/** Buyer-confirmed destination recovery; the ordinary snapshot gate stays strict. */
export async function runOrderPaymentWithUpdatedAddress(
  ctx: OrderPaymentContext,
  update: OrderPaymentAddressUpdate,
  dependencyOverrides: Partial<OrderPaymentDependencies> = {}
): Promise<OrderPaymentRuntimeState> {
  const dependencies = {
    ...defaultOrderPaymentDependencies,
    ...dependencyOverrides,
  }
  const sessionIsCurrent = () => {
    if (ctx.shouldContinue?.() === false) return false
    if (ctx.buyerIdentity?.kind === "guest_ephemeral") {
      return (
        ctx.buyerIdentity.pubkey === ctx.buyerPubkey &&
        ctx.buyerIdentity.orderId === ctx.orderId &&
        ctx.buyerIdentity.merchantPubkey === ctx.merchantPubkey
      )
    }
    return (
      !!ctx.authenticatedPubkey && ctx.authenticatedPubkey === ctx.buyerPubkey
    )
  }
  const assertSession = () => {
    if (!sessionIsCurrent()) {
      throw new Error(
        "The connected account changed. Check the merchant payment address again."
      )
    }
  }
  assertSession()
  if (isOrderPaymentRunning(ctx.orderId)) {
    throw new Error("Payment is already in progress for this order.")
  }
  paymentRecoveryTransitions.add(ctx.orderId)
  const paymentClaimId = generateId()
  let claim: OrderPaymentClaimResult
  let preclaimLifecycle: OrderLifecycle
  let remembered = false
  try {
    const lifecycle = await dependencies.getOrderLifecycle(ctx.orderId)
    assertSession()
    if (
      !lifecycle ||
      lifecycle.updatedAt !== update.expectedUpdatedAt ||
      lifecycle.orderId !== update.orderId ||
      lifecycle.merchantPubkey !== update.merchantPubkey ||
      ctx.merchantPubkey !== update.merchantPubkey ||
      ctx.merchantLud16 !== update.previousAddress ||
      lifecycle.merchantLightningAddress !== update.previousAddress ||
      lifecycle.buyerPubkey !== ctx.buyerPubkey ||
      isGuestOrderDataExpired(lifecycle)
    ) {
      throw new Error(
        "Order payment details changed. Check the merchant payment address again."
      )
    }
    preclaimLifecycle = lifecycle
    const current = await dependencies.checkOrderPaymentAddressUpdate(
      lifecycle,
      {
        ...ctx,
        shouldContinue: sessionIsCurrent,
      }
    )
    assertSession()
    if (
      current.status !== "updated" ||
      current.update.newAddress !== update.newAddress
    ) {
      throw new Error(
        "The merchant's updated payment address could not be confirmed. Check it again before retrying."
      )
    }
    remembered = dependencies.rememberOrderPaymentClaim(
      ctx.orderId,
      paymentClaimId
    )
    if (!remembered)
      throw new Error("Recoverable payment storage is unavailable.")
    claim = await dependencies.claimOrderLifecycleUpdatedAddressPayment(
      {
        orderId: ctx.orderId,
        paymentClaimId,
        buyerPubkey: ctx.buyerPubkey,
        merchantPubkey: ctx.merchantPubkey,
        merchantLightningAddress: ctx.merchantLud16,
        checkoutMode: ctx.zapMode,
        zapContent: ctx.zapContent,
        totalSats: ctx.totalSats,
        totalMsats: ctx.totalMsats,
        items: ctx.items,
        paymentTarget: ctx.paymentTarget,
      },
      update.expectedUpdatedAt,
      update.newAddress,
      () =>
        sessionIsCurrent() && ctx.shouldContinueBeforePaymentClaim?.() !== false
    )
    if (claim.status !== "claimed") {
      throw new Error(
        "Order payment state changed. Refresh before retrying with the updated address."
      )
    }
  } catch (error) {
    if (remembered)
      dependencies.clearOrderPaymentClaim(ctx.orderId, paymentClaimId)
    throw error
  } finally {
    paymentRecoveryTransitions.delete(ctx.orderId)
  }
  return runOrderPaymentInternal(ctx, dependencyOverrides, {
    paymentClaimId,
    lifecycle: claim.lifecycle,
    preclaimLifecycle: claim.preclaimLifecycle ?? preclaimLifecycle,
    assertSession,
  })
}

/** Explicitly renew an exact expired manual invoice without releasing its evidence first. */
export async function runOrderPaymentWithRenewedInvoice(
  ctx: OrderPaymentContext,
  expectedInvoice: string,
  expectedUpdatedAt: number,
  dependencyOverrides: Partial<OrderPaymentDependencies> = {}
): Promise<OrderPaymentRuntimeState> {
  const dependencies = {
    ...defaultOrderPaymentDependencies,
    ...dependencyOverrides,
  }
  const sessionIsCurrent = () => {
    if (ctx.shouldContinue?.() === false) return false
    if (ctx.buyerIdentity?.kind === "guest_ephemeral") {
      return (
        ctx.buyerIdentity.pubkey === ctx.buyerPubkey &&
        ctx.buyerIdentity.orderId === ctx.orderId &&
        ctx.buyerIdentity.merchantPubkey === ctx.merchantPubkey
      )
    }
    return (
      !!ctx.authenticatedPubkey && ctx.authenticatedPubkey === ctx.buyerPubkey
    )
  }
  const assertSession = () => {
    if (!sessionIsCurrent()) {
      throw new Error(
        "The connected account changed. Reopen the order before trying payment again."
      )
    }
  }
  assertSession()
  if (isOrderPaymentRunning(ctx.orderId)) {
    throw new Error("Payment is already in progress for this order.")
  }
  paymentRecoveryTransitions.add(ctx.orderId)
  const paymentClaimId = generateId()
  let remembered = false
  let preclaimLifecycle: OrderLifecycle
  let claim: OrderPaymentClaimResult
  try {
    const lifecycle = await dependencies.getOrderLifecycle(ctx.orderId)
    assertSession()
    if (
      !lifecycle ||
      lifecycle.updatedAt !== expectedUpdatedAt ||
      lifecycle.invoice?.toLowerCase() !== expectedInvoice.toLowerCase() ||
      lifecycle.buyerPubkey !== ctx.buyerPubkey ||
      lifecycle.merchantPubkey !== ctx.merchantPubkey ||
      lifecycle.paymentTarget?.type !== "manual" ||
      ctx.paymentTarget.type !== "manual" ||
      (lifecycle.checkoutMode !== "private_checkout" &&
        lifecycle.checkoutMode !== "external_wallet") ||
      ctx.zapMode !== "private_checkout" ||
      lifecycle.publicZapSigner !== undefined ||
      isGuestOrderDataExpired(lifecycle)
    ) {
      throw new Error("Order payment details changed. Refresh before retrying.")
    }
    preclaimLifecycle = lifecycle
    if (ctx.shouldContinueBeforePaymentClaim?.() === false) {
      throw new Error("Order payment details changed. Refresh before retrying.")
    }
    await assertOrderPaymentProfileAdmission(
      lifecycle,
      ctx,
      dependencies,
      dependencies.checkOrderPaymentAddressForRenewal
    )
    assertSession()
    if (ctx.shouldContinueBeforePaymentClaim?.() === false) {
      throw new Error("Order payment details changed. Refresh before retrying.")
    }
    remembered = dependencies.rememberOrderPaymentClaim(
      ctx.orderId,
      paymentClaimId
    )
    if (!remembered)
      throw new Error("Recoverable payment storage is unavailable.")
    claim = await dependencies.claimExpiredOrderInvoiceForRetry(
      {
        orderId: ctx.orderId,
        paymentClaimId,
        buyerPubkey: ctx.buyerPubkey,
        merchantPubkey: ctx.merchantPubkey,
        merchantLightningAddress: ctx.merchantLud16,
        checkoutMode: ctx.zapMode,
        zapContent: ctx.zapContent,
        totalSats: ctx.totalSats,
        totalMsats: ctx.totalMsats,
        items: ctx.items,
        paymentTarget: ctx.paymentTarget,
      },
      expectedInvoice,
      expectedUpdatedAt,
      () =>
        sessionIsCurrent() && ctx.shouldContinueBeforePaymentClaim?.() !== false
    )
    if (claim.status !== "claimed") {
      if (claim.status === "invoice_history_limit") {
        throw new Error(
          "This order has reached its limit for retaining expired invoices. Contact the merchant to arrange payment before retrying."
        )
      }
      throw new Error(
        claim.status === "missing"
          ? "Order payment state is unavailable."
          : "Payment state changed in another tab. Refresh before retrying."
      )
    }
  } catch (error) {
    if (remembered)
      dependencies.clearOrderPaymentClaim(ctx.orderId, paymentClaimId)
    throw error
  } finally {
    paymentRecoveryTransitions.delete(ctx.orderId)
  }
  return runOrderPaymentInternal(ctx, dependencyOverrides, {
    paymentClaimId,
    lifecycle: claim.lifecycle,
    preclaimLifecycle: claim.preclaimLifecycle ?? preclaimLifecycle,
    assertSession,
  })
}

/**
 * Pay the merchant's bound invoice with a connected wallet. The invoice is the
 * merchant's exactly; no LNURL invoice is requested. A definite failure gives
 * the invoice back to the buyer, payable again by wallet or externally.
 */
export async function runOrderMerchantInvoicePayment(
  ctx: OrderPaymentContext,
  action: MerchantInvoicePaymentAction,
  reopenEvidence?: MerchantInvoiceReopenEvidence,
  dependencyOverrides: Partial<OrderPaymentDependencies> = {}
): Promise<OrderPaymentRuntimeState> {
  const dependencies = {
    ...defaultOrderPaymentDependencies,
    ...dependencyOverrides,
  }
  assertOrderPaymentSession(ctx)
  if (isOrderPaymentRunning(ctx.orderId)) {
    throw new Error("Payment is already in progress for this order.")
  }
  if (ctx.paymentTarget.type === "manual") {
    throw new Error("Choose a connected wallet to pay this invoice.")
  }
  paymentRecoveryTransitions.add(ctx.orderId)
  const paymentClaimId = generateId()
  let remembered = false
  let claim: OrderPaymentClaimResult
  let preclaimLifecycle: OrderLifecycle
  let invoice: string
  try {
    const lifecycle = await dependencies.getOrderLifecycle(ctx.orderId)
    assertOrderPaymentSession(ctx)
    const validation = validateMerchantInvoicePaymentAction(lifecycle, action, {
      reopenEvidence,
    })
    if (!validation.ok) throw new Error(validation.reason)
    if (
      !lifecycle ||
      lifecycle.buyerPubkey !== ctx.buyerPubkey ||
      isGuestOrderDataExpired(lifecycle) ||
      !isMerchantInvoicePaymentActionBound(lifecycle, action, reopenEvidence) ||
      ctx.shouldContinueBeforePaymentClaim?.() === false
    ) {
      throw new Error("Order payment details changed. Refresh before paying.")
    }
    preclaimLifecycle = lifecycle
    invoice = validation.invoice
    remembered = dependencies.rememberOrderPaymentClaim(
      ctx.orderId,
      paymentClaimId
    )
    if (!remembered)
      throw new Error("Recoverable payment storage is unavailable.")
    claim = await dependencies.claimMerchantInvoiceWalletPayment(
      ctx.orderId,
      paymentClaimId,
      ctx.paymentTarget,
      {
        buyerPubkey: action.recipientPubkey,
        merchantPubkey: action.senderPubkey,
        totalMsats: lifecycle.totalMsats,
        invoice,
        paymentHash: validation.paymentHash,
        expiresAt: validation.expiresAt,
        ...(reopenEvidence ? { reopenEvidence } : {}),
      },
      () =>
        ctx.shouldContinue?.() !== false &&
        ctx.shouldContinueBeforePaymentClaim?.() !== false
    )
    if (claim.status !== "claimed") {
      throw new Error(
        claim.status === "missing"
          ? "Order payment state is unavailable."
          : "Payment state changed in another tab. Refresh before trying again."
      )
    }
  } catch (error) {
    if (remembered)
      dependencies.clearOrderPaymentClaim(ctx.orderId, paymentClaimId)
    throw error
  } finally {
    paymentRecoveryTransitions.delete(ctx.orderId)
  }
  return runOrderPaymentInternal(ctx, dependencyOverrides, {
    paymentClaimId,
    lifecycle: claim.lifecycle,
    preclaimLifecycle: claim.preclaimLifecycle ?? preclaimLifecycle,
    merchantInvoice: invoice,
  })
}

type PreparedOrderPaymentClaim = {
  paymentClaimId: string
  lifecycle: OrderLifecycle
  preclaimLifecycle: OrderLifecycle
  assertSession?: () => void
  /** The bound merchant invoice to pay instead of requesting one by LNURL. */
  merchantInvoice?: string
}

async function runOrderPaymentInternal(
  ctx: OrderPaymentContext,
  dependencyOverrides: Partial<OrderPaymentDependencies>,
  preparedClaim?: PreparedOrderPaymentClaim
): Promise<OrderPaymentRuntimeState> {
  const { orderId } = ctx
  const paymentClaimId = preparedClaim?.paymentClaimId ?? generateId()
  const merchantInvoice = preparedClaim?.merchantInvoice
  const dependencies = {
    ...defaultOrderPaymentDependencies,
    ...dependencyOverrides,
  }
  let clearSessionClaim = false
  let claimHeartbeat: ReturnType<typeof setInterval> | null = null
  let stopProofDeliveryHeartbeat: (() => void) | null = null
  const patchClaim = async (
    patch: Parameters<typeof patchClaimedOrderLifecyclePayment>[2],
    runtime?: Partial<OrderPaymentRuntimeState>
  ) => {
    try {
      const lifecycle = await patchClaimAndEmit(
        orderId,
        paymentClaimId,
        patch,
        runtime,
        dependencies.patchClaimedOrderLifecyclePayment
      )
      if (
        Object.prototype.hasOwnProperty.call(patch, "paymentClaimId") &&
        patch.paymentClaimId === undefined
      ) {
        clearSessionClaim = true
      }
      return lifecycle
    } catch (error) {
      if (error instanceof PaymentClaimSupersededError) {
        clearSessionClaim = true
      }
      throw error
    }
  }
  if (inFlight.has(orderId) || paymentRecoveryTransitions.has(orderId)) {
    return (
      runtimeStates.get(orderId) ?? {
        orderId,
        running: true,
        stage: null,
        error: null,
        lifecycle: null,
      }
    )
  }
  const claimInput = {
    orderId,
    paymentClaimId,
    buyerPubkey: ctx.buyerPubkey,
    merchantPubkey: ctx.merchantPubkey,
    merchantLightningAddress: ctx.merchantLud16,
    checkoutMode: ctx.zapMode,
    zapContent: ctx.zapContent,
    totalSats: ctx.totalSats,
    totalMsats: ctx.totalMsats,
    items: ctx.items,
    paymentTarget: ctx.paymentTarget,
  }
  if (
    !preparedClaim &&
    !dependencies.rememberOrderPaymentClaim(orderId, paymentClaimId)
  ) {
    const message = "Recoverable payment storage is unavailable."
    inFlight.add(orderId)
    let lifecycle: OrderLifecycle | null = null
    try {
      const failure = await dependencies.recordOrderPaymentPreparationFailure(
        claimInput,
        message
      )
      lifecycle = failure.lifecycle
    } catch {
      // The runtime error remains visible even when local persistence is down.
    } finally {
      inFlight.delete(orderId)
    }
    emit(orderId, {
      running: false,
      stage: null,
      error: message,
      lifecycle,
    })
    return runtimeStates.get(orderId)!
  }
  inFlight.add(orderId)
  let preclaimLifecycle = preparedClaim?.preclaimLifecycle ?? null

  try {
    if (!preparedClaim) {
      let snapshot: OrderLifecycle | null = null
      try {
        assertOrderPaymentSession(ctx)
        snapshot = (await dependencies.getOrderLifecycle(orderId)) ?? null
        assertOrderPaymentSession(ctx)
        const admission = dependencies.getOrderLifecyclePaymentAdmission(
          snapshot ?? undefined,
          claimInput
        )
        if (!snapshot || admission !== "admissible") {
          clearSessionClaim = true
          emit(orderId, {
            running: false,
            stage: null,
            error:
              !snapshot || admission === "missing"
                ? "Order payment state is unavailable."
                : admission === "snapshot_mismatch"
                  ? "Payment details no longer match the delivered order."
                  : "This order already has an active or completed payment state.",
            lifecycle: snapshot,
          })
          return runtimeStates.get(orderId)!
        }
        preclaimLifecycle = snapshot
        // Admission precedes the claim, which clears the previous invoice.
        await assertOrderPaymentProfileAdmission(snapshot, ctx, dependencies)
      } catch (error) {
        clearSessionClaim = true
        emit(orderId, {
          running: false,
          stage: null,
          error:
            error instanceof Error
              ? error.message
              : "Payment authority could not be checked.",
          lifecycle: snapshot,
        })
        return runtimeStates.get(orderId)!
      }
    }
    const claim: OrderPaymentClaimResult = preparedClaim
      ? { status: "claimed", lifecycle: preparedClaim.lifecycle }
      : await dependencies.claimOrderLifecyclePayment(
          claimInput,
          () =>
            ctx.shouldContinue?.() !== false &&
            ctx.shouldContinueBeforePaymentClaim?.() !== false
        )
    if (claim.status !== "claimed") {
      clearSessionClaim = true
      const message =
        claim.status === "missing"
          ? "Order payment state is unavailable."
          : claim.status === "snapshot_mismatch"
            ? "Payment details no longer match the delivered order."
            : "This order already has an active or completed payment state."
      emit(orderId, {
        running: false,
        stage: null,
        error: message,
        lifecycle: claim.lifecycle,
      })
      return runtimeStates.get(orderId)!
    }
    preclaimLifecycle = claim.preclaimLifecycle ?? preclaimLifecycle

    const lifecycle = claim.lifecycle
    claimHeartbeat = dependencies.schedulePaymentClaimHeartbeat(
      () => {
        void dependencies
          .renewOrderLifecyclePaymentClaim(orderId, paymentClaimId)
          .catch(() => dependencies.reportPaymentClaimHeartbeatError())
      },
      Math.max(1_000, Math.floor(ORDER_PAYMENT_CLAIM_LEASE_MS / 3))
    )
    ctx = {
      ...ctx,
      buyerPubkey: lifecycle.buyerPubkey,
      merchantPubkey: lifecycle.merchantPubkey,
      merchantLud16: lifecycle.merchantLightningAddress ?? null,
      zapContent: lifecycle.zapContent ?? "",
      totalSats: lifecycle.totalSats,
      totalMsats: lifecycle.totalMsats,
      items: lifecycle.items.map((item) => ({
        productAddress: item.productId,
        quantity: item.quantity,
      })),
    }
    emit(orderId, {
      running: true,
      error: null,
      stage: "requesting_invoice",
      lifecycle,
    })

    if (!ctx.merchantLud16 && !merchantInvoice) {
      await patchClaim(
        {
          paymentClaimId: undefined,
          invoiceStatus: "failed",
          paymentStatus: "failed",
          lastError: "Merchant does not have a Lightning address.",
        },
        {
          running: false,
          stage: null,
          error: "Merchant does not have a Lightning address.",
        }
      )
      return runtimeStates.get(orderId)!
    }

    const currency = "SATS"
    let paymentMoved = false
    let invoiceReceived = false
    // True from the moment the invoice is handed to the payment rail until the
    // rail returns a classified result. A throw inside that window means the
    // outcome is unknown, never that the payment failed.
    let walletOutcomeUnknown = false
    let walletSuccess: Omit<
      OrderPaymentWalletSuccessRecoveryInput,
      "proofDeliveryStatus"
    > | null = null
    let proofDeliveryOutcome: "pending" | "retry_needed" | "sent" = "pending"
    let invoiceForPayment: string | undefined
    const restoredAuthorityFailure: {
      current: {
        error: OrderPaymentAuthorityError
        lifecycle: OrderLifecycle
      } | null
    } = { current: null }
    // A merchant invoice the wallet did not pay goes back to the buyer as
    // bound: payable again with a wallet or externally.
    const merchantInvoiceReturned = (lastError: string) => ({
      paymentClaimId: undefined,
      invoiceStatus: "manual_required" as const,
      paymentStatus: "manual_required" as const,
      lastError,
    })
    const restorePreclaimPaymentContract = async (
      error: OrderPaymentAuthorityError
    ): Promise<never> => {
      if (!preclaimLifecycle) throw error
      const restored = await patchClaim(
        preclaimPaymentContractPatch(preclaimLifecycle),
        {
          running: false,
          stage: null,
          error: error.message,
        }
      )
      restoredAuthorityFailure.current = { error, lifecycle: restored }
      throw error
    }
    const assertPaymentAuthority = async () => {
      try {
        assertOrderPaymentSession(ctx)
        assertPaymentViewAuthority()
        preparedClaim?.assertSession?.()
        const fence =
          await dependencies.fenceClaimedOrderLifecyclePaymentAuthority(
            orderId,
            paymentClaimId,
            ctx.merchantPubkey
          )
        if (fence.status !== "fenced") {
          clearSessionClaim = true
          throw new PaymentClaimSupersededError(fence.lifecycle)
        }
        emit(orderId, { lifecycle: fence.lifecycle })
        assertOrderPaymentSession(ctx)
        assertPaymentViewAuthority()
        preparedClaim?.assertSession?.()
        if (invoiceForPayment) {
          const validation = validateLightningInvoiceForPayment({
            invoice: invoiceForPayment,
            expectedAmountMsats: ctx.totalMsats,
          })
          if (!validation.ok)
            throw new OrderPaymentAuthorityError(validation.reason)
        }
        // A merchant invoice is bound to the order, not to the Lightning address.
        if (!merchantInvoice)
          assertAdmittedPaymentAddress(
            assessOrderPaymentAddress(
              fence.selectedProfileContext,
              ctx.merchantPubkey,
              ctx.merchantLud16!
            )
          )
      } catch (error) {
        if (error instanceof PaymentClaimSupersededError) throw error
        const authorityError =
          error instanceof OrderPaymentAuthorityError
            ? error
            : new OrderPaymentAuthorityError(
                "Saved profile authority is unavailable. Restore local storage and check the payment address again."
              )
        await restorePreclaimPaymentContract(authorityError)
      }
    }
    const assertPaymentViewAuthority = () => {
      if (ctx.shouldContinuePaymentAuthority?.() === false) {
        throw new OrderPaymentAuthorityError(
          "This order no longer accepts a new payment attempt."
        )
      }
    }

    try {
      await assertPaymentAuthority()
      let visibility = getCheckoutZapVisibility(ctx.zapMode)
      let validatedInvoice: {
        request: Awaited<
          ReturnType<OrderPaymentDependencies["requestCheckoutLnurlInvoice"]>
        >
        validation: ReturnType<typeof validateLightningInvoiceForPayment>
      } | null = null
      if (merchantInvoice) {
        // The merchant's bound invoice is paid as is; it is never re-requested.
        const validation = validateLightningInvoiceForPayment({
          invoice: merchantInvoice,
          expectedAmountMsats: ctx.totalMsats,
        })
        if (!validation.ok) throw new Error(validation.reason)
        visibility = "private_checkout"
        validatedInvoice = {
          request: {
            invoice: merchantInvoice,
            zapRelayUrls: [],
            shouldWaitForZapReceipt: false,
          },
          validation,
        }
      } else {
        const lnurlMeta = await dependencies.fetchLnurlPayMetadata(
          ctx.merchantLud16!
        )
        await assertPaymentAuthority()
        const publicZapSigner = getOrderPublicZapSigner(ctx.zapMode)
        if (
          ctx.totalMsats < lnurlMeta.minSendable ||
          ctx.totalMsats > lnurlMeta.maxSendable
        ) {
          const formatMsats = (msats: number) =>
            ctx.formatSatsAmount && msats % 1_000 === 0
              ? ctx.formatSatsAmount(msats / 1_000)
              : `${msats} msats`
          throw new Error(
            `Order amount (${formatMsats(ctx.totalMsats)}) is outside merchant's accepted range ` +
              `(${formatMsats(lnurlMeta.minSendable)}-${formatMsats(lnurlMeta.maxSendable)}).`
          )
        }
        if (
          visibility === "public_zap" &&
          publicZapSigner !== "anon" &&
          !lnurlMeta.allowsNostr
        ) {
          throw new Error(
            "Merchant's Lightning address does not support public zaps."
          )
        }
        const providerReceiptPubkey = normalizePubkey(lnurlMeta.nostrPubkey)

        const requestInvoice = async (
          requestedVisibility: typeof visibility
        ) => {
          await patchClaim({}, { stage: "requesting_invoice" })
          await assertPaymentAuthority()
          const zapTargetAddress =
            requestedVisibility === "public_zap"
              ? recoverCheckoutZapTargetAddress({
                  productAddresses: ctx.items.map(
                    (item) => item.productAddress
                  ),
                  recipientPubkey: ctx.merchantPubkey,
                  mode: ctx.zapMode,
                  content: ctx.zapContent,
                })
              : undefined
          return dependencies.requestCheckoutLnurlInvoice(
            {
              visibility: requestedVisibility,
              lnurlCallback: lnurlMeta.callback,
              amountMsats: ctx.totalMsats,
              lnurl: lnurlMeta.lnurl,
              lnurlNostrPubkey: providerReceiptPubkey ?? undefined,
              recipientPubkey: ctx.merchantPubkey,
              zapContent: ctx.zapContent,
              zapTargetAddress,
              // Receipt relays are an explicit public payment policy: only the
              // configured zap relays. There is intentionally no ambient relay
              // pool to add to them.
              explicitRelayUrls: [],
              zapRelayUrls: config.zapRelayUrls,
            },
            {
              fetchLnurlInvoice: async (...args) => {
                await assertPaymentAuthority()
                return fetchLnurlInvoice(...args)
              },
              fetchZapInvoice: async (...args) => {
                await assertPaymentAuthority()
                return fetchZapInvoice(...args)
              },
              signZapRequest: async (
                draft: CheckoutZapRequestDraft
              ): Promise<SignedCheckoutZapRequest> => {
                await assertPaymentAuthority()
                if (publicZapSigner !== "shopper") {
                  throw new Error("Public zap signer was not selected.")
                }
                const signer = getAccountSigner()
                if (!signer) throw new Error("Signer not connected")
                const signed = await signShopperCheckoutZapRequest(
                  draft,
                  ctx.buyerPubkey,
                  signer
                )
                await assertPaymentAuthority()
                return signed
              },
            }
          )
        }
        const requestValidatedInvoice = async (
          requestedVisibility: typeof visibility
        ) => {
          const request = await requestInvoice(requestedVisibility)
          const validation = validateLightningInvoiceForPayment({
            invoice: request.invoice,
            expectedAmountMsats: ctx.totalMsats,
          })
          if (!validation.ok) throw new Error(validation.reason)
          return { request, validation }
        }

        // Persisted anonymous attempts can only create a private invoice now.
        // Existing signed receipts remain readable by the historical proof path.
        let publicZapFallback =
          visibility === "public_zap" && publicZapSigner === "anon"

        if (publicZapFallback) {
          visibility = "private_checkout"
        } else {
          try {
            validatedInvoice = await requestValidatedInvoice(visibility)
          } catch (error) {
            if (error instanceof OrderPaymentAuthorityError) throw error
            if (visibility !== "public_zap" || publicZapSigner !== "anon") {
              throw error
            }
            visibility = "private_checkout"
            publicZapFallback = true
          }
        }

        if (publicZapFallback) {
          await patchClaim({
            checkoutMode: "private_checkout",
            publicZapSigner: undefined,
            publicZapFallback: true,
            zapContent: "",
            zapReceiptStatus: "not_applicable",
            zapRequestId: undefined,
            zapRequestCreatedAt: undefined,
            zapReceiptId: undefined,
            zapReceiptRelayUrls: undefined,
            zapLnurl: undefined,
            zapReceiptPubkey: undefined,
            invoiceExpiresAt: undefined,
            zapReceiptObservationDeadline: undefined,
          })
          validatedInvoice = await requestValidatedInvoice("private_checkout")
        }
      }
      if (!validatedInvoice) {
        throw new Error("Lightning invoice request did not complete.")
      }

      const {
        invoice,
        zapRelayUrls,
        zapRequestId,
        zapRequestCreatedAt,
        expectedLnurl,
        lnurlNostrPubkey,
      } = validatedInvoice.request
      const isPublicZap = visibility === "public_zap"
      invoiceForPayment = invoice
      const invoiceValidation = validatedInvoice.validation
      const nowSeconds = Math.floor(Date.now() / 1000)
      const invoiceExpiresAt =
        invoiceValidation.metadata.expiresAt ??
        nowSeconds + DEFAULT_INVOICE_EXPIRY_SECONDS
      const zapReceiptObservationDeadline =
        (invoiceExpiresAt + ZAP_RECEIPT_EXPIRY_GRACE_SECONDS) * 1000

      await patchClaim(
        {
          invoiceStatus: "received",
          paymentStatus: "paying",
          invoice,
          zapRequestId,
          ...(isPublicZap
            ? {
                zapRequestCreatedAt,
                zapReceiptRelayUrls: zapRelayUrls,
                zapLnurl: expectedLnurl,
                zapReceiptPubkey: lnurlNostrPubkey,
                invoiceExpiresAt,
                zapReceiptObservationDeadline,
                zapReceiptStatus: "waiting" as const,
              }
            : {}),
        },
        { stage: "paying_invoice" }
      )
      invoiceReceived = true

      await patchClaim({}, { stage: "paying_invoice" })
      await assertPaymentAuthority()
      walletOutcomeUnknown = true
      const payResult = await dependencies.payCheckoutInvoice({
        invoice,
        amountMsats: ctx.totalMsats,
        walletPaymentAttemptId:
          lifecycle.walletPaymentAttemptId === lifecycle.orderId
            ? undefined
            : lifecycle.walletPaymentAttemptId,
        paymentTarget: ctx.paymentTarget,
        beforeSend: assertPaymentAuthority,
        timeoutMs: 60_000,
        appId: "market",
        metadata: {
          app: config.app.clientTag,
          action: isPublicZap ? "checkout-zap" : "private-checkout",
          amountMsats: ctx.totalMsats,
        },
      })
      walletOutcomeUnknown = false
      if (restoredAuthorityFailure.current) {
        throw restoredAuthorityFailure.current.error
      }

      if (payResult.status === "retryable_failure") {
        await patchClaim(
          merchantInvoice
            ? merchantInvoiceReturned(payResult.reason)
            : {
                paymentClaimId: undefined,
                invoiceStatus: "failed",
                paymentStatus: "failed",
                invoice,
                zapReceiptStatus: "not_applicable",
                lastError: payResult.reason,
              },
          {
            running: false,
            stage: null,
            error: payResult.reason,
          }
        )
        return runtimeStates.get(orderId)!
      }

      if (payResult.status === "manual_required") {
        await assertPaymentAuthority()
        // No automatic rail. Private invoices retain the buyer-attested report
        // flow. Public anon-zap invoices are observed by exact NIP-57 receipt
        // context instead, so the buyer never needs a manual confirmation step.
        await patchClaim(
          {
            paymentClaimId: undefined,
            invoiceStatus: "manual_required",
            paymentStatus: "manual_required",
            invoice,
            zapReceiptStatus: isPublicZap ? "waiting" : "not_applicable",
            lastError: isPublicZap ? undefined : payResult.reason,
          },
          { running: false, stage: null }
        )
        if (isPublicZap && zapRequestId) {
          const proofDeliveryBarrier = Promise.resolve().then(() =>
            ctx.beforeBackgroundProofDelivery?.()
          )
          void dependencies.observeOrderPublicZapReceipt(
            orderId,
            ctx.buyerIdentity,
            proofDeliveryDependenciesOf(dependencies),
            ctx.accountPubkey,
            ctx.authenticatedPubkey,
            ctx.shouldContinue,
            { proofDeliveryBarrier }
          )
        }
        return runtimeStates.get(orderId)!
      }

      walletSuccess = {
        invoice,
        paymentHash: payResult.paymentHash,
        preimage: payResult.preimage,
        feeMsats: payResult.feeMsats,
        zapRequestId,
      }
      paymentMoved = true
      // Failures after the wallet paid are recorded on the order; none of
      // them makes the paid order retryable.
      const unrecorded: string[] = []
      try {
        await dependencies.savePaymentAttempt({
          id: orderId,
          orderId,
          buyerPubkey: ctx.buyerPubkey,
          merchantPubkey: ctx.merchantPubkey,
          amountMsats: ctx.totalMsats,
          currency: "SATS",
          invoice,
          paymentHash: payResult.paymentHash,
          preimage: payResult.preimage,
          feeMsats: payResult.feeMsats,
          zapRequestId,
          proofDeliveryStatus: "pending",
          createdAt: Date.now(),
          updatedAt: Date.now(),
        })
      } catch (e) {
        console.warn("Failed to persist payment attempt", e)
        unrecorded.push(
          failureSentence(
            "The payment attempt could not be saved on this device",
            e
          )
        )
      }

      const proofDeliveryClaimedAt = Date.now()
      await patchClaim(
        {
          paymentStatus: "paid",
          proofDeliveryStatus: "pending",
          proofDeliveryClaimId: paymentClaimId,
          proofDeliveryClaimedAt,
          proofDeliveryClaimLeaseExpiresAt:
            proofDeliveryClaimedAt + ORDER_PROOF_DELIVERY_CLAIM_LEASE_MS,
          invoice,
          paymentHash: payResult.paymentHash,
          preimage: payResult.preimage,
          paymentEvidence: getPaymentSecretEvidence(
            invoice,
            payResult.preimage
          ),
          feeMsats: payResult.feeMsats,
          zapRequestId,
        },
        { stage: "sending_receipt" }
      )
      stopProofDeliveryHeartbeat = startProofDeliveryClaimHeartbeat(
        orderId,
        paymentClaimId,
        dependencies.renewOrderPaymentProofDeliveryClaim
      )

      const proofContent = isLightningPaymentPreimageForInvoice(
        invoice,
        payResult.preimage
      )
        ? JSON.stringify(
            buildLightningPaymentProofMessage({
              orderId,
              action: isPublicZap ? "zap" : "private_checkout",
              amount: ctx.totalSats,
              amountMsats: ctx.totalMsats,
              currency,
              invoice,
              preimage: payResult.preimage,
              paymentHash: payResult.paymentHash,
              feeMsats: payResult.feeMsats,
              ...(zapRequestId ? { zapRequestId } : {}),
              source: payResult.rail,
              proofDeliveryStatus: "pending",
              note: `Payment for order ${orderId}`,
            })
          )
        : // The wallet reported success without a usable preimage. The order
          // is paid, but the receipt carries no proof the merchant can check.
          buildProofContentJson({
            orderId,
            action: isPublicZap ? "zap" : "private_checkout",
            amountSats: ctx.totalSats,
            amountMsats: ctx.totalMsats,
            invoice,
            paymentHash: payResult.paymentHash,
            feeMsats: payResult.feeMsats,
            zapRequestId,
            source: payResult.rail,
            verificationState: "needs_merchant_verification",
            note: `Payment for order ${orderId}`,
          })
      const proofRumor = buildPaymentProofRumor({
        merchantPubkey: ctx.merchantPubkey,
        orderId,
        amountSats: ctx.totalSats,
        currency,
        content: proofContent,
      })

      let deliveryNotice: string | null = null
      let proofPublished = false
      try {
        const proofDelivery = await dependencies.publishBuyerOrderMessage(
          proofRumor,
          ctx.merchantPubkey,
          ctx.buyerIdentity ?? ctx.buyerPubkey,
          {
            signerInteraction: "background_external",
            accountPubkey: ctx.accountPubkey,
            authenticatedPubkey: ctx.authenticatedPubkey,
            shouldContinue: ctx.shouldContinue,
          }
        )
        proofPublished = true
        deliveryNotice = getDeliveryNotice(proofDelivery, "Payment proof")
      } catch (e) {
        // Payment is already durable; a failed transport only needs a retry.
        unrecorded.unshift(failureSentence("Proof delivery failed", e))
      }

      const proofDeliveryStatus = proofPublished ? "sent" : "retry_needed"
      proofDeliveryOutcome = proofDeliveryStatus
      await dependencies
        .updatePaymentAttempt(orderId, { proofDeliveryStatus })
        .catch((e) => {
          console.warn("Failed to update proof status", e)
          unrecorded.push(
            failureSentence(
              "The proof delivery status could not be saved on the payment attempt",
              e
            )
          )
        })
      const lastError = unrecorded.length ? unrecorded.join(" ") : undefined
      try {
        await patchClaim({
          paymentClaimId: undefined,
          proofDeliveryStatus,
          ...(proofPublished
            ? { deliveryNotice: deliveryNotice ?? undefined }
            : {}),
          ...(lastError ? { lastError } : {}),
        })
      } catch (error) {
        if (!(error instanceof PaymentClaimSupersededError)) throw error
        const recorded = await dependencies.recordOrderPaymentProofDelivery(
          orderId,
          proofDeliveryStatus,
          {
            ...(proofPublished
              ? { deliveryNotice: deliveryNotice ?? undefined }
              : {}),
            lastError,
          },
          paymentClaimId
        )
        emit(orderId, { lifecycle: recorded.lifecycle })
      }

      if (validatedInvoice.request.shouldWaitForZapReceipt && zapRequestId) {
        emit(orderId, { stage: "checking_receipt" })
        const proofDeliveryBarrier = Promise.resolve().then(() =>
          ctx.beforeBackgroundProofDelivery?.()
        )
        void dependencies.observeOrderPublicZapReceipt(
          orderId,
          ctx.buyerIdentity,
          proofDeliveryDependenciesOf(dependencies),
          ctx.accountPubkey,
          ctx.authenticatedPubkey,
          ctx.shouldContinue,
          { proofDeliveryBarrier }
        )
      }

      emit(orderId, { running: false, stage: null })
      return runtimeStates.get(orderId)!
    } catch (e) {
      const message = e instanceof Error ? e.message : "Payment failed"
      if (restoredAuthorityFailure.current && !paymentMoved) {
        emit(orderId, {
          running: false,
          stage: null,
          error: restoredAuthorityFailure.current.error.message,
          lifecycle: restoredAuthorityFailure.current.lifecycle,
        })
        return runtimeStates.get(orderId)!
      }
      if (e instanceof PaymentClaimSupersededError && !paymentMoved) {
        emit(orderId, {
          running: false,
          stage: null,
          error: null,
          lifecycle: e.lifecycle,
        })
        return runtimeStates.get(orderId)!
      }

      try {
        if (paymentMoved) {
          // A successful wallet result is authoritative even if browser
          // recovery already cleared the claim. Persist paid without exposing
          // another payment action; only proof delivery may need a retry.
          if (!walletSuccess) {
            throw new Error(
              "Successful wallet proof is unavailable for recovery.",
              { cause: e }
            )
          }
          const recovered =
            await dependencies.recordOrderPaymentWalletSuccessRecovery(
              orderId,
              {
                ...walletSuccess,
                proofDeliveryStatus: proofDeliveryOutcome,
                proofDeliveryClaimId: paymentClaimId,
              }
            )
          emit(orderId, {
            running: false,
            stage: null,
            lifecycle: recovered.lifecycle,
          })
          clearSessionClaim = true
        } else if (isAmbiguousCheckoutPaymentError(e) || walletOutcomeUnknown) {
          // An unclassified throw from the rail may hide a payment that went
          // through. Recording it as failed would let a retry pay a second
          // invoice, so it is held as ambiguous until the buyer checks.
          const ambiguousMessage = isAmbiguousCheckoutPaymentError(e)
            ? message
            : `${message} ${AMBIGUOUS_PAYMENT_WARNING}`
          await patchClaim(
            {
              paymentClaimId: undefined,
              ...(invoiceReceived ? {} : { invoiceStatus: "failed" as const }),
              paymentStatus: "ambiguous",
              lastError: ambiguousMessage,
            },
            { running: false, stage: null, error: ambiguousMessage }
          )
        } else {
          await patchClaim(
            merchantInvoice
              ? merchantInvoiceReturned(message)
              : {
                  paymentClaimId: undefined,
                  ...(invoiceReceived
                    ? {}
                    : { invoiceStatus: "failed" as const }),
                  paymentStatus: "failed",
                  lastError: message,
                },
            { running: false, stage: null, error: message }
          )
        }
      } catch (claimError) {
        if (!(claimError instanceof PaymentClaimSupersededError)) {
          throw claimError
        }
        emit(orderId, {
          running: false,
          stage: null,
          error: null,
          lifecycle: claimError.lifecycle,
        })
      }
      return runtimeStates.get(orderId)!
    }
  } finally {
    stopProofDeliveryHeartbeat?.()
    if (claimHeartbeat) {
      dependencies.cancelPaymentClaimHeartbeat(claimHeartbeat)
    }
    if (clearSessionClaim) {
      dependencies.clearOrderPaymentClaim(orderId, paymentClaimId)
    }
    inFlight.delete(orderId)
  }
}

/**
 * Legacy buyer-confirmed recovery from a failed anonymous public zap.
 *
 * New checkout attempts fall back automatically before any invoice reaches a
 * payment rail. This transition remains for lifecycle records that already
 * reached the older failed state. It reuses the delivered order and refuses
 * states where payment may already have moved.
 */
export async function runOrderPrivateFallback(
  ctx: OrderPaymentContext,
  dependencyOverrides: Partial<OrderPaymentDependencies> = {}
): Promise<OrderPaymentRuntimeState> {
  if (
    inFlight.has(ctx.orderId) ||
    paymentRecoveryTransitions.has(ctx.orderId)
  ) {
    throw new Error("Payment is already in progress for this order.")
  }
  const dependencies = {
    ...defaultOrderPaymentDependencies,
    ...dependencyOverrides,
  }
  const paymentClaimId = generateId()
  const claimInput = {
    orderId: ctx.orderId,
    paymentClaimId,
    buyerPubkey: ctx.buyerPubkey,
    merchantPubkey: ctx.merchantPubkey,
    merchantLightningAddress: ctx.merchantLud16,
    checkoutMode: "private_checkout" as const,
    zapContent: "",
    totalSats: ctx.totalSats,
    totalMsats: ctx.totalMsats,
    items: ctx.items,
    paymentTarget: ctx.paymentTarget,
  }
  if (!dependencies.rememberOrderPaymentClaim(ctx.orderId, paymentClaimId)) {
    const message = "Recoverable payment storage is unavailable."
    const lifecycle = await dependencies
      .getOrderLifecycle(ctx.orderId)
      .catch(() => null)
    emit(ctx.orderId, {
      running: false,
      stage: null,
      error: message,
      lifecycle,
    })
    return runtimeStates.get(ctx.orderId)!
  }

  paymentRecoveryTransitions.add(ctx.orderId)

  let claim: OrderPaymentClaimResult
  let snapshot: OrderLifecycle | null = null
  try {
    assertOrderPaymentSession(ctx)
    snapshot = (await dependencies.getOrderLifecycle(ctx.orderId)) ?? null
    if (!snapshot) {
      throw new OrderPaymentAuthorityError(
        "Order payment state is no longer available."
      )
    }
    // Every admitted legacy fallback is also an ordinary failed retry for the
    // profile check; only its subsequent atomic claim changes payment mode.
    await assertOrderPaymentProfileAdmission(snapshot, ctx, dependencies)
    claim = await dependencies.claimOrderLifecyclePrivateFallbackPayment(
      claimInput,
      () =>
        ctx.shouldContinue?.() !== false &&
        ctx.shouldContinueBeforePaymentClaim?.() !== false
    )
  } catch (error) {
    dependencies.clearOrderPaymentClaim(ctx.orderId, paymentClaimId)
    emit(ctx.orderId, {
      running: false,
      stage: null,
      error:
        error instanceof Error
          ? error.message
          : "Payment authority could not be checked.",
      lifecycle: snapshot,
    })
    return runtimeStates.get(ctx.orderId)!
  } finally {
    paymentRecoveryTransitions.delete(ctx.orderId)
  }

  if (claim.status !== "claimed") {
    dependencies.clearOrderPaymentClaim(ctx.orderId, paymentClaimId)
    const message =
      claim.status === "missing"
        ? "Order payment state is no longer available."
        : claim.status === "snapshot_mismatch"
          ? "Payment details no longer match the delivered order."
          : "A private invoice is only available after a failed anonymous zap attempt."
    emit(ctx.orderId, {
      running: false,
      stage: null,
      error: message,
      lifecycle: claim.lifecycle,
    })
    return runtimeStates.get(ctx.orderId)!
  }

  return runOrderPaymentInternal(
    {
      ...ctx,
      zapMode: "private_checkout",
      zapContent: "",
    },
    dependencyOverrides,
    {
      paymentClaimId,
      lifecycle: claim.lifecycle,
      preclaimLifecycle: claim.preclaimLifecycle ?? snapshot!,
    }
  )
}

/**
 * Re-publish the payment proof for an order whose proof delivery is
 * `retry_needed` or `failed`. Only valid after funds have moved; never re-pays.
 */
export async function resendOrderProof(
  orderId: string,
  buyerIdentity?: BuyerOrderSigningIdentity,
  accountPubkey?: string | null,
  authenticatedPubkey?: string | null,
  shouldContinue?: () => boolean,
  dependencyOverrides: Partial<OrderPaymentDependencies> = {}
): Promise<OrderPaymentRuntimeState | undefined> {
  const dependencies = {
    ...defaultOrderPaymentDependencies,
    ...dependencyOverrides,
  }
  const lifecycle = await dependencies.getOrderLifecycle(orderId)
  if (
    !lifecycle ||
    lifecycle.paymentStatus !== "paid" ||
    !lifecycle.invoice ||
    (lifecycle.proofDeliveryStatus !== "retry_needed" &&
      lifecycle.proofDeliveryStatus !== "failed")
  ) {
    return runtimeStates.get(orderId)
  }
  const proofDeliveryClaimId = generateId()
  const proofClaim = await dependencies.claimOrderPaymentProofDelivery(
    orderId,
    proofDeliveryClaimId
  )
  emit(orderId, { lifecycle: proofClaim.lifecycle })
  if (proofClaim.status !== "claimed") return runtimeStates.get(orderId)
  const locked = proofClaim.lifecycle
  const stopHeartbeat = startProofDeliveryClaimHeartbeat(
    orderId,
    proofDeliveryClaimId,
    dependencies.renewOrderPaymentProofDeliveryClaim
  )
  try {
    const content = buildLifecycleResendProofContentJson(locked)
    const proofRumor = buildPaymentProofRumor({
      merchantPubkey: locked.merchantPubkey,
      orderId,
      amountSats: locked.totalSats,
      currency: "SATS",
      content,
      createdAt:
        locked.zapRequestId && locked.zapReceiptId
          ? locked.zapRequestCreatedAt
          : undefined,
    })
    await publishAndRecordPaymentProof(
      orderId,
      locked,
      proofRumor,
      proofDeliveryClaimId,
      { buyerIdentity, accountPubkey, authenticatedPubkey, shouldContinue },
      dependencies,
      { recordsLastError: true }
    )
    return runtimeStates.get(orderId)
  } finally {
    stopHeartbeat()
  }
}

/**
 * External-wallet path (CND-120): the buyer paid an invoice in an outside wallet
 * and reports it. We can't verify a preimage, so this records a buyer-attested
 * proof (`external_invoice`) and marks payment moved. The merchant verifies.
 */
export async function submitExternalPaymentProof(
  orderId: string,
  buyerIdentity?: BuyerOrderSigningIdentity,
  merchantInvoiceAction?: MerchantInvoicePaymentAction,
  reopenEvidence?: MerchantInvoiceReopenEvidence,
  accountPubkey?: string | null,
  authenticatedPubkey?: string | null,
  shouldContinue?: () => boolean,
  // Claim authorization ends before payment becomes paid; delivery keeps its
  // separate session guard so a successful claim can publish its own proof.
  authorizeClaim?: (lifecycle: OrderLifecycle) => boolean,
  priorExpiredManualInvoice?: {
    invoice: string
    paymentHash: string
    expiresAt: number
  },
  dependencyOverrides: Partial<OrderPaymentDependencies> = {}
): Promise<OrderPaymentRuntimeState | undefined> {
  if (inFlight.has(orderId)) return runtimeStates.get(orderId)
  const dependencies = {
    ...defaultOrderPaymentDependencies,
    ...dependencyOverrides,
  }
  inFlight.add(orderId)
  let stopProofDeliveryHeartbeat: (() => void) | null = null
  try {
    if (shouldContinue?.() === false) return runtimeStates.get(orderId)
    if (
      buyerIdentity &&
      ((authenticatedPubkey && buyerIdentity.pubkey !== authenticatedPubkey) ||
        (buyerIdentity.kind === "guest_ephemeral" &&
          buyerIdentity.orderId !== orderId))
    ) {
      return runtimeStates.get(orderId)
    }
    if (merchantInvoiceAction && merchantInvoiceAction.orderId !== orderId) {
      throw new Error("The invoice does not belong to this order.")
    }
    const lifecycle = await dependencies.getOrderLifecycle(orderId)
    if (shouldContinue?.() === false) return runtimeStates.get(orderId)
    const activeReplacementValidation = lifecycle?.invoice
      ? validateLightningInvoiceForPayment({
          invoice: lifecycle.invoice,
          expectedAmountMsats: lifecycle.totalMsats,
          allowExpired: true,
        })
      : null
    const priorEvidenceMatches =
      !!priorExpiredManualInvoice &&
      !!lifecycle &&
      (!!buyerIdentity || !!authenticatedPubkey || !!accountPubkey) &&
      (!buyerIdentity || lifecycle.buyerPubkey === buyerIdentity.pubkey) &&
      (buyerIdentity?.kind !== "guest_ephemeral" ||
        lifecycle.merchantPubkey === buyerIdentity.merchantPubkey) &&
      (!authenticatedPubkey || lifecycle.buyerPubkey === authenticatedPubkey) &&
      (!accountPubkey || lifecycle.buyerPubkey === accountPubkey) &&
      (!authenticatedPubkey ||
        !accountPubkey ||
        authenticatedPubkey === accountPubkey) &&
      (lifecycle.checkoutMode === "private_checkout" ||
        lifecycle.checkoutMode === "external_wallet") &&
      lifecycle.publicZapSigner === undefined &&
      lifecycle.paymentTarget?.type === "manual" &&
      lifecycle.orderDeliveryStatus === "sent" &&
      lifecycle.phase !== "completed" &&
      lifecycle.walletPaymentAttemptId === undefined &&
      lifecycle.proofDeliveryStatus === "not_started" &&
      lifecycle.paymentClaimId === undefined &&
      lifecycle.proofDeliveryClaimId === undefined &&
      lifecycle.preimage === undefined &&
      lifecycle.feeMsats === undefined &&
      lifecycle.zapReceiptId === undefined &&
      lifecycle.zapRequestId === undefined &&
      ((lifecycle.paymentStatus === "failed" &&
        lifecycle.invoiceStatus === "failed" &&
        !lifecycle.invoice) ||
        (lifecycle.paymentStatus === "manual_required" &&
          lifecycle.invoiceStatus === "manual_required" &&
          !!lifecycle.invoice &&
          lifecycle.invoice.toLowerCase() !==
            priorExpiredManualInvoice.invoice.toLowerCase() &&
          decodeLightningInvoicePaymentHash(lifecycle.invoice) !== null &&
          (lifecycle.paymentHash === undefined ||
            decodeLightningInvoicePaymentHash(
              lifecycle.invoice
            )?.toLowerCase() === lifecycle.paymentHash.toLowerCase()) &&
          activeReplacementValidation?.ok === true &&
          (lifecycle.invoiceExpiresAt === undefined ||
            lifecycle.invoiceExpiresAt ===
              activeReplacementValidation.metadata.expiresAt))) &&
      (lifecycle.priorExpiredManualInvoices ?? []).some(
        (entry) =>
          entry.invoice.toLowerCase() ===
            priorExpiredManualInvoice.invoice.toLowerCase() &&
          entry.paymentHash.toLowerCase() ===
            priorExpiredManualInvoice.paymentHash.toLowerCase() &&
          entry.expiresAt === priorExpiredManualInvoice.expiresAt
      )
    const merchantInvoiceValidation = merchantInvoiceAction
      ? validateMerchantInvoicePaymentAction(lifecycle, merchantInvoiceAction, {
          allowExpired: true,
          reopenEvidence,
        })
      : null
    if (merchantInvoiceValidation && !merchantInvoiceValidation.ok) {
      throw new Error(merchantInvoiceValidation.reason)
    }
    if (
      !merchantInvoiceAction &&
      !canSubmitExternalPaymentReport(lifecycle) &&
      !priorEvidenceMatches
    ) {
      return runtimeStates.get(orderId)
    }

    const proofDeliveryClaimId = generateId()
    const proofClaim = await dependencies.claimExternalOrderPaymentProof(
      orderId,
      proofDeliveryClaimId,
      {
        authorizeClaim: (current) => {
          if (shouldContinue?.() === false) return false
          if (priorExpiredManualInvoice) {
            const exactPriorEvidence = (
              current.priorExpiredManualInvoices ?? []
            ).some(
              (entry) =>
                entry.invoice.toLowerCase() ===
                  priorExpiredManualInvoice.invoice.toLowerCase() &&
                entry.paymentHash.toLowerCase() ===
                  priorExpiredManualInvoice.paymentHash.toLowerCase()
            )
            if (
              (current.invoice
                ? current.invoice.toLowerCase() ===
                  priorExpiredManualInvoice.invoice.toLowerCase()
                : false) ||
              current.buyerPubkey !== lifecycle?.buyerPubkey ||
              current.merchantPubkey !== lifecycle?.merchantPubkey ||
              !exactPriorEvidence
            ) {
              return false
            }
          }
          return authorizeClaim?.(current) ?? true
        },
        ...(priorExpiredManualInvoice
          ? { priorExpiredManualInvoice: { ...priorExpiredManualInvoice } }
          : {}),
        ...(merchantInvoiceAction && merchantInvoiceValidation?.ok && lifecycle
          ? {
              merchantInvoice: {
                buyerPubkey: merchantInvoiceAction.recipientPubkey,
                merchantPubkey: merchantInvoiceAction.senderPubkey,
                totalMsats: lifecycle.totalMsats,
                invoice: merchantInvoiceValidation.invoice,
                paymentHash: merchantInvoiceValidation.paymentHash,
                expiresAt: merchantInvoiceValidation.expiresAt,
                ...(reopenEvidence ? { reopenEvidence } : {}),
              },
            }
          : {}),
      }
    )
    emit(orderId, { lifecycle: proofClaim.lifecycle })
    if (proofClaim.status !== "claimed") {
      if (priorExpiredManualInvoice) {
        throw new Error(
          "Payment state changed. Refresh before reporting this invoice."
        )
      }
      return runtimeStates.get(orderId)
    }
    const locked = proofClaim.lifecycle
    stopProofDeliveryHeartbeat = startProofDeliveryClaimHeartbeat(
      orderId,
      proofDeliveryClaimId,
      dependencies.renewOrderPaymentProofDeliveryClaim
    )
    try {
      await dependencies.savePaymentAttempt({
        id: orderId,
        orderId,
        buyerPubkey: locked.buyerPubkey,
        merchantPubkey: locked.merchantPubkey,
        amountMsats: locked.totalMsats,
        currency: "SATS",
        invoice: locked.invoice!,
        proofDeliveryStatus: "pending",
        createdAt: locked.createdAt,
        updatedAt: Date.now(),
      })
    } catch {
      // Lifecycle persistence remains authoritative for this local flow.
    }

    const content = buildLifecyclePaymentProofContentJson(locked, {
      action: "external_invoice",
      source: "external",
      verificationState: "needs_merchant_verification",
      note: `External wallet payment for order ${orderId}`,
    })
    const proofRumor = buildPaymentProofRumor({
      merchantPubkey: locked.merchantPubkey,
      orderId,
      amountSats: locked.totalSats,
      currency: "SATS",
      content,
    })
    await publishAndRecordPaymentProof(
      orderId,
      locked,
      proofRumor,
      proofDeliveryClaimId,
      { buyerIdentity, accountPubkey, authenticatedPubkey, shouldContinue },
      dependencies,
      { recordsLastError: true }
    )
    return runtimeStates.get(orderId)
  } finally {
    stopProofDeliveryHeartbeat?.()
    inFlight.delete(orderId)
  }
}
