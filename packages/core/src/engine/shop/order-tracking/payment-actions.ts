// Buyer order payment actions: retry, renew, address update, private
// fallback, merchant invoice use and wallet payment, external and
// earlier-invoice reports, and receipt resend. The caller passes the order as
// rendered (`BuyerOrderScope`) and the payment choice (`BuyerPaymentChoice`);
// fences and screen updates arrive as callbacks.
import {
  getOrderLifecycle,
  replaceOrderPaymentTarget,
} from "../../../platform-web/storage-dexie/order-lifecycle"
import type {
  OrderLifecycle,
  OrderPaymentTarget,
} from "../../../protocol/checkout/model"
import {
  CURRENT_PROFILE_UNHELD_MESSAGE,
  SAVED_ADDRESS_NOT_ELIGIBLE_MESSAGE,
  type OrderPaymentAddressUpdate,
} from "../../../protocol/checkout/order-payment-address"
import {
  canClaimPriorExpiredInvoiceReport,
  getRetryZapMode,
  isGeneralPaymentRetryEligible,
  isPriorExpiredInvoiceReportable,
  isRenewableInvoiceUnchanged,
  type BuyerOrderActionFlags,
} from "../../../protocol/orders/buyer-order-actions"
import {
  canClaimManualInvoiceReport,
  type OrderViewModel,
} from "../../../protocol/orders/order-view"
import type {
  discardUnsentOrder,
  retryOrderRelayDelivery,
} from "../../runtime/order-relay-delivery"
import type { GuestOrderSigningIdentity } from "../guest-order-identity"
import { checkOrderPaymentAddressUpdate } from "../order-payment-address"
import { runOrderRetryPayment } from "../order-payment-retry"
import {
  prepareMerchantInvoicePaymentAction,
  resendOrderProof,
  runOrderMerchantInvoicePayment,
  runOrderPaymentWithRenewedInvoice,
  runOrderPrivateFallback,
  submitExternalPaymentProof,
  validateMerchantInvoicePaymentAction,
  type OrderPaymentContext,
  type OrderPaymentDependencies,
} from "../order-payment-service"

export type BuyerOrderActionDependencies = Partial<OrderPaymentDependencies> & {
  retryOrderRelayDelivery?: typeof retryOrderRelayDelivery
  discardUnsentOrder?: typeof discardUnsentOrder
}

/** One buyer order as the screen rendered it, with its fences and screen updates. */
export interface BuyerOrderScope {
  orderId: string
  merchantPubkey: string
  buyerPubkey: string
  guestIdentity: GuestOrderSigningIdentity | null
  authenticatedPubkey: string | null
  lifecycle: OrderLifecycle | undefined
  view: OrderViewModel
  flags: BuyerOrderActionFlags
  actionsReady: boolean
  signerReady: boolean
  /** Render-time auth generation compared with live auth (guest or account). */
  shouldContinueBuyerSession: () => boolean
  shouldContinueAccountRead: () => boolean
  isViewMounted: () => boolean
  /** The latest committed view; guards re-read it after each await. */
  getCurrentView: () => OrderViewModel
  refreshLifecycles: () => Promise<void>
  setNotice: (message: string | null) => void
  requestAddressUpdate: (update: OrderPaymentAddressUpdate) => void
  deps?: BuyerOrderActionDependencies
}

/** The payment target the buyer chose and what the device can pay it with. */
export interface BuyerPaymentChoice {
  retryTarget: OrderPaymentTarget | null
  storedTarget: OrderPaymentTarget | null
  hasPaymentWallet: boolean
  canTryNwc: boolean
  weblnAvailable: boolean
  formatSats: (sats: number) => string
}

type MerchantInvoiceUseCheck =
  { ok: true; clearError: boolean } | { ok: false; reason: string }

/** `merchantInvoice`: only a ready wallet will do, and no Lightning address is needed. */
export function buildBuyerOrderPaymentContext(
  scope: BuyerOrderScope,
  choice: BuyerPaymentChoice,
  merchantInvoice = false
): OrderPaymentContext | null {
  if (!scope.actionsReady) return null
  const lc = scope.lifecycle
  if (!lc) return null
  if (!lc.merchantLightningAddress && !merchantInvoice) return null
  const paymentTarget =
    choice.retryTarget?.type === "wallet" &&
    choice.hasPaymentWallet &&
    choice.canTryNwc
      ? choice.retryTarget
      : choice.retryTarget?.type === "webln" && choice.weblnAvailable
        ? choice.retryTarget
        : choice.retryTarget?.type === "manual" && !merchantInvoice
          ? choice.retryTarget
          : null
  if (!paymentTarget) return null
  return {
    orderId: scope.orderId,
    buyerPubkey: scope.buyerPubkey,
    accountPubkey: scope.authenticatedPubkey,
    authenticatedPubkey: scope.authenticatedPubkey,
    shouldContinue: scope.shouldContinueBuyerSession,
    shouldContinuePaymentAuthority: () =>
      scope.isViewMounted() &&
      isGeneralPaymentRetryEligible(scope.getCurrentView(), scope.orderId),
    buyerIdentity: scope.guestIdentity ?? undefined,
    merchantPubkey: scope.merchantPubkey,
    merchantLud16: lc.merchantLightningAddress ?? null,
    zapMode: getRetryZapMode(lc),
    zapContent: lc.zapContent ?? "",
    totalSats: lc.totalSats,
    totalMsats: lc.totalMsats,
    items: lc.items.map((item) => ({
      productAddress: item.productId,
      quantity: item.quantity,
    })),
    paymentTarget,
    formatSatsAmount: choice.formatSats,
  }
}

async function persistTargetAndBuildServiceCtx(
  scope: BuyerOrderScope,
  choice: BuyerPaymentChoice
): Promise<OrderPaymentContext> {
  if (!choice.storedTarget) {
    throw new Error("Choose how to pay before trying again.")
  }
  assertGeneralPaymentRetryEligible(scope)
  const replacement = await replaceOrderPaymentTarget(
    scope.orderId,
    choice.storedTarget,
    () =>
      scope.isViewMounted() &&
      isGeneralPaymentRetryEligible(scope.getCurrentView(), scope.orderId) &&
      scope.shouldContinueAccountRead()
  )
  if (replacement.status !== "updated") {
    if (
      !scope.isViewMounted() ||
      !isGeneralPaymentRetryEligible(scope.getCurrentView(), scope.orderId) ||
      !scope.shouldContinueAccountRead()
    ) {
      throw new Error(
        "This order or account no longer has authority to change the payment target."
      )
    }
    throw new Error(
      replacement.status === "missing"
        ? "Order payment state is unavailable."
        : "Payment state changed in another tab. Refresh before trying again."
    )
  }
  const ctx = buildBuyerOrderPaymentContext(scope, choice)
  if (!ctx) {
    throw new Error(
      "The selected payment target is unavailable. Choose another option."
    )
  }
  return ctx
}

export async function retryBuyerOrderPayment(
  scope: BuyerOrderScope,
  choice: BuyerPaymentChoice
): Promise<void> {
  assertGeneralPaymentRetryEligible(scope)
  const ctx = await persistTargetAndBuildServiceCtx(scope, choice)
  const lifecycle = await getOrderLifecycle(scope.orderId)
  assertGeneralPaymentRetryEligible(scope)
  if (
    lifecycle &&
    scope.view.phase !== "cancelled" &&
    scope.view.phase !== "completed" &&
    !scope.view.merchantInvoiceAction
  ) {
    const check = await (
      scope.deps?.checkOrderPaymentAddressUpdate ??
      checkOrderPaymentAddressUpdate
    )(lifecycle, ctx)
    if (check.status === "updated") {
      scope.requestAddressUpdate(check.update)
      return
    }
    if (check.status === "current_address_unusable") {
      throw new Error(
        "The merchant's current profile no longer has a usable Lightning address. No invoice was requested."
      )
    }
    if (check.status === "current_address_changed") {
      throw new Error(
        "The merchant's payment address changed. This order cannot safely switch addresses. Contact the merchant before retrying. No invoice was requested."
      )
    }
    // Refused by the payment service too, before any wallet call; said here,
    // as the service's own refusal does not reach the screen (Devin, #77).
    if (check.status === "current_profile_unheld") {
      throw new Error(CURRENT_PROFILE_UNHELD_MESSAGE)
    }
    if (check.status === "not_eligible") {
      throw new Error(SAVED_ADDRESS_NOT_ELIGIBLE_MESSAGE)
    }
    if (check.status === "unavailable") {
      scope.setNotice(
        "We couldn't check for an updated merchant address. This retry uses the saved address."
      )
    }
  }
  await runRetryPayment(scope, ctx)
  // The completed attempt's saved result supersedes the address-check notice.
  scope.setNotice(null)
}

export async function renewExpiredBuyerInvoice(
  scope: BuyerOrderScope,
  choice: BuyerPaymentChoice
): Promise<void> {
  assertGeneralPaymentRetryEligible(scope)
  if (!scope.view.invoice) {
    throw new Error("The expired invoice is no longer available.")
  }
  const expectedInvoice = scope.view.invoice
  const ctx = buildBuyerOrderPaymentContext(scope, choice)
  if (
    !ctx ||
    ctx.paymentTarget.type !== "manual" ||
    choice.retryTarget?.type !== "manual"
  ) {
    throw new Error("Choose manual payment to renew this invoice.")
  }
  const lifecycle = await getOrderLifecycle(scope.orderId)
  if (
    !lifecycle ||
    !isRenewableInvoiceUnchanged({
      lifecycle,
      expectedInvoice,
      retryTargetType: choice.retryTarget.type,
      zapMode: ctx.zapMode,
      current: scope.getCurrentView(),
    })
  ) {
    throw new Error("Order payment details changed. Refresh before retrying.")
  }
  const shouldContinueView = () =>
    scope.isViewMounted() &&
    scope.getCurrentView().orderId === scope.orderId &&
    scope.getCurrentView().invoice?.toLowerCase() ===
      expectedInvoice.toLowerCase() &&
    isGeneralPaymentRetryEligible(scope.getCurrentView(), scope.orderId)
  await runOrderPaymentWithRenewedInvoice(
    {
      ...ctx,
      shouldContinueBeforePaymentClaim: shouldContinueView,
      shouldContinue: scope.shouldContinueBuyerSession,
    },
    expectedInvoice,
    lifecycle.updatedAt,
    scope.deps
  )
}

async function runRetryPayment(
  scope: BuyerOrderScope,
  ctx: OrderPaymentContext,
  update?: OrderPaymentAddressUpdate
): Promise<void> {
  await runOrderRetryPayment(
    {
      ...ctx,
      shouldContinueBeforePaymentClaim: () =>
        isGeneralPaymentRetryEligible(scope.getCurrentView(), scope.orderId),
    },
    update,
    scope.deps
  )
}

/** Retry with the merchant's updated address the buyer confirmed; the caller clears `pending` after. */
export async function confirmBuyerPaymentAddressUpdate(
  scope: BuyerOrderScope,
  choice: BuyerPaymentChoice,
  pending: OrderPaymentAddressUpdate | null
): Promise<void> {
  if (!pending) return
  assertGeneralPaymentRetryEligible(scope)
  if (
    scope.view.phase === "cancelled" ||
    scope.view.phase === "completed" ||
    scope.view.merchantInvoiceAction
  ) {
    throw new Error("This order no longer accepts an updated payment address.")
  }
  const ctx = buildBuyerOrderPaymentContext(scope, choice)
  if (!ctx) {
    throw new Error("Payment details are unavailable. Refresh before retrying.")
  }
  await runRetryPayment(scope, ctx, pending)
}

/** Replace a failed anonymous zap with a private invoice; the caller closes its dialog after. */
export async function continueBuyerPrivateFallback(
  scope: BuyerOrderScope,
  choice: BuyerPaymentChoice
): Promise<void> {
  assertGeneralPaymentRetryEligible(scope)
  const ctx = await persistTargetAndBuildServiceCtx(scope, choice)
  assertGeneralPaymentRetryEligible(scope)
  await runOrderPrivateFallback(
    {
      ...ctx,
      shouldContinueBeforePaymentClaim: () =>
        isGeneralPaymentRetryEligible(scope.getCurrentView(), scope.orderId),
    },
    scope.deps
  )
}

function assertGeneralPaymentRetryEligible(scope: BuyerOrderScope): void {
  if (!isGeneralPaymentRetryEligible(scope.getCurrentView(), scope.orderId)) {
    throw new Error("This order no longer accepts a new payment attempt.")
  }
}

/** Gate run before a merchant invoice is shown to or used by a wallet. */
export function checkMerchantInvoiceUse(
  scope: BuyerOrderScope
): MerchantInvoiceUseCheck {
  if (
    scope.flags.manualInvoiceAccess === "report_only" ||
    scope.flags.manualInvoiceAccess === "receipt_only" ||
    scope.flags.manualInvoiceAccess === "closed"
  ) {
    return { ok: false, reason: "This order no longer accepts payment." }
  }
  const action = scope.view.merchantInvoiceAction
  if (!action) return { ok: true, clearError: false }
  const validation = validateMerchantInvoicePaymentAction(
    scope.lifecycle,
    action,
    { reopenEvidence: scope.flags.merchantInvoiceReopenEvidence }
  )
  if (!validation.ok) {
    return { ok: false, reason: validation.reason }
  }

  return { ok: true, clearError: true }
}

/** Pay the merchant's invoice with the chosen connected wallet, beside the external options. */
export async function payBuyerMerchantInvoice(
  scope: BuyerOrderScope,
  choice: BuyerPaymentChoice
): Promise<void> {
  const action = scope.view.merchantInvoiceAction
  if (!scope.flags.showMerchantInvoiceWalletPay || action?.status !== "payable")
    throw new Error("This merchant invoice is no longer payable.")
  const check = checkMerchantInvoiceUse(scope)
  if (!check.ok) throw new Error(check.reason)
  assertGeneralPaymentRetryEligible(scope)
  const ctx = buildBuyerOrderPaymentContext(scope, choice, true)
  if (!ctx) throw new Error("Choose a connected wallet that is ready to pay.")
  const state = await runOrderMerchantInvoicePayment(
    {
      ...ctx,
      shouldContinueBeforePaymentClaim: () =>
        isGeneralPaymentRetryEligible(scope.getCurrentView(), scope.orderId),
    },
    action,
    scope.flags.merchantInvoiceReopenEvidence,
    scope.deps
  )
  if (state.error) throw new Error(state.error)
}

export async function prepareBuyerMerchantInvoice(
  scope: BuyerOrderScope
): Promise<void> {
  if (!scope.shouldContinueAccountRead()) {
    throw new Error("Your account changed. Reopen the order to continue.")
  }
  const action = scope.view.merchantInvoiceAction
  if (!action || action.status !== "payable") {
    throw new Error("This merchant invoice is no longer payable.")
  }
  await prepareMerchantInvoicePaymentAction(
    action,
    scope.flags.merchantInvoiceReopenEvidence
  )
}

export async function reportBuyerExternalPayment(
  scope: BuyerOrderScope
): Promise<void> {
  if (scope.flags.manualInvoiceAccess === "closed") {
    throw new Error("The merchant already confirmed this payment.")
  }
  const action = scope.view.merchantInvoiceAction
  const unboundPaidInvoice =
    action?.status === "blocked" && action.canReport ? action : undefined
  await submitExternalPaymentProof(
    scope.orderId,
    scope.guestIdentity ?? undefined,
    unboundPaidInvoice,
    scope.flags.merchantInvoiceReopenEvidence,
    scope.authenticatedPubkey ?? null,
    scope.authenticatedPubkey ?? null,
    scope.shouldContinueBuyerSession,
    (lifecycle) =>
      scope.shouldContinueAccountRead() &&
      canClaimManualInvoiceReport(
        scope.view,
        scope.getCurrentView(),
        lifecycle,
        scope.buyerPubkey
      )
  )
}

/** Report payment for the earlier expired invoice the buyer chose (`prior`). */
export async function reportPriorExpiredBuyerInvoice(
  scope: BuyerOrderScope,
  prior: OrderViewModel["priorExpiredManualInvoices"][number] | undefined
): Promise<void> {
  if (!isPriorExpiredInvoiceReportable(scope.view, scope.lifecycle, prior))
    throw new Error("The previous invoice is no longer reportable.")
  await submitExternalPaymentProof(
    scope.orderId,
    scope.guestIdentity ?? undefined,
    undefined,
    undefined,
    scope.authenticatedPubkey ?? null,
    scope.authenticatedPubkey ?? null,
    scope.shouldContinueBuyerSession,
    (lifecycle) =>
      canClaimPriorExpiredInvoiceReport({
        orderId: scope.orderId,
        merchantPubkey: scope.view.merchantPubkey,
        buyerPubkey: scope.buyerPubkey,
        current: scope.getCurrentView(),
        lifecycle,
        prior,
      }),
    {
      invoice: prior.invoice,
      paymentHash: prior.paymentHash,
      expiresAt: prior.expiresAt,
    }
  )
}

export async function resendBuyerOrderProof(
  scope: BuyerOrderScope
): Promise<void> {
  await resendOrderProof(
    scope.orderId,
    scope.guestIdentity ?? undefined,
    scope.authenticatedPubkey ?? null,
    scope.authenticatedPubkey ?? null,
    scope.shouldContinueBuyerSession,
    scope.deps
  )
}
