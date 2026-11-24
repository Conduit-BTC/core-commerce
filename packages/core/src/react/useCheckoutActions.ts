// The buyer's checkout actions: shipping edits saved to the session draft,
// submit validation with focus on the first invalid field, the private inbox
// setup, the checkout scope rebuilt every render, order first (placeOrder)
// and pay now (payNow) over the checkout workflow, and the zap out armed in
// the cart HUD: its intent read once, and the gate that starts pay now.
//
// The checkout screen calls this hook last. payNowRef is written during
// render, so the zap out gate calls the latest payNow. paymentInFlightRef is
// the one send and pay lock; the screen may read it, never write it. The
// state setters and refs its effects use are useCheckoutSession's. They are
// stable, so each deps array is the one the screen had; the lint rule cannot
// see that across hooks and is silenced on those lines.
import { useEffect } from "react"
import { config } from "../config"
import {
  payCheckoutNow,
  placeCheckoutOrder,
  type CheckoutScope,
} from "../engine/shop/checkout-session/index"
import { consumeHudZapIntent } from "../engine/shop/hud-zap-intent"
import { getBtcUsdRateQueryKey } from "../platform-web/rates/btc-usd-rate"
import { writeCheckoutShippingSession } from "../platform-web/storage/checkout-session-store"
import { deriveCheckoutAutoZapState } from "../protocol/checkout/checkout-eligibility"
import {
  SHIPPING_VALIDATION_FIELDS,
  isValidationField,
  validateCheckoutDetails,
} from "../protocol/checkout/checkout-form"
import {
  getShippingStepBlockingMessage,
  sanitizeShippingPhoneInput,
  type ShippingFieldKey,
  type ShippingFormState,
} from "../protocol/checkout/checkout-validation"
import {
  getHudZapAuthorizationRejection,
  type HudZapAuthorization,
} from "../protocol/checkout/hud-zap-intent"
import { fetchLnurlPayMetadata } from "../wallets/lightning-address/lnurl"
import { hasWebLN } from "../wallets/webln/webln"
import {
  merchantLnurlPreflightQueryOptions,
  normalizeMerchantLnurlAddress,
} from "./useCartReadiness"
import type { CheckoutOffer } from "./useCheckoutOffer"
import type { CheckoutSession } from "./useCheckoutSession"

export type CheckoutActions = ReturnType<typeof useCheckoutActions>

export function useCheckoutActions(
  checkoutSession: CheckoutSession,
  offer: CheckoutOffer
) {
  const {
    search,
    navigate,
    signer,
    authGeneration,
    authMethod,
    authSignerReadiness,
    authGenerationRef,
    privateInboxSetup,
    setPrivateInboxSigning,
    cart,
    shopperPricing,
    btcUsdRateQuery,
    wallets,
    weblnAvailable,
    setWeblnAvailable,
    selectedPaymentTarget,
    selectedWallet,
    selectedPaymentTargetIsStale,
    wallet,
    setStep,
    presetMaySeedShippingRef,
    presetSeededShippingRef,
    shipping,
    setShipping,
    error,
    setError,
    shippingAttempted,
    setShippingAttempted,
    shippingErrors,
    setShippingErrors,
    setTouchedShippingFields,
    paymentInFlightRef,
    autoZapStartedRef,
    autoZapAuthorizationGenerationRef,
    payNowRef,
    autoZapAuthorization,
    setAutoZapAuthorization,
    zapContent,
    zapContentEdited,
    signerConnected,
    signedBuyerPubkey,
    draftOwnerIdentity,
    authPending,
    payNowOffered,
    orderFirstOffered,
    isGuestCheckout,
    signInRequiredForCheckout,
    shouldContinueBuyerSession,
    signerBlockedMessage,
    selectedPurchase,
    selectedMerchant,
    getCheckoutReferralScope,
    checkoutRecoveryIsChecking,
    checkoutRecoveryBlockingMessage,
  } = checkoutSession
  const {
    rawCheckoutItems,
    shippingOptionsIsFetching,
    checkoutItems,
    checkoutForm,
    checkoutAvailability,
    checkoutAvailabilityMessage,
    checkoutEvidenceIsChecking,
    hasUnavailableCheckoutItems,
    publicZapPolicy,
    requiresCheckoutDetailsStep,
    liveShippingErrors,
    checkoutShippingCost,
    pricingPreview,
    hasUnpricedCheckoutItems,
    merchantTrust,
    merchantLud16,
    queryClient,
    lnurlProbing,
    lnurlPayAvailable,
    lnurlAllowsNostr,
    selectedZapMode,
    pricingRefreshState,
    shippingCheckoutState,
    shippingEligibleForFastCheckout,
    fastEligibilityInput,
    fastEligible,
    firstFastUnavailableReason,
    directCheckoutEligible,
    pricingOnlyFastCheckoutBlocker,
  } = offer

  function updateShipping<K extends keyof ShippingFormState>(
    field: K,
    value: ShippingFormState[K]
  ): void {
    presetMaySeedShippingRef.current = false
    presetSeededShippingRef.current = false
    const normalizedValue =
      field === "phone"
        ? (sanitizeShippingPhoneInput(String(value)) as ShippingFormState[K])
        : value
    const next = {
      ...shipping,
      [field]: normalizedValue,
      ...(field === "firstName" || field === "lastName" ? { name: "" } : {}),
    }
    setShipping(next)
    writeCheckoutShippingSession(next, undefined, undefined, draftOwnerIdentity)
    setShippingErrors(validateCheckoutDetails(checkoutForm, next))
    if (isValidationField(field)) {
      markShippingFieldTouched(field)
    }
    // An armed zap out was authorized against the details the shopper held on.
    // Editing delivery details withdraws that authorization.
    if (autoZapAuthorization) {
      setAutoZapAuthorization(null)
      setError(
        "Delivery details changed after zap out was armed. Review checkout before paying."
      )
    }
  }

  function validateCheckoutDetailsForSubmit(): boolean {
    if (!requiresCheckoutDetailsStep) return true
    if (checkoutEvidenceIsChecking) {
      setError(
        `Wait while ${config.app.name} checks current product and fulfillment evidence.`
      )
      return false
    }
    if (checkoutAvailabilityMessage) {
      setError(checkoutAvailabilityMessage)
      return false
    }
    setShippingAttempted(true)
    setTouchedShippingFields(new Set(SHIPPING_VALIDATION_FIELDS))
    const errors = liveShippingErrors
    setShippingErrors(errors)
    const blockingMessage = getShippingStepBlockingMessage({
      hasUnpricedCheckoutItems,
      shippingErrors: errors,
    })
    if (blockingMessage) {
      setError(blockingMessage)
      const firstField = errors[0]?.field
      if (firstField) {
        window.requestAnimationFrame(() => {
          const fieldId: Record<ShippingFieldKey, string> = {
            country: "ship-country",
            firstName: "ship-first-name",
            lastName: "ship-last-name",
            street: "ship-street",
            postalCode: "ship-postal",
            city: "ship-city",
            state: "ship-state",
            email: "ship-email",
            phone: "ship-phone",
          }
          document.getElementById(fieldId[firstField])?.focus()
        })
      }
      return false
    }

    setError(null)
    return true
  }

  function markShippingFieldTouched(field: ShippingFieldKey): void {
    setTouchedShippingFields((current) => {
      if (current.has(field)) return current
      const next = new Set(current)
      next.add(field)
      return next
    })
  }

  // Clear inline error when all validation errors are resolved
  useEffect(() => {
    if (
      shippingAttempted &&
      shippingErrors.length === 0 &&
      error === "Fix the highlighted fields to continue."
    ) {
      setError(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- session setters and refs are stable
  }, [error, shippingAttempted, shippingErrors.length])

  // ─── Order-first path (existing flow) ───────────────────────────────────

  // Merchant replies are private messages to the buyer's declared inbox. A
  // signed-in buyer without one gets it set up here (one signer request).
  // Checkout never waits on the result: Orders shows a notice when the inbox
  // is still not ready.
  async function ensureBuyerPrivateInbox(): Promise<void> {
    try {
      await privateInboxSetup.ensure({
        onSignatureRequest: () => setPrivateInboxSigning(true),
      })
    } catch {
      // Inbox setup is best effort and must not stop the order.
    } finally {
      setPrivateInboxSigning(false)
    }
  }

  // Built every render, not memoised: a send runs with the values of the
  // render that started it, and its session checks compare this render's
  // auth generation with the live one.
  const checkoutScope: CheckoutScope = {
    selectedMerchant,
    selectedPurchase,
    rawCheckoutItems,
    checkoutItems,
    form: checkoutForm,
    signedBuyerPubkey,
    draftOwnerIdentity,
    signer,
    authSignerReadiness,
    signerBlockedMessage,
    authMethod,
    authGeneration,
    authGenerationRef,
    shouldContinueBuyerSession,
    getCheckoutReferralScope,
    payNowOffered,
    orderFirstOffered,
    signInRequiredForCheckout,
    isGuestCheckout,
    checkoutRecoveryIsChecking,
    checkoutRecoveryBlockingMessage,
    checkoutEvidenceIsChecking,
    hasUnpricedCheckoutItems,
    checkoutShippingCost,
    eligibility: { shippingEligibleForFastCheckout, fastEligibilityInput },
    merchantTrust,
    merchantLud16,
    selectedZapMode,
    publicZapPolicy,
    zapContent,
    zapContentEdited,
    selectedPaymentTarget,
    selectedPaymentTargetIsStale,
    selectedWallet,
    wallet,
    weblnAvailable,
    shopperPricing,
    rateQuery: btcUsdRateQuery,
    availability: checkoutAvailability,
    cart,
    paymentInFlight: paymentInFlightRef,
    setError,
    setStep,
    setWeblnAvailable,
    validateCheckoutDetailsForSubmit,
    ensureBuyerPrivateInbox,
    getFreshLnurlMetadata,
    hasWebLN,
    showReviewedRate: (rate) => {
      queryClient.setQueryData(getBtcUsdRateQueryKey(), rate)
    },
    refreshShippingOptions: () => {
      void queryClient.invalidateQueries({
        queryKey: ["canonicalShippingOptions"],
      })
    },
    navigate,
  }

  const placeOrder = (): Promise<void> => placeCheckoutOrder(checkoutScope)

  // ─── Fast zap path ───────────────────────────────────────────────────────

  /**
   * Reuses the shared LNURL preflight result while it is inside its lease and
   * bound to the same Lightning address; otherwise fetches fresh metadata.
   * The payment attempt therefore refetches only when the cached evidence is
   * absent, expired, or changed rather than unconditionally at every layer.
   */
  /**
   * Payment-time metadata read. Reuses the shared preflight cache entry while
   * it is fresh and otherwise makes one direct request with no retry, so the
   * amount-range and public-zap checks below always run on current metadata.
   */
  async function getFreshLnurlMetadata(
    lud16: string
  ): Promise<Awaited<ReturnType<typeof fetchLnurlPayMetadata>>> {
    const normalized = normalizeMerchantLnurlAddress(lud16)
    if (!normalized) return fetchLnurlPayMetadata(lud16)
    return queryClient.fetchQuery(
      merchantLnurlPreflightQueryOptions(normalized, {
        bounded: false,
        retry: false,
      })
    )
  }

  const payNow = (
    zapAuthorization: HudZapAuthorization | null = null
  ): Promise<void> => payCheckoutNow(checkoutScope, zapAuthorization)

  payNowRef.current = payNow
  useEffect(() => {
    if (search.intent !== "zap" || autoZapStartedRef.current) return
    const authorization = consumeHudZapIntent(
      selectedMerchant,
      selectedPurchase?.id
    )
    if (authorization) {
      autoZapAuthorizationGenerationRef.current = authGeneration
      setAutoZapAuthorization(authorization)
    }
    void navigate({
      to: "/checkout",
      search: {
        merchant: selectedMerchant,
        purchase: selectedPurchase?.id,
      },
      replace: true,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- session setters and refs are stable
  }, [
    authGeneration,
    navigate,
    search.intent,
    selectedMerchant,
    selectedPurchase?.id,
  ])

  const { autoZapInputsResolving, checkoutFlowBlockingMessage } =
    deriveCheckoutAutoZapState({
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
    })

  useEffect(() => {
    if (
      !autoZapAuthorization ||
      autoZapStartedRef.current ||
      autoZapInputsResolving
    ) {
      return
    }
    if (!signerConnected) {
      autoZapAuthorizationGenerationRef.current = null
      setAutoZapAuthorization(null)
      setError(
        "Signer recovery interrupted zap out. Review checkout and hold again after reconnecting."
      )
      return
    }
    if (autoZapAuthorizationGenerationRef.current !== authGeneration) {
      autoZapAuthorizationGenerationRef.current = null
      setAutoZapAuthorization(null)
      setError(
        "Signer recovery interrupted zap out. Review checkout and hold again after reconnecting."
      )
      return
    }
    if (hasUnavailableCheckoutItems) {
      setAutoZapAuthorization(null)
      setError(
        "An item in this order is unavailable. Review checkout before paying."
      )
      return
    }
    if (!fastEligible) {
      setAutoZapAuthorization(null)
      setError(
        firstFastUnavailableReason ??
          "Zap out is unavailable for this order. Review checkout before paying."
      )
      setStep("payment")
      return
    }
    const rejection = getHudZapAuthorizationRejection(autoZapAuthorization, {
      merchantPubkey: selectedMerchant,
      purchaseId: selectedPurchase?.id,
      buyerPubkey: signedBuyerPubkey,
      items: checkoutItems,
      totalMsats:
        pricingPreview.status === "ok" ? pricingPreview.totalMsats : null,
    })
    if (rejection) {
      setAutoZapAuthorization(null)
      setError(
        rejection === "expired"
          ? "Zap out expired while checkout confirmed payment details. Review checkout before paying."
          : "Cart or payment details changed after zap out was armed. Review checkout before paying."
      )
      return
    }
    // Claim the authorization into this automatic attempt. It is consumed
    // exactly once: state clears before the attempt starts, so every
    // success, failure, or cancellation leaves no armed token behind and a
    // later manual hold starts a fresh attempt without inheriting it.
    autoZapStartedRef.current = true
    autoZapAuthorizationGenerationRef.current = null
    setAutoZapAuthorization(null)
    void payNowRef.current(autoZapAuthorization)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- session setters and refs are stable
  }, [
    autoZapAuthorization,
    autoZapInputsResolving,
    authGeneration,
    checkoutItems,
    fastEligible,
    firstFastUnavailableReason,
    hasUnavailableCheckoutItems,
    pricingPreview,
    selectedMerchant,
    selectedPurchase?.id,
    signerConnected,
    signedBuyerPubkey,
  ])

  return {
    paymentInFlightRef,
    updateShipping,
    markShippingFieldTouched,
    placeOrder,
    payNow,
    autoZapInputsResolving,
    checkoutFlowBlockingMessage,
  }
}
