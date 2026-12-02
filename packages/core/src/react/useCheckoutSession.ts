// The buyer's checkout session: the signer session and its fences, the cart
// and the purchase being checked out, prices and presets, the saved wallets
// and the payment choice, the checkout form and step, the shipping draft and
// its owner, the referral binding and the saved-order recovery lookup
// (useCheckoutOrderRecovery).
//
// The checkout screen calls this hook first, then useCheckoutOffer and
// useCheckoutActions; the effects keep the order they had in the screen.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { config } from "../config"
import {
  getCheckoutPaymentTargetOptions,
  resolveCheckoutPaymentTarget,
} from "../engine/shop/checkout-payment-target"
import { getCheckoutReferralClaim } from "../engine/shop/checkout-referral"
import {
  getCheckoutWalletState,
  initializeCheckoutShippingSession,
  type CheckoutNavigate,
} from "../engine/shop/checkout-session/index"
import {
  getWalletDisplayLabels,
  getWalletNetworkFromLightningConfig,
  resolveWalletPaymentInstance,
} from "../engine/wallet/index"
import { checkoutReferralSessionFence } from "../platform-web/storage/checkout-referral-session-store"
import { clearCheckoutShippingSession } from "../platform-web/storage/checkout-session-store"
import { groupCartPurchases } from "../protocol/cart/cart-model"
import type { CheckoutStep } from "../protocol/checkout/checkout-form"
import type { CheckoutZapMode } from "../protocol/checkout/checkout-payment"
import {
  DEFAULT_CHECKOUT_SHIPPING,
  getIdentityBoundShippingPreset,
  getShippingFormFromPreset,
} from "../protocol/checkout/checkout-session"
import type {
  ShippingFieldKey,
  ShippingFormState,
  ShippingValidationError,
} from "../protocol/checkout/checkout-validation"
import type { HudZapAuthorization } from "../protocol/checkout/hud-zap-intent"
import type { CheckoutPaymentTarget } from "../protocol/checkout/payment-rails"
import { useAuth } from "./AuthContext"
import { useConduitSession } from "./ConduitSessionContext"
import { useCart } from "./useCart"
import { useCheckoutOrderRecovery } from "./useCheckoutOrderRecovery"
import { usePrivateInboxSetup } from "./usePrivateInboxSetup"
import { useShopperPresets } from "./useShopperPresets"
import { useShopperPricing } from "./useShopperPricing"
import { useWallets } from "./useWallets"

/**
 * The router's navigate, as the checkout calls it: to Orders after a send or
 * when a saved order is found, and back to checkout without the zap intent.
 */
type CheckoutRouterNavigate = CheckoutNavigate &
  ((options: {
    to: "/checkout"
    search: { merchant: string | undefined; purchase: string | undefined }
    replace: true
  }) => Promise<void>)

export type CheckoutSession = ReturnType<typeof useCheckoutSession>

export function useCheckoutSession({
  search,
  navigate,
}: {
  /** The checkout route's search: the purchase, and `intent=zap` from the cart HUD. */
  search: { merchant?: string; purchase?: string; intent?: "zap" }
  navigate: CheckoutRouterNavigate
}) {
  const session = useConduitSession()
  const {
    accountPubkey,
    connect,
    remoteSignerRecovery,
    restorePendingPubkey,
    signer,
    authGeneration,
    method: authMethod,
    isAuthGenerationCurrent,
    isGuestGenerationCurrent,
    signerReadiness: authSignerReadiness,
    status: authStatus,
  } = useAuth()
  const authGenerationRef = useRef(authGeneration)
  useLayoutEffect(() => {
    authGenerationRef.current = authGeneration
  }, [authGeneration])
  const privateInboxSetup = usePrivateInboxSetup()
  const [privateInboxSigning, setPrivateInboxSigning] = useState(false)
  const cart = useCart()
  const shopperPricing = useShopperPricing()
  const shopperPresets = useShopperPresets()
  const btcUsdRateQuery = shopperPricing.rateQuery
  const wallets = useWallets()
  const checkoutWalletNetwork = getWalletNetworkFromLightningConfig(
    config.lightningNetwork
  )
  const eligibleWallets = wallets.wallets.filter(
    (candidate) =>
      candidate.network === checkoutWalletNetwork &&
      candidate.capabilities.includes("pay_invoice")
  )
  const readyWalletIds = new Set(
    eligibleWallets
      .filter(
        (wallet) =>
          getCheckoutWalletState({
            wallet,
            nwcSnapshot: wallets.nwcSnapshots[wallet.id],
            configuredNetwork: checkoutWalletNetwork,
          }).status === "pay-capable"
      )
      .map((wallet) => wallet.id)
  )
  const eligibleWalletDisplayLabels = getWalletDisplayLabels(eligibleWallets)
  const [weblnAvailable, setWeblnAvailable] = useState(false)
  const [paymentTargetSelection, setPaymentTargetSelection] =
    useState<CheckoutPaymentTarget | null>(null)
  const selectedPaymentTarget = resolveCheckoutPaymentTarget({
    selection: paymentTargetSelection,
    preferredRail: shopperPresets.preset.preferredRail,
    eligibleWallets,
    readyWalletIds,
    weblnAvailable,
  })
  const paymentTargetOptions = getCheckoutPaymentTargetOptions({
    eligibleWallets,
    selectedTarget: selectedPaymentTarget,
    weblnAvailable,
  })
  const selectedWalletTarget =
    selectedPaymentTarget.type === "wallet" ? selectedPaymentTarget : null
  const selectedWallet = resolveWalletPaymentInstance(wallets.wallets, {
    walletId: selectedWalletTarget?.walletId,
    providerId: selectedWalletTarget?.providerId,
    network: checkoutWalletNetwork,
  })
  const selectedPaymentTargetIsStale =
    selectedWalletTarget !== null && selectedWallet === null
  const selectedNwcSnapshot =
    selectedWallet?.providerId === "nwc"
      ? wallets.nwcSnapshots[selectedWallet.id]
      : null
  const wallet = getCheckoutWalletState({
    wallet: selectedWallet,
    nwcSnapshot: selectedNwcSnapshot,
    configuredNetwork: checkoutWalletNetwork,
  })

  const [step, setStep] = useState<CheckoutStep>("shipping")
  const checkoutWorkOwnerRef = useRef<string | null>(null)
  const checkoutWorkOwnerInitializedRef = useRef(false)
  const checkoutShippingInitializedRef = useRef(false)
  const presetMaySeedShippingRef = useRef(false)
  const presetSeededShippingRef = useRef(false)
  const presetIdentityRef = useRef<string | null>(null)
  const [shipping, setShipping] = useState<ShippingFormState>(
    DEFAULT_CHECKOUT_SHIPPING
  )
  const [note, setNote] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [shippingAttempted, setShippingAttempted] = useState(false)
  const [shippingErrors, setShippingErrors] = useState<
    ShippingValidationError[]
  >([])
  const [touchedShippingFields, setTouchedShippingFields] = useState<
    Set<ShippingFieldKey>
  >(() => new Set())
  const [connectOpen, setConnectOpen] = useState(false)
  const [signerReconnectPending, setSignerReconnectPending] = useState(false)
  // Synchronous re-entrancy guard for the payment flow. A `step`/`disabled`
  // check can't prevent a double-click because the state change doesn't commit
  // until React re-renders; this ref flips synchronously inside the click's
  // first tick so a second click is rejected before it can publish a duplicate
  // order (CND-89).
  const paymentInFlightRef = useRef(false)
  const autoZapStartedRef = useRef(false)
  const autoZapAuthorizationGenerationRef = useRef<number | null>(null)
  const payNowRef = useRef<
    (zapAuthorization?: HudZapAuthorization | null) => Promise<void>
  >(async () => undefined)
  const [autoZapAuthorization, setAutoZapAuthorization] =
    useState<HudZapAuthorization | null>(null)
  const [zapMode, setZapMode] = useState<CheckoutZapMode>("private_checkout")
  const [zapContent, setZapContent] = useState("")
  const [zapContentEdited, setZapContentEdited] = useState(false)
  const [pricingRefreshPending, setPricingRefreshPending] = useState(false)
  const [pricingRefreshFailedAt, setPricingRefreshFailedAt] = useState<
    number | null
  >(null)
  const btcUsdRate = btcUsdRateQuery.data ?? null
  const refetchBtcUsdRate = btcUsdRateQuery.refetch
  const btcUsdRateIsFetching = btcUsdRateQuery.isFetching
  const signerConnected = authSignerReadiness === "ready"
  const signedBuyerPubkey = signerConnected ? accountPubkey : null
  const draftOwnerIdentity = accountPubkey
  const authPending =
    authSignerReadiness === "pending" || restorePendingPubkey !== null
  // The app's checkout settings (config.checkout). With the defaults both
  // flows are offered and a visitor who is not signed in checks out as a
  // guest, so every value below is what it was before the settings existed.
  const payNowOffered = config.checkout.flows.includes("pay_now")
  const orderFirstOffered = config.checkout.flows.includes("order_first")
  const guestContactRequirements = {
    requirePhone: config.checkout.guest.requirePhone,
  }
  // Destinations and address checks (config.shipping).
  const shippingRules = config.shipping
  const signedOutVisitor =
    !authPending && !accountPubkey && authSignerReadiness === "disconnected"
  const isGuestCheckout = config.checkout.guest.enabled && signedOutVisitor
  // Guest checkout is off: the visitor must sign in before anything is sent.
  const signInRequiredForCheckout =
    !config.checkout.guest.enabled && signedOutVisitor
  const shouldContinueBuyerSession = () =>
    signedBuyerPubkey
      ? isAuthGenerationCurrent(authGeneration)
      : isGuestGenerationCurrent(authGeneration)
  const signerBlockedMessage =
    authSignerReadiness === "unavailable"
      ? "Your Nostr account is connected, but its signer is unavailable. Reconnect it before sending this order. Nothing will be sent or paid until you reconnect."
      : authSignerReadiness === "incompatible"
        ? "This signer cannot encrypt private Nostr orders. Connect a signer with NIP-44 support before sending. Nothing will be sent or paid until you reconnect."
        : null

  const reconnectCheckoutSigner = useCallback(async () => {
    setSignerReconnectPending(true)
    try {
      await connect({ mode: "restore" })
    } finally {
      setSignerReconnectPending(false)
    }
  }, [connect])

  useEffect(() => {
    if (authPending) return

    const preset = getIdentityBoundShippingPreset(
      draftOwnerIdentity,
      shopperPresets.presetOwnerPubkey,
      shopperPresets.preset.shipping
    )
    if (!checkoutShippingInitializedRef.current) {
      // The first settled identity decides the storage boundary. Until then,
      // checkout renders defaults and never reads draft address/contact values.
      const initialized = initializeCheckoutShippingSession(
        preset,
        draftOwnerIdentity
      )
      checkoutShippingInitializedRef.current = true
      presetIdentityRef.current = draftOwnerIdentity
      presetSeededShippingRef.current =
        !initialized.hasActiveDraft && preset !== null
      presetMaySeedShippingRef.current =
        !initialized.hasActiveDraft && preset === null
      setShipping(initialized.value)
      return
    }

    const previousIdentity = presetIdentityRef.current
    if (previousIdentity === draftOwnerIdentity) return
    presetIdentityRef.current = draftOwnerIdentity

    if (!previousIdentity && draftOwnerIdentity) {
      const initialized = initializeCheckoutShippingSession(
        preset,
        draftOwnerIdentity
      )
      presetSeededShippingRef.current =
        !initialized.hasActiveDraft && preset !== null
      presetMaySeedShippingRef.current =
        !initialized.hasActiveDraft && preset === null
      setShipping(initialized.value)
      return
    }

    clearCheckoutShippingSession()
    presetMaySeedShippingRef.current = !preset
    presetSeededShippingRef.current = preset !== null
    const next = preset
      ? getShippingFormFromPreset(preset)
      : DEFAULT_CHECKOUT_SHIPPING
    setShipping(next)
  }, [
    shopperPresets.preset.shipping,
    shopperPresets.presetOwnerPubkey,
    authPending,
    draftOwnerIdentity,
  ])

  useLayoutEffect(() => {
    if (authPending) return

    const previousOwner = checkoutWorkOwnerRef.current
    checkoutWorkOwnerRef.current = draftOwnerIdentity
    if (!checkoutWorkOwnerInitializedRef.current) {
      checkoutWorkOwnerInitializedRef.current = true
      return
    }
    if (previousOwner === draftOwnerIdentity) return
    setStep("shipping")
    if (previousOwner !== null) {
      setShipping(DEFAULT_CHECKOUT_SHIPPING)
    }
    setNote("")
    setPaymentTargetSelection(null)
    setAutoZapAuthorization(null)
    setZapContent("")
    setZapContentEdited(false)
    setError(null)
    setShippingAttempted(false)
    setShippingErrors([])
    setTouchedShippingFields(new Set())
  }, [authPending, draftOwnerIdentity])

  useEffect(() => {
    const preset = getIdentityBoundShippingPreset(
      draftOwnerIdentity,
      shopperPresets.presetOwnerPubkey,
      shopperPresets.preset.shipping
    )
    if (!preset) {
      if (presetSeededShippingRef.current) {
        presetSeededShippingRef.current = false
        setShipping(DEFAULT_CHECKOUT_SHIPPING)
      }
      return
    }
    if (!presetMaySeedShippingRef.current) return
    presetMaySeedShippingRef.current = false
    presetSeededShippingRef.current = true
    const next = getShippingFormFromPreset(preset)
    setShipping(next)
  }, [
    shopperPresets.preset.shipping,
    shopperPresets.presetOwnerPubkey,
    draftOwnerIdentity,
  ])

  const purchaseGroups = useMemo(
    () => groupCartPurchases(cart.items),
    [cart.items]
  )
  const matchingMerchantPurchases = search.merchant
    ? purchaseGroups.filter((group) => group.merchantPubkey === search.merchant)
    : purchaseGroups
  const selectedPurchase = search.purchase
    ? matchingMerchantPurchases.find((group) => group.id === search.purchase)
    : matchingMerchantPurchases.length === 1
      ? matchingMerchantPurchases[0]
      : undefined
  const selectedMerchant = selectedPurchase?.merchantPubkey
  // Async work must keep its originating buyer frame, not adopt a newer session.
  const getCheckoutReferralScope = useCallback(
    () => checkoutReferralSessionFence.getScope(accountPubkey, authGeneration),
    [accountPubkey, authGeneration]
  )
  useEffect(() => {
    if (!cart.hydrated || authPending) return
    getCheckoutReferralClaim(
      selectedMerchant,
      selectedPurchase?.id,
      selectedPurchase?.items ?? [],
      getCheckoutReferralScope()
    )
  }, [
    cart.hydrated,
    authPending,
    selectedMerchant,
    selectedPurchase?.id,
    selectedPurchase?.items,
    accountPubkey,
    authGeneration,
    getCheckoutReferralScope,
  ])
  const { checkoutRecoveryIsChecking, checkoutRecoveryBlockingMessage } =
    useCheckoutOrderRecovery({
      cartHydrated: cart.hydrated,
      authPending,
      accountPubkey,
      isGuestCheckout,
      authGeneration,
      authGenerationRef,
      paymentInFlightRef,
      search,
      selectedPurchase,
      navigate,
      setError,
    })

  return {
    search,
    navigate,
    session,
    remoteSignerRecovery,
    signer,
    authGeneration,
    authMethod,
    authSignerReadiness,
    authStatus,
    authGenerationRef,
    privateInboxSetup,
    privateInboxSigning,
    setPrivateInboxSigning,
    cart,
    shopperPricing,
    btcUsdRateQuery,
    wallets,
    eligibleWallets,
    eligibleWalletDisplayLabels,
    weblnAvailable,
    setWeblnAvailable,
    setPaymentTargetSelection,
    selectedPaymentTarget,
    paymentTargetOptions,
    selectedWallet,
    selectedPaymentTargetIsStale,
    wallet,
    step,
    setStep,
    presetMaySeedShippingRef,
    presetSeededShippingRef,
    shipping,
    setShipping,
    note,
    setNote,
    error,
    setError,
    shippingAttempted,
    setShippingAttempted,
    shippingErrors,
    setShippingErrors,
    touchedShippingFields,
    setTouchedShippingFields,
    connectOpen,
    setConnectOpen,
    signerReconnectPending,
    paymentInFlightRef,
    autoZapStartedRef,
    autoZapAuthorizationGenerationRef,
    payNowRef,
    autoZapAuthorization,
    setAutoZapAuthorization,
    zapMode,
    setZapMode,
    zapContent,
    setZapContent,
    zapContentEdited,
    setZapContentEdited,
    pricingRefreshPending,
    setPricingRefreshPending,
    pricingRefreshFailedAt,
    setPricingRefreshFailedAt,
    btcUsdRate,
    refetchBtcUsdRate,
    btcUsdRateIsFetching,
    signerConnected,
    signedBuyerPubkey,
    draftOwnerIdentity,
    authPending,
    payNowOffered,
    orderFirstOffered,
    guestContactRequirements,
    shippingRules,
    isGuestCheckout,
    signInRequiredForCheckout,
    shouldContinueBuyerSession,
    signerBlockedMessage,
    reconnectCheckoutSigner,
    purchaseGroups,
    matchingMerchantPurchases,
    selectedPurchase,
    selectedMerchant,
    getCheckoutReferralScope,
    checkoutRecoveryIsChecking,
    checkoutRecoveryBlockingMessage,
  }
}
