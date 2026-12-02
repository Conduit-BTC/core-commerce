// What the buyer can check out and how: the cart lines with shipping
// prepared for the destination and the signed shipping terms they need, the
// stock evidence, the price preview and its refresh, the merchant's
// Lightning address and LNURL support, the seller's inbox lookup, zap
// visibility and comment, the wallet's limits and the eligibility of each
// checkout path.
//
// The checkout screen calls this hook after useCheckoutSession and before
// useCheckoutActions; the effects keep the order they had in the screen.
// The state setters it calls are useCheckoutSession's. They are stable, so
// listing them in the deps arrays (the lint rule cannot see that across
// hooks) runs each effect exactly when the screen's did.
import { useCallback, useEffect, useMemo } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { getShippingOptionsByCoordinates } from "../engine/catalog/shipping"
import { getCheckoutLowStockBuffer } from "../engine/shop/checkout-authorization"
import { getKnownWalletPaymentConstraint } from "../engine/wallet/wallet-readiness"
import {
  getCartFulfillmentLane,
  getCartItemStockForAvailability,
  getCartPublicZapPolicy,
  type CartAvailabilityReadDecision,
  type CartProductAvailability,
} from "../protocol/cart/cart-model"
import { deriveCheckoutEligibility } from "../protocol/checkout/checkout-eligibility"
import {
  getCheckoutEvidenceCheckingLabel,
  validateCheckoutDetails,
} from "../protocol/checkout/checkout-form"
import { getConfiguredAppOrigins } from "../engine/runtime/nip89-app-identity"
import {
  buildDefaultZapContent,
  getCheckoutShippingCost,
  getCheckoutZapVisibility,
  isCheckoutPublicZapMode,
  isPublicZapContentEditable,
  type CheckoutZapMode,
} from "../protocol/checkout/checkout-payment"
import {
  getMerchantPaymentLud16,
  getMerchantPaymentReadiness,
} from "../protocol/checkout/merchant-payment-readiness"
import {
  getCartShippingOptionCoordinates,
  getCartShippingOptionsAvailable,
  hasPhysicalItemsMissingShippingZone,
  prepareCartFulfillment,
} from "../protocol/shipping/cart-shipping-options"
import { hasWebLN } from "../wallets/webln/webln"
import {
  useCartReadiness,
  useMerchantLnurlPreflight,
  type MerchantCartRefreshResult,
} from "./useCartReadiness"
import {
  useCheckoutPriceRefresh,
  useCheckoutPricingPreview,
} from "./useCheckoutPricingPreview"
import { useBlockedWalletRefresh } from "./useBlockedWalletRefresh"
import type { CheckoutSession } from "./useCheckoutSession"
import { useMerchantTrustContext } from "./useMerchantTrustContext"
import { useSellerInboxLookup } from "./useSellerInboxLookup"

export type CheckoutOffer = ReturnType<typeof useCheckoutOffer>

export function useCheckoutOffer(checkoutSession: CheckoutSession) {
  const {
    session,
    authGeneration,
    authGenerationRef,
    shopperPricing,
    wallets,
    weblnAvailable,
    setWeblnAvailable,
    selectedPaymentTarget,
    selectedWallet,
    selectedPaymentTargetIsStale,
    wallet,
    shipping,
    note,
    zapMode,
    setZapMode,
    setZapContent,
    zapContentEdited,
    setZapContentEdited,
    btcUsdRate,
    signedBuyerPubkey,
    payNowOffered,
    guestContactRequirements,
    shippingRules,
    isGuestCheckout,
    selectedPurchase,
    selectedMerchant,
  } = checkoutSession

  const rawCheckoutItems = useMemo(() => {
    return selectedPurchase?.items ?? []
  }, [selectedPurchase])
  // Checkout consumes the same prepared per-merchant readiness the HUD and
  // cart warmed, so arriving within the freshness lease starts no new
  // blocking read. The authoritative live refresh still happens immediately
  // before order publication.
  const checkoutReadiness = useCartReadiness(rawCheckoutItems)
  const selectedMerchantReadiness = selectedPurchase
    ? checkoutReadiness.byPurchase.get(selectedPurchase.id)
    : undefined
  const emptyAvailability = useMemo(
    () => new Map<string, CartProductAvailability>(),
    []
  )
  const isAllDigital = useMemo(
    () =>
      rawCheckoutItems.length > 0 &&
      rawCheckoutItems.every((item) => item.format === "digital"),
    [rawCheckoutItems]
  )
  const shippingOptionCoordinates = useMemo(
    () => getCartShippingOptionCoordinates(rawCheckoutItems),
    [rawCheckoutItems]
  )
  const shippingRevisionKey = rawCheckoutItems
    .map(
      (item) =>
        `${item.productId}:${item.productUpdatedAt ?? 0}:${item.productEventId ?? "legacy"}`
    )
    .sort()
    .join("|")
  const {
    data: shippingOptionsData,
    isFetching: shippingOptionsIsFetching,
    isError: shippingOptionsIsError,
  } = useQuery({
    queryKey: [
      "canonicalShippingOptions",
      selectedMerchant,
      shippingOptionCoordinates,
      shippingRevisionKey,
      session.relayScope ?? "no-relay-scope",
    ],
    queryFn: ({ signal }) =>
      getShippingOptionsByCoordinates(shippingOptionCoordinates, {
        accountPubkey: signedBuyerPubkey,
        authenticatedPubkey: signedBuyerPubkey,
        shouldContinue: () => authGenerationRef.current === authGeneration,
        signal,
      }),
    enabled:
      !!selectedMerchant &&
      !isAllDigital &&
      shippingOptionCoordinates.length > 0,
    staleTime: 0,
    refetchOnMount: "always",
  })
  const preparedFulfillment = useMemo(
    () =>
      prepareCartFulfillment(
        rawCheckoutItems,
        shippingOptionsIsFetching || shippingOptionsIsError
          ? []
          : (shippingOptionsData ?? []),
        {
          country: shipping.country,
          subdivision: shipping.state,
          postalCode: shipping.postalCode,
        },
        btcUsdRate
      ),
    [
      rawCheckoutItems,
      shippingOptionsData,
      shippingOptionsIsError,
      shippingOptionsIsFetching,
      shipping.country,
      shipping.state,
      shipping.postalCode,
      btcUsdRate,
    ]
  )
  const checkoutItems = preparedFulfillment.items
  const fulfillmentLane = useMemo(
    () => getCartFulfillmentLane(checkoutItems),
    [checkoutItems]
  )
  const isShippingCheckout = fulfillmentLane === "shipping"
  const checkoutForm = {
    shipping,
    note,
    isGuestCheckout,
    isShippingCheckout,
    isAllDigital,
    guestContactRequirements,
    shippingRules,
  }
  const checkoutAvailability = {
    availabilityByProductId:
      selectedMerchantReadiness?.availabilityByProductId ?? emptyAvailability,
    readDecision:
      selectedMerchantReadiness?.readDecision ??
      ({
        status: "unverified",
        reason: "query_failed",
        diagnostics: [],
      } satisfies CartAvailabilityReadDecision),
    // Initial no-evidence read only; a background refresh keeps the prepared
    // evidence actionable instead of blocking every control.
    isChecking: selectedMerchantReadiness?.isChecking ?? false,
    refresh:
      selectedMerchantReadiness?.refresh ??
      (async (): Promise<MerchantCartRefreshResult> => ({
        availability: [],
        products: [],
        decision: {
          status: "unverified",
          reason: "query_failed",
          diagnostics: [],
        },
      })),
  }
  const checkoutAvailabilityMessage =
    selectedMerchantReadiness?.blockingMessage ?? null
  const checkoutEvidenceCheckingLabel = getCheckoutEvidenceCheckingLabel({
    availabilityChecking: checkoutAvailability.isChecking,
  })
  const checkoutEvidenceIsChecking = checkoutEvidenceCheckingLabel !== null
  const hasUnavailableCheckoutItems = checkoutAvailabilityMessage !== null
  const hasShippingPolicyQuote = checkoutItems.some(
    (item) => !!item.shippingPolicyQuote
  )
  const publicZapPolicy = useMemo(
    () => getCartPublicZapPolicy(checkoutItems),
    [checkoutItems]
  )
  const requiresCheckoutDetailsStep = isShippingCheckout || isGuestCheckout
  const requiresGuestEmail = isGuestCheckout
  const requiresGuestPhone =
    isGuestCheckout && guestContactRequirements.requirePhone
  // The same check a field edit runs (useCheckoutActions), on the form as
  // rendered; submit reads it.
  const liveShippingErrors = validateCheckoutDetails(checkoutForm, shipping)

  const physicalItemsMissingShippingZone =
    isShippingCheckout && hasPhysicalItemsMissingShippingZone(checkoutItems)
  const shippingOptionsAvailable =
    !isShippingCheckout || getCartShippingOptionsAvailable(checkoutItems)

  const checkoutShippingCost = useMemo(
    () => getCheckoutShippingCost(checkoutItems, btcUsdRate),
    [btcUsdRate, checkoutItems]
  )
  const pricingPreview = useCheckoutPricingPreview(checkoutItems, btcUsdRate)
  const paymentPathEnabled = pricingPreview.status === "ok"
  const hasUnpricedCheckoutItems = pricingPreview.status !== "ok"
  const merchantTrust = useMerchantTrustContext({
    merchantPubkey: selectedMerchant ?? null,
    requireCompleteProfileEvidence: true,
  })
  const merchantLud16 = getMerchantPaymentLud16({
    profileState: merchantTrust.profileEvidenceState,
    lud16: merchantTrust.profileEvidenceLud16,
  })
  // Shared LNURL-pay metadata preflight: the same cached read the HUD and
  // cart warmed while this merchant had items in the cart. The lease and
  // Lightning-address key control refresh; no invoice is requested here.
  const queryClient = useQueryClient()
  const lnurlPreflight = useMerchantLnurlPreflight(merchantLud16)
  // Starts on open; a send waits for it and says so (findingSellerInbox).
  const { findingSellerInbox, waitForSellerInbox } = useSellerInboxLookup({
    merchantPubkey: selectedMerchant,
    buyerPubkey: signedBuyerPubkey,
    relayScope: session.relayScope,
    shouldContinue: () => authGenerationRef.current === authGeneration,
  })
  const lnurlProbing = lnurlPreflight.status === "pending"
  const lnurlPayAvailable = lnurlPreflight.status === "ready"
  const lnurlPayMetadata = lnurlPreflight.metadata
  const lnurlAllowsNostr = lnurlPayMetadata?.allowsNostr === true
  const merchantPaymentReadiness = getMerchantPaymentReadiness({
    profileState: merchantTrust.profileEvidenceState,
    lud16: merchantLud16,
    lnurlStatus: lnurlPreflight.status,
  })
  const selectedZapMode: CheckoutZapMode =
    hasShippingPolicyQuote || isGuestCheckout ? "private_checkout" : zapMode

  const zapVisibility = getCheckoutZapVisibility(selectedZapMode)
  const zapContentEditable = isPublicZapContentEditable(
    selectedZapMode,
    publicZapPolicy.effectiveZapMessagePolicy
  )
  const shopperZapContentEditable =
    publicZapPolicy.effectiveZapMessagePolicy === "custom"
  const selectZapMode = useCallback(
    (nextMode: CheckoutZapMode) => {
      setZapMode(nextMode)
      setZapContent(
        buildDefaultZapContent({
          items: checkoutItems,
          shopUrl: getConfiguredAppOrigins().market,
        })
      )
      setZapContentEdited(false)
    },
    [checkoutItems, setZapContent, setZapContentEdited, setZapMode]
  )

  useEffect(() => {
    if (zapContentEdited || checkoutItems.length === 0) return
    setZapContent(
      buildDefaultZapContent({
        items: checkoutItems,
        shopUrl: getConfiguredAppOrigins().market,
      })
    )
  }, [checkoutItems, setZapContent, zapContentEdited])

  useEffect(() => {
    if (isGuestCheckout) return
    if (
      !publicZapPolicy.publicZapsAllowed &&
      isCheckoutPublicZapMode(zapMode)
    ) {
      setZapMode("private_checkout")
    }
  }, [isGuestCheckout, publicZapPolicy.publicZapsAllowed, setZapMode, zapMode])

  useEffect(() => {
    if (!zapContentEditable && zapContentEdited) {
      setZapContentEdited(false)
    }
  }, [setZapContentEdited, zapContentEditable, zapContentEdited])

  useEffect(() => {
    if (!paymentPathEnabled) {
      setWeblnAvailable(false)
      return
    }
    const check = () => setWeblnAvailable(hasWebLN())
    check()
    const timer = window.setTimeout(check, 1000)
    window.addEventListener("focus", check)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener("focus", check)
    }
  }, [paymentPathEnabled, setWeblnAvailable])

  useEffect(() => {
    if (isGuestCheckout) return
    if (lnurlPayAvailable && !lnurlAllowsNostr) {
      setZapMode("private_checkout")
    }
  }, [isGuestCheckout, lnurlAllowsNostr, lnurlPayAvailable, setZapMode])

  const { pricingPreviewIsStale, pricingRefreshState, refreshCheckoutPricing } =
    useCheckoutPriceRefresh(checkoutSession, checkoutItems, pricingPreview)

  const walletPaymentConstraint = paymentPathEnabled
    ? getKnownWalletPaymentConstraint({
        amountMsats:
          pricingPreview.status === "ok" ? pricingPreview.totalMsats : null,
        balance: wallet.balance,
        budget: wallet.budget,
        methods: wallet.info?.methods,
        formatSatsAmount: (sats) =>
          shopperPricing.formatSatsAmount(sats).primary,
      })
    : null
  // A balance or budget another route read may predate a top-up.
  useBlockedWalletRefresh(
    selectedWallet?.id ?? null,
    walletPaymentConstraint?.code === "insufficient_balance" ||
      walletPaymentConstraint?.code === "budget_exhausted",
    wallets.refreshBalance
  )
  const {
    shippingCheckoutState,
    shippingEligibleForFastCheckout,
    currentAddressValidity,
    canAttemptLightningPayment,
    requiresPublicZap,
    fastEligibilityInput,
    fastEligible,
    firstFastUnavailableReason,
    manualInvoiceAvailable,
    manualInvoiceEligible,
    selectedWalletConstraint,
    directCheckoutEligible,
    pricingOnlyFastCheckoutBlocker,
    showFastCheckoutSurface,
  } = deriveCheckoutEligibility({
    form: checkoutForm,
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
    lowStockBuffer: getCheckoutLowStockBuffer(),
    // A restock or sale read since the item was added counts, not the cart's
    // saved stock.
    lowStockItems: checkoutItems.map((item) => ({
      ...item,
      stock: getCartItemStockForAvailability(
        item,
        checkoutAvailability.availabilityByProductId.get(item.productId)
      ),
    })),
  })

  return {
    rawCheckoutItems,
    shippingOptionsIsFetching,
    checkoutItems,
    isShippingCheckout,
    checkoutForm,
    checkoutAvailability,
    checkoutAvailabilityMessage,
    checkoutEvidenceCheckingLabel,
    checkoutEvidenceIsChecking,
    hasUnavailableCheckoutItems,
    hasShippingPolicyQuote,
    publicZapPolicy,
    requiresCheckoutDetailsStep,
    requiresGuestEmail,
    requiresGuestPhone,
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
    merchantPaymentReadiness,
    selectedZapMode,
    zapContentEditable,
    shopperZapContentEditable,
    selectZapMode,
    pricingRefreshState,
    refreshCheckoutPricing,
    walletPaymentConstraint,
    shippingCheckoutState,
    shippingEligibleForFastCheckout,
    currentAddressValidity,
    canAttemptLightningPayment,
    requiresPublicZap,
    fastEligibilityInput,
    fastEligible,
    firstFastUnavailableReason,
    manualInvoiceAvailable,
    manualInvoiceEligible,
    selectedWalletConstraint,
    directCheckoutEligible,
    pricingOnlyFastCheckoutBlocker,
    showFastCheckoutSurface,
    findingSellerInbox,
    waitForSellerInbox,
  }
}
