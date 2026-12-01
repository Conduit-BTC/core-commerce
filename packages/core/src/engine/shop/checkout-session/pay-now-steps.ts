// Pay now's steps that return a value: the guards before anything is sent,
// the merchant's payment terms read fresh, and the saved order record. The
// flow itself, with the state its failure branch needs, stays in pay-now.ts.
import {
  getStoredPurchaseBatches,
  type CartPurchaseClaim,
} from "../../../protocol/cart/cart-repository-rules"
import type { CartPurchaseGroup } from "../../../protocol/cart/cart-model"
import {
  buildContactNote,
  buildLifecycleItems,
} from "../../../protocol/checkout/checkout-form"
import {
  checkoutMessageText,
  type CheckoutMessage,
} from "../../../protocol/checkout/checkout-eligibility"
import {
  getCheckoutPublicZapSigner,
  isCheckoutPublicZapMode,
  type CheckoutPricingIntent,
  type CheckoutZapMode,
} from "../../../protocol/checkout/checkout-payment"
import type { LnurlPayMetadata } from "../../../protocol/checkout/lightning-invoice"
import type { OrderPaymentTarget } from "../../../protocol/checkout/model"
import {
  getMerchantPaymentLud16,
  getMerchantPaymentProfileState,
} from "../../../protocol/checkout/merchant-payment-readiness"
import {
  getProfilePaymentAddress,
  hasFreshProfilePaymentAddress,
} from "../../../protocol/identity/profile-frontier"
import type {
  OrderAddressValidity,
  OrderShippingZoneEligibility,
} from "../../../protocol/orders/model"
import type { ShippingAddressSchema } from "../../../protocol/orders/order-schema"
import { config } from "../../../config"
import { getProfiles, isCommerceReadIncomplete } from "../../catalog/commerce"
import type { StagedOrderLifecycleInput } from "../../runtime/order-relay-delivery"
import { getCheckoutReferralClaim } from "../checkout-referral"
import type { BuyerOrderSigningIdentity } from "../order-publish"
import { getCheckoutBuyerIdentity } from "./order-attempt"
import {
  checkoutRelayTimeoutMs,
  relayTimedOut,
  withinRelayTimeLimit,
} from "./relay-time-limit"
import type { CheckoutScope } from "./scope"

const PROFILE_UNCONFIRMED: CheckoutMessage = {
  text: "The merchant payment profile could not be confirmed from relays.",
  fallback: "blocked",
}

// What the buyer reads, with order first offered where the app has it.
function say(scope: CheckoutScope, message: CheckoutMessage): string {
  return checkoutMessageText(message, scope.orderFirstOffered)
}

/** What pay now starts from once every pre-send guard passed. */
export type PayNowStart = {
  selectedMerchant: string
  selectedPurchase: CartPurchaseGroup
  /** Null for a guest checkout: each order gets a one-time key. */
  connectedBuyerIdentity: BuyerOrderSigningIdentity | null
  webLnAvailableNow: boolean
}

/**
 * The guards before anything is sent: the flow is offered, the purchase is
 * still in the cart, the details are valid, recovery and evidence checks are
 * done, the buyer's signer is ready (guests excepted), the payment target is
 * current and the merchant's profile has a Lightning address. Null when one
 * stops the send; its message is shown and nothing is sent.
 */
export function getPayNowStart(scope: CheckoutScope): PayNowStart | null {
  const {
    selectedMerchant,
    selectedPurchase,
    checkoutItems,
    payNowOffered,
    signInRequiredForCheckout,
    isGuestCheckout,
    checkoutRecoveryIsChecking,
    checkoutRecoveryBlockingMessage,
    checkoutEvidenceIsChecking,
    merchantTrust,
    merchantLud16,
    selectedPaymentTargetIsStale,
    weblnAvailable,
    setError,
    setWeblnAvailable,
    validateCheckoutDetailsForSubmit,
    hasWebLN,
  } = scope
  // The app does not offer the pay-now flow (config.checkout.flows), or
  // guest checkout is off and nobody is signed in: nothing is sent and no
  // guest identity is created.
  if (!payNowOffered || signInRequiredForCheckout) return null
  if (!selectedMerchant || !selectedPurchase || checkoutItems.length === 0) {
    setError(
      "This purchase is no longer in your cart. Go back to the cart and try again."
    )
    return null
  }
  if (!validateCheckoutDetailsForSubmit()) return null
  if (checkoutRecoveryIsChecking || checkoutRecoveryBlockingMessage) {
    setError(
      checkoutRecoveryBlockingMessage ??
        `Wait while ${config.app.name} checks saved order recovery.`
    )
    return null
  }
  // A guest key only for a guest checkout (nobody signed in, guest checkout
  // on). Anyone else needs a ready signer: an account whose signer is
  // disconnected or still loading gets the signer message, never a guest key.
  const connectedBuyerIdentity = isGuestCheckout
    ? null
    : getCheckoutBuyerIdentity(scope)
  if (!isGuestCheckout && !connectedBuyerIdentity) return null
  if (checkoutEvidenceIsChecking) {
    setError(
      `Wait while ${config.app.name} checks current product and fulfillment evidence.`
    )
    return null
  }
  if (selectedPaymentTargetIsStale) {
    setError(
      say(scope, {
        text: "The previously selected wallet is unavailable. Choose another payment target before zap out.",
        fallback: "meanwhile",
      })
    )
    return null
  }
  const webLnAvailableNow = hasWebLN()
  if (webLnAvailableNow !== weblnAvailable) setWeblnAvailable(webLnAvailableNow)
  if (merchantTrust.profileEvidenceState !== "available") {
    setError(
      say(
        scope,
        merchantTrust.profileEvidenceState === "loading"
          ? {
              text: `Wait while ${config.app.name} checks the merchant payment profile.`,
              fallback: "meanwhile",
            }
          : PROFILE_UNCONFIRMED
      )
    )
    return null
  }
  if (!merchantLud16) {
    setError("Merchant does not have a Lightning address.")
    return null
  }
  return {
    selectedMerchant,
    selectedPurchase,
    connectedBuyerIdentity,
    webLnAvailableNow,
  }
}

/** The merchant's payment terms, read fresh just before the order is sent. */
export type FreshMerchantPaymentTerms = {
  merchantLud16: string
  lnurlMetadata: LnurlPayMetadata
}

/**
 * The merchant's Lightning address read fresh, the first thing once a send
 * passed its guards: the profile read again (no cache, complete payment
 * evidence, within the relay time limit). Both flows record this address
 * with the order, and pay now pays it. `confirmed` is false when the read
 * could not confirm the profile. Throws the relay message past the limit.
 */
export async function readFreshMerchantLud16(
  scope: CheckoutScope,
  merchantPubkey: string
): Promise<{ confirmed: boolean; lud16: string | undefined }> {
  const { signedBuyerPubkey, authGeneration, authGenerationRef } = scope
  const refreshedProfileResult = await withinRelayTimeLimit(
    (scope.deps?.getProfiles ?? getProfiles)({
      pubkeys: [merchantPubkey],
      accountPubkey: signedBuyerPubkey,
      authenticatedPubkey: signedBuyerPubkey,
      skipCache: true,
      requireCompleteEvidence: true,
      evidenceScope: "payment",
      priority: "visible",
      shouldContinue: () => authGenerationRef.current === authGeneration,
    }),
    relayTimedOut,
    checkoutRelayTimeoutMs(scope)
  )
  const refreshedProfileState = getMerchantPaymentProfileState({
    isLoading: false,
    isFetching: false,
    lookupSettled: true,
    evidenceIncomplete: isCommerceReadIncomplete(refreshedProfileResult.meta),
    positiveAddressEvidence: hasFreshProfilePaymentAddress(
      refreshedProfileResult.profileContexts[merchantPubkey]
    ),
  })
  return {
    confirmed: refreshedProfileState === "available",
    lud16: getMerchantPaymentLud16({
      profileState: refreshedProfileState,
      lud16: getProfilePaymentAddress(
        refreshedProfileResult.profileContexts[merchantPubkey]
      ),
    }),
  }
}

/**
 * Reads the merchant's profile again (`readFreshMerchantLud16`) and requires
 * its Lightning address, sets up the signed-in buyer's private inbox and
 * reads the address's LNURL metadata. Throws the message to show otherwise.
 * Called once `getPayNowStart` passed, so a checkout that is not a guest's
 * has a ready signer.
 */
export async function readFreshMerchantPaymentTerms(
  scope: CheckoutScope,
  merchantPubkey: string
): Promise<FreshMerchantPaymentTerms> {
  const { isGuestCheckout, ensureBuyerPrivateInbox, getFreshLnurlMetadata } =
    scope
  const relayTimeoutMs = checkoutRelayTimeoutMs(scope)
  const { confirmed, lud16: merchantLud16 } = await readFreshMerchantLud16(
    scope,
    merchantPubkey
  )
  if (!confirmed) throw new Error(say(scope, PROFILE_UNCONFIRMED))
  if (!merchantLud16) {
    throw new Error(
      say(scope, {
        text: "The merchant's current profile does not include a Lightning address.",
        fallback: "blocked",
      })
    )
  }
  // Guest orders use a one-time key and are answered out of band. Best
  // effort: past the limit the order goes on without the inbox.
  if (!isGuestCheckout)
    await withinRelayTimeLimit(
      ensureBuyerPrivateInbox(),
      () => undefined,
      relayTimeoutMs
    )
  const lnurlMetadata = await getFreshLnurlMetadata(merchantLud16)
  return { merchantLud16, lnurlMetadata }
}

/** What pay now settled before the order is sent, for its saved record. */
export type PayNowOrderRecordInput = {
  orderId: string
  createdAt: number
  buyerPubkey: string
  buyerIdentityKind: StagedOrderLifecycleInput["buyerIdentityKind"]
  merchantPubkey: string
  checkoutMode: CheckoutZapMode
  /** A saved wallet or WebLN pays it without the buyer copying an invoice. */
  canAutoPay: boolean
  merchantLightningAddress: string
  paymentTarget: OrderPaymentTarget
  pricing: Extract<CheckoutPricingIntent, { status: "ok" }>
  zapContent: string
  shippingAddress: ShippingAddressSchema | undefined
  addressValidity: OrderAddressValidity
  shippingZoneEligibility: OrderShippingZoneEligibility
  purchaseClaim: CartPurchaseClaim
}

/**
 * The order record saved with the order before it is sent, so Orders can
 * render it at once and the payment service can drive payment from it.
 */
export function buildPayNowOrderRecord(
  scope: CheckoutScope,
  input: PayNowOrderRecordInput
): StagedOrderLifecycleInput {
  const { pricing, checkoutMode } = input
  const isGuest = input.buyerIdentityKind === "guest_ephemeral"
  return {
    orderId: input.orderId,
    claimedReferralSource: getCheckoutReferralClaim(
      input.merchantPubkey,
      scope.selectedPurchase?.id,
      scope.checkoutItems,
      scope.getCheckoutReferralScope()
    ),
    createdAt: input.createdAt,
    buyerPubkey: input.buyerPubkey,
    buyerIdentityKind: input.buyerIdentityKind,
    merchantPubkey: input.merchantPubkey,
    checkoutMode: isCheckoutPublicZapMode(checkoutMode)
      ? checkoutMode
      : input.canAutoPay
        ? checkoutMode
        : "external_wallet",
    publicZapSigner: getCheckoutPublicZapSigner(checkoutMode) ?? undefined,
    merchantLightningAddress: input.merchantLightningAddress,
    paymentTarget: input.paymentTarget,
    items: buildLifecycleItems(pricing.items),
    itemSubtotalSats: pricing.itemSubtotalSats,
    shippingCostSats: pricing.shippingCost.totalSats,
    totalSats: pricing.totalSats,
    totalMsats: pricing.totalMsats,
    currency: "SATS",
    pricingQuote: pricing.quote
      ? {
          rate: pricing.quote.rate,
          fetchedAt: pricing.quote.fetchedAt,
          source: String(pricing.quote.source),
          fiatSource: pricing.quote.fiatSource
            ? String(pricing.quote.fiatSource)
            : undefined,
          fiatUsdRates: pricing.quote.fiatUsdRates
            ? { ...pricing.quote.fiatUsdRates }
            : undefined,
        }
      : undefined,
    zapContent: input.zapContent,
    // The merchant receives guest fulfillment/contact data inside the
    // encrypted order. Do not retain another plaintext copy in IndexedDB.
    shippingAddress: isGuest ? undefined : (input.shippingAddress ?? undefined),
    contactNote: isGuest ? undefined : buildContactNote(scope.form),
    guestContact: undefined,
    addressValidity: input.addressValidity,
    shippingZoneEligibility: input.shippingZoneEligibility,
    checkoutPurchase: getStoredPurchaseBatches(input.purchaseClaim),
  }
}
