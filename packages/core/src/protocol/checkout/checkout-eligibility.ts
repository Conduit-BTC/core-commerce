// Which checkout flows the buyer can use right now: shipping coverage,
// address validity, the pay-now and invoice eligibility with their reasons,
// and whether an armed zap out must still wait. Pure; the statements are the
// checkout screen's, in their order, over the values it rendered.
import type { CartItem, CartPublicZapPolicy } from "../cart/cart-model"
import type { MerchantLnurlPreflight } from "../cart/cart-readiness"
import { getCartShippingDestinationEligibility } from "../shipping/cart-shipping-options"
import {
  buildShippingAddress,
  computeAddressValidity,
  type CheckoutForm,
} from "./checkout-form"
import {
  getLnurlReadyForCheckoutPayment,
  isCheckoutPublicZapMode,
  type CheckoutPricingIntent,
  type CheckoutShippingCostSummary,
  type CheckoutZapMode,
  type CheckoutZapVisibility,
} from "./checkout-payment"
import {
  getFastCheckoutUnavailableReasons,
  getInvoiceCheckoutUnavailableReasons,
  getShippingCheckoutState,
  isFastCheckoutEligible,
  isFastCheckoutInputPending,
  isLowStockOrderFirst,
  type ShippingCheckoutState,
} from "./checkout-validation"
import type { MerchantPaymentProfileState } from "./merchant-payment-readiness"
import type { CheckoutPaymentTarget } from "./payment-rails"
import type { WalletPaymentConstraint } from "./wallet-readiness"

export type CheckoutPricingRefreshState =
  "ready" | "refreshing" | "stale_retryable" | "unavailable"

/** What the checkout screen rendered that decides which flows it offers. */
interface CheckoutEligibilityInput {
  form: CheckoutForm
  checkoutItems: CartItem[]
  shippingOptionsIsFetching: boolean
  physicalItemsMissingShippingZone: boolean
  shippingOptionsAvailable: boolean
  paymentPathEnabled: boolean
  /** The saved wallet the buyer picked, if it still exists. */
  selectedWallet: { providerId: string } | null
  /** That wallet's connection as checkout sees it. */
  wallet: { connection: unknown; status: string }
  walletPaymentConstraint: WalletPaymentConstraint | null
  wallets: { loading: boolean }
  selectedPaymentTarget: CheckoutPaymentTarget
  selectedPaymentTargetIsStale: boolean
  weblnAvailable: boolean
  selectedZapMode: CheckoutZapMode
  zapVisibility: CheckoutZapVisibility
  lnurlPayAvailable: boolean
  lnurlAllowsNostr: boolean
  lnurlPayMetadata: MerchantLnurlPreflight["metadata"]
  publicZapPolicy: CartPublicZapPolicy
  pricingPreview: CheckoutPricingIntent
  pricingPreviewIsStale: boolean
  merchantLud16: string | undefined
  merchantTrust: { profileEvidenceState: MerchantPaymentProfileState }
  checkoutShippingCost: CheckoutShippingCostSummary
  payNowOffered: boolean
  /**
   * The shop's `inventory.lowStockBuffer`, or 0 when order first is not
   * offered (paying at checkout then stays as it is). Default 0.
   */
  lowStockBuffer?: number
  /**
   * The checkout items with the freshest stock checkout has read (a
   * refreshed listing's count, else the cart's), for the low-stock rule.
   * Default: `checkoutItems`.
   */
  lowStockItems?: readonly Pick<
    CartItem,
    "merchantPubkey" | "productId" | "quantity" | "stock"
  >[]
}

export type CheckoutEligibility = ReturnType<typeof deriveCheckoutEligibility>

export function deriveCheckoutEligibility(input: CheckoutEligibilityInput) {
  const {
    form,
    checkoutItems,
    shippingOptionsIsFetching,
    physicalItemsMissingShippingZone,
    shippingOptionsAvailable,
    paymentPathEnabled,
    selectedWallet,
    wallet,
    walletPaymentConstraint,
    wallets,
    selectedPaymentTarget,
    selectedPaymentTargetIsStale,
    weblnAvailable,
    selectedZapMode,
    zapVisibility,
    lnurlPayAvailable,
    lnurlAllowsNostr,
    lnurlPayMetadata,
    publicZapPolicy,
    pricingPreview,
    pricingPreviewIsStale,
    merchantLud16,
    merchantTrust,
    checkoutShippingCost,
    payNowOffered,
    lowStockBuffer = 0,
    lowStockItems = checkoutItems,
  } = input
  const { shipping, isShippingCheckout, isGuestCheckout } = form
  const destinationEligibility = !isShippingCheckout
    ? ({ eligible: true } as const)
    : getCartShippingDestinationEligibility(
        {
          country: shipping.country,
          subdivision: shipping.state,
          postalCode: shipping.postalCode,
        },
        checkoutItems
      )

  const shippingCheckoutState: ShippingCheckoutState = getShippingCheckoutState(
    {
      isAllDigital: !isShippingCheckout,
      shippingLookupPending: shippingOptionsIsFetching,
      physicalItemsMissingShippingZone,
      shippingOptionsAvailable,
      destinationEligibility,
    }
  )

  const shippingEligibleForFastCheckout =
    shippingCheckoutState === "not_required" ||
    shippingCheckoutState === "allowed"

  // Merchant shipping-zone coverage recorded on the order lifecycle. Distinct
  // from buyer-input address validity (CND-127); `null` eligibility is unknown.
  const currentAddressValidity = computeAddressValidity(
    form,
    buildShippingAddress(form)
  )
  const canTrySelectedNwcWallet =
    paymentPathEnabled &&
    selectedWallet?.providerId === "nwc" &&
    !!wallet.connection &&
    wallet.status === "pay-capable" &&
    !walletPaymentConstraint
  const canAttemptLightningPayment =
    paymentPathEnabled &&
    !wallets.loading &&
    !isGuestCheckout &&
    !selectedPaymentTargetIsStale &&
    (selectedPaymentTarget.type === "wallet"
      ? canTrySelectedNwcWallet
      : selectedPaymentTarget.type === "webln"
        ? weblnAvailable
        : false)
  const requiresPublicZap = isCheckoutPublicZapMode(selectedZapMode)
  const lnurlReadyForSelectedPayment =
    getLnurlReadyForCheckoutPayment({
      visibility: zapVisibility,
      lnurlPayAvailable,
      lnurlAllowsNostr,
    }) &&
    (!requiresPublicZap || publicZapPolicy.publicZapsAllowed)
  const lnurlAmountReady =
    pricingPreview.status === "ok" &&
    !!lnurlPayMetadata &&
    pricingPreview.totalMsats >= lnurlPayMetadata.minSendable &&
    pricingPreview.totalMsats <= lnurlPayMetadata.maxSendable
  const fastEligibilityInput = {
    walletPayCapable: !isGuestCheckout && canAttemptLightningPayment,
    merchantLud16,
    merchantProfileLoading: merchantTrust.profileEvidenceState === "loading",
    merchantProfileUnavailable:
      merchantTrust.profileEvidenceState === "unavailable",
    lnurlAllowsNostr: lnurlReadyForSelectedPayment,
    lnurlAmountWithinRange: lnurlAmountReady,
    requiresNostrZap: requiresPublicZap,
    pricingReady: paymentPathEnabled,
    shippingEligible: shippingEligibleForFastCheckout,
    shippingState: shippingCheckoutState,
    shippingPriced: checkoutShippingCost.status !== "manual",
    addressValidForDirectPayment: currentAddressValidity.canDirectPay,
    lowStockOrderFirst: isLowStockOrderFirst(lowStockItems, lowStockBuffer),
  }
  // Paying at checkout is one of the two flows. When the app does not offer
  // it (`payNowOffered` false) none of the eligibility values below is ever
  // true, so no pay-now control is rendered and an armed zap out is declined.
  const fastEligible =
    payNowOffered &&
    paymentPathEnabled &&
    isFastCheckoutEligible(fastEligibilityInput)
  const usesManualInvoice =
    isGuestCheckout || selectedPaymentTarget.type === "manual"
  const getSelectedPaymentUnavailableReasons = usesManualInvoice
    ? getInvoiceCheckoutUnavailableReasons
    : getFastCheckoutUnavailableReasons
  const fastUnavailableReasons =
    getSelectedPaymentUnavailableReasons(fastEligibilityInput)
  const firstFastUnavailableReason = fastUnavailableReasons[0]
  // The manual invoice target would be accepted if chosen: the merchant side
  // of paying at checkout is ready, whatever the selected wallet can do.
  const manualInvoiceAvailable =
    payNowOffered &&
    paymentPathEnabled &&
    !wallets.loading &&
    getInvoiceCheckoutUnavailableReasons(fastEligibilityInput).length === 0
  const manualInvoiceEligible = usesManualInvoice && manualInvoiceAvailable
  // A selected saved wallet that cannot pay this order hides the pay-now
  // surface and the reason on it, so the screen shows this beside the
  // payment target instead (known issues batch 22).
  const selectedWalletConstraint =
    !isGuestCheckout &&
    selectedPaymentTarget.type === "wallet" &&
    selectedWallet
      ? walletPaymentConstraint
      : null
  const directCheckoutEligible = fastEligible || manualInvoiceEligible
  const fastUnavailableReasonsWithoutPricing =
    getSelectedPaymentUnavailableReasons({
      ...fastEligibilityInput,
      pricingReady: true,
    })
  const pricingOnlyFastCheckoutBlocker =
    payNowOffered &&
    pricingPreviewIsStale &&
    fastUnavailableReasonsWithoutPricing.length === 0
  const showFastCheckoutSurface =
    directCheckoutEligible || pricingOnlyFastCheckoutBlocker
  return {
    destinationEligibility,
    shippingCheckoutState,
    shippingEligibleForFastCheckout,
    currentAddressValidity,
    canTrySelectedNwcWallet,
    canAttemptLightningPayment,
    requiresPublicZap,
    lnurlReadyForSelectedPayment,
    lnurlAmountReady,
    fastEligibilityInput,
    fastEligible,
    usesManualInvoice,
    fastUnavailableReasons,
    firstFastUnavailableReason,
    manualInvoiceAvailable,
    manualInvoiceEligible,
    selectedWalletConstraint,
    directCheckoutEligible,
    fastUnavailableReasonsWithoutPricing,
    pricingOnlyFastCheckoutBlocker,
    showFastCheckoutSurface,
  }
}

/** What the checkout screen rendered that decides whether an armed zap out waits. */
interface CheckoutAutoZapInput {
  authPending: boolean
  wallets: { loading: boolean }
  wallet: { status: string }
  merchantTrust: { profileEvidenceState: MerchantPaymentProfileState }
  lnurlProbing: boolean
  isGuestCheckout: boolean
  lnurlPayAvailable: boolean
  lnurlAllowsNostr: boolean
  selectedZapMode: CheckoutZapMode
  shippingOptionsIsFetching: boolean
  shippingCheckoutState: ShippingCheckoutState
  checkoutAvailability: { isChecking: boolean }
  pricingRefreshState: CheckoutPricingRefreshState
  orderFirstOffered: boolean
  directCheckoutEligible: boolean
  pricingOnlyFastCheckoutBlocker: boolean
  firstFastUnavailableReason: string | undefined
}

export function deriveCheckoutAutoZapState(input: CheckoutAutoZapInput) {
  const {
    authPending,
    wallets,
    wallet,
    merchantTrust,
    lnurlProbing,
    isGuestCheckout,
    lnurlPayAvailable,
    lnurlAllowsNostr,
    selectedZapMode,
    shippingOptionsIsFetching,
    shippingCheckoutState,
    checkoutAvailability,
    pricingRefreshState,
    orderFirstOffered,
    directCheckoutEligible,
    pricingOnlyFastCheckoutBlocker,
    firstFastUnavailableReason,
  } = input
  // The HUD arms zap out from capability-only readiness, so checkout is the
  // first place the merchant payment endpoint is known. Wait while that answer
  // is still resolving, then explain the decline instead of stalling silently.
  const autoZapInputsResolving = isFastCheckoutInputPending({
    authPending,
    walletConnecting: wallets.loading || wallet.status === "connecting",
    merchantProfileLoading: merchantTrust.profileEvidenceState === "loading",
    lnurlProbing,
    privateZapFallbackPending:
      !isGuestCheckout &&
      lnurlPayAvailable &&
      !lnurlAllowsNostr &&
      isCheckoutPublicZapMode(selectedZapMode),
    shippingLookupPending: shippingOptionsIsFetching,
    shippingState: shippingCheckoutState,
    availabilityChecking: checkoutAvailability.isChecking,
    pricingRefreshing: pricingRefreshState === "refreshing",
  })
  // Today a buyer who cannot pay at checkout sends the order first. An app
  // that does not offer that flow has nothing to fall back to, so checkout is
  // blocked with the reason payment is unavailable. Never set while both
  // flows are offered.
  const checkoutFlowBlockingMessage =
    !orderFirstOffered &&
    !directCheckoutEligible &&
    !pricingOnlyFastCheckoutBlocker &&
    !autoZapInputsResolving
      ? `This order cannot be completed right now: payment at checkout is unavailable. ${firstFastUnavailableReason ?? ""}`.trim()
      : null
  return { autoZapInputsResolving, checkoutFlowBlockingMessage }
}

/**
 * A checkout message and what it offers besides paying at checkout:
 * "blocked", paying at checkout cannot go on for this order as it stands;
 * "meanwhile", it can once the message's condition clears; null, nothing.
 */
export interface CheckoutMessage {
  text: string
  fallback: "blocked" | "meanwhile" | null
}

/**
 * The message as the buyer reads it. Where the app offers order first, a
 * fallback points to it; otherwise a blocked order says it cannot be paid at
 * checkout, and a passing condition needs no sentence.
 */
export function checkoutMessageText(
  message: CheckoutMessage,
  orderFirstOffered: boolean
): string {
  const fallback = !message.fallback
    ? null
    : orderFirstOffered
      ? "You can still send the order first."
      : message.fallback === "blocked"
        ? "This order cannot be paid at checkout until that changes."
        : null
  return fallback ? `${message.text} ${fallback}` : message.text
}
