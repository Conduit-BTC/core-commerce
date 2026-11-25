// Pay now: the order goes to the merchant and the payment service takes over
// (saved wallet, browser wallet or a manual invoice), for a signed-in buyer, a
// guest with an email, or a zap out armed in the cart HUD. The checkout
// screen's own body over a CheckoutScope.
import {
  getStoredPurchaseBatches,
  type CartPurchaseClaim,
} from "../../../protocol/cart/cart-repository-rules"
import { getCartFulfillmentLane } from "../../../protocol/cart/cart-model"
import {
  buildBuyerNote,
  buildContactNote,
  buildGuestContact,
  buildLifecycleItems,
  buildShippingAddress,
  computeAddressValidity,
  getShippingZoneEligibilityForItems,
} from "../../../protocol/checkout/checkout-form"
import {
  checkoutMessageText,
  type CheckoutMessage,
} from "../../../protocol/checkout/checkout-eligibility"
import {
  buildCheckoutPricingIntent,
  getCheckoutPublicZapSigner,
  getCheckoutZapVisibility,
  isCheckoutPublicZapMode,
} from "../../../protocol/checkout/checkout-payment"
import { getCheckoutOrderPaymentTarget } from "../../../protocol/checkout/checkout-payment-target"
import { getFastCheckoutUnavailableReasons } from "../../../protocol/checkout/checkout-validation"
import type { HudZapAuthorization } from "../../../protocol/checkout/hud-zap-intent"
import {
  getMerchantPaymentLud16,
  getMerchantPaymentProfileState,
} from "../../../protocol/checkout/merchant-payment-readiness"
import {
  getProfilePaymentAddress,
  hasFreshProfilePaymentAddress,
} from "../../../protocol/identity/profile-frontier"
import { EVENT_KINDS } from "../../../protocol/kernel/kinds"
import type { PrivateMessageEvent } from "../../../protocol/messaging/model"
import type { OrderAddressValidity } from "../../../protocol/orders/model"
import { serializeOrderRumorContent } from "../../../protocol/orders/order-message"
import { shouldPreserveCheckoutOrderAttempt } from "../../../protocol/orders/order-publish-rules"
import { orderSchema } from "../../../protocol/orders/order-schema"
import { getCartShippingDestinationEligibility } from "../../../protocol/shipping/cart-shipping-options"
import { forgetCheckoutOrderAttempt } from "../../../platform-web/storage/checkout-order-attempt-store"
import { clearCheckoutShippingSession } from "../../../platform-web/storage/checkout-session-store"
import { clearSessionGuestOrderSigningIdentity } from "../../../platform-web/storage/guest-order-identity-store"
import { getOrderLifecycle } from "../../../platform-web/storage-dexie/order-lifecycle"
import { config } from "../../../config"
import { getProfiles, isCommerceReadIncomplete } from "../../catalog/commerce"
import { appendConduitClientTag } from "../../runtime/nip89-app-identity"
import type { StagedOrderLifecycleInput } from "../../runtime/order-relay-delivery"
import { getKnownWalletPaymentConstraint } from "../../wallet/wallet-readiness"
import {
  buildZapRequestContent,
  getCheckoutZapTargetAddress,
} from "../checkout-payment"
import { getCheckoutReferralClaim } from "../checkout-referral"
import { createSessionGuestOrderSigningIdentity } from "../guest-order-identity"
import {
  runOrderPayment,
  type OrderPaymentContext,
} from "../order-payment-service"
import { publishBuyerOrderMessage } from "../order-publish"
import {
  assertCheckoutItemsAvailable,
  assertClaimedZapAuthorization,
  getFreshPricingRateInput,
} from "./authorization"
import {
  getCheckoutBuyerIdentity,
  resolveCheckoutOrderAttemptAfterPaymentProgress,
  trackCheckoutHandOff,
} from "./order-attempt"
import {
  checkoutRelayTimeoutMs,
  publishOrderWithinRelayTimeLimit,
  relayTimedOut,
  withinRelayTimeLimit,
} from "./relay-time-limit"
import type { CheckoutScope } from "./scope"

const PROFILE_UNCONFIRMED: CheckoutMessage = {
  text: "The merchant payment profile could not be confirmed from relays.",
  fallback: "blocked",
}

/**
 * Fast zap / direct payment. Publishes the order, creates the durable order
 * lifecycle record, hands payment to the route-independent service, and
 * navigates to `/orders?order=<id>` immediately (CND-122). Checkout is no
 * longer relied upon after navigation — the service drives invoice/pay/proof
 * and writes progress to the lifecycle record, which Orders renders live.
 *
 * A signed-in buyer with no automatic NWC/WebLN rail still proceeds: the order
 * is created and the service surfaces the invoice for an external wallet on
 * Orders (CND-120).
 */
export async function payCheckoutNow(
  scope: CheckoutScope,
  zapAuthorization: HudZapAuthorization | null = null
): Promise<void> {
  const {
    selectedMerchant,
    selectedPurchase,
    rawCheckoutItems,
    checkoutItems,
    form: checkoutForm,
    signedBuyerPubkey,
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
    cart,
    paymentInFlight: paymentInFlightRef,
    setError,
    setStep,
    setWeblnAvailable,
    validateCheckoutDetailsForSubmit,
    ensureBuyerPrivateInbox,
    getFreshLnurlMetadata,
    hasWebLN,
    navigate,
  } = scope
  const { shippingEligibleForFastCheckout, fastEligibilityInput } =
    scope.eligibility
  const { shipping } = scope.form
  // What the buyer reads, with order first offered where the app has it.
  const say = (message: CheckoutMessage) =>
    checkoutMessageText(message, orderFirstOffered)
  // The app does not offer the pay-now flow (config.checkout.flows), or
  // guest checkout is off and nobody is signed in: nothing is sent and no
  // guest identity is created.
  if (!payNowOffered || signInRequiredForCheckout) return
  if (!selectedMerchant || !selectedPurchase || checkoutItems.length === 0) {
    setError(
      "This purchase is no longer in your cart. Go back to the cart and try again."
    )
    return
  }
  if (!validateCheckoutDetailsForSubmit()) return
  if (checkoutRecoveryIsChecking || checkoutRecoveryBlockingMessage) {
    setError(
      checkoutRecoveryBlockingMessage ??
        `Wait while ${config.app.name} checks saved order recovery.`
    )
    return
  }
  // A guest key only for a guest checkout (nobody signed in, guest checkout
  // on). Anyone else needs a ready signer: an account whose signer is
  // disconnected or still loading gets the signer message, never a guest key.
  const connectedBuyerIdentity = isGuestCheckout
    ? null
    : getCheckoutBuyerIdentity(scope)
  if (!isGuestCheckout && !connectedBuyerIdentity) return
  if (checkoutEvidenceIsChecking) {
    setError(
      `Wait while ${config.app.name} checks current product and fulfillment evidence.`
    )
    return
  }
  if (selectedPaymentTargetIsStale) {
    setError(
      say({
        text: "The previously selected wallet is unavailable. Choose another payment target before zap out.",
        fallback: "meanwhile",
      })
    )
    return
  }
  const requestedCheckoutMode = selectedZapMode
  let publishedOrderId: string | null = null

  let orderDelivered = false
  let guestOrderIdToClear: string | null = null
  let startOrderPostAcceptanceWork: (() => Promise<unknown>) | null = null

  let purchaseClaim: CartPurchaseClaim | null = null
  // The purchase is consumed once per order attempt, after the order was
  // delivered; a later failure must not consume it again.
  let purchaseConsumeStarted = false

  const webLnAvailableNow = hasWebLN()
  if (webLnAvailableNow !== weblnAvailable) setWeblnAvailable(webLnAvailableNow)
  if (merchantTrust.profileEvidenceState !== "available") {
    setError(
      say(
        merchantTrust.profileEvidenceState === "loading"
          ? {
              text: `Wait while ${config.app.name} checks the merchant payment profile.`,
              fallback: "meanwhile",
            }
          : PROFILE_UNCONFIRMED
      )
    )
    return
  }
  if (!merchantLud16) {
    setError("Merchant does not have a Lightning address.")
    return
  }
  // Synchronous re-entrancy guard: a double-clicked "Zap out" must not publish
  // the order twice (CND-89). The buttons say a send is running.
  if (paymentInFlightRef.current) return
  paymentInFlightRef.current = true
  const relayTimeoutMs = checkoutRelayTimeoutMs(scope)

  setError(null)
  setStep("sending")

  try {
    if (hasUnpricedCheckoutItems) {
      throw new Error(
        "One or more items cannot be converted to sats right now. Refresh prices before ordering."
      )
    }

    if (checkoutShippingCost.status === "manual") {
      throw new Error(
        say({
          text: "Shipping cost is coordinated with the merchant for one or more items.",
          fallback: "blocked",
        })
      )
    }

    if (!shippingEligibleForFastCheckout) {
      throw new Error(
        getFastCheckoutUnavailableReasons({
          ...fastEligibilityInput,
          shippingEligible: false,
        }).find((reason) => reason.includes("shipping")) ??
          "Order flow needs current shipping rules before direct payment."
      )
    }

    // Address validity gate (CND-127): block zap-out only on hard input
    // errors. Local confidence gaps are shown as warnings that buyers can
    // consciously override.
    const shippingAddress = buildShippingAddress(checkoutForm)
    const addressValidity = computeAddressValidity(
      checkoutForm,
      shippingAddress
    )
    if (!addressValidity.canDirectPay) {
      throw new Error(
        addressValidity.issues[0]?.message ??
          "Enter a locally consistent delivery address before direct payment."
      )
    }

    const checkoutMode = requestedCheckoutMode
    const requiresPublicZap = isCheckoutPublicZapMode(checkoutMode)
    const refreshedProfileResult = await withinRelayTimeLimit(
      (scope.deps?.getProfiles ?? getProfiles)({
        pubkeys: [selectedMerchant],
        accountPubkey: signedBuyerPubkey,
        authenticatedPubkey: signedBuyerPubkey,
        skipCache: true,
        requireCompleteEvidence: true,
        evidenceScope: "payment",
        priority: "visible",
        shouldContinue: () => authGenerationRef.current === authGeneration,
      }),
      relayTimedOut,
      relayTimeoutMs
    )
    const refreshedProfileState = getMerchantPaymentProfileState({
      isLoading: false,
      isFetching: false,
      lookupSettled: true,
      evidenceIncomplete: isCommerceReadIncomplete(refreshedProfileResult.meta),
      positiveAddressEvidence: hasFreshProfilePaymentAddress(
        refreshedProfileResult.profileContexts[selectedMerchant]
      ),
    })
    const currentMerchantLud16 = getMerchantPaymentLud16({
      profileState: refreshedProfileState,
      lud16: getProfilePaymentAddress(
        refreshedProfileResult.profileContexts[selectedMerchant]
      ),
    })
    if (refreshedProfileState !== "available") {
      throw new Error(say(PROFILE_UNCONFIRMED))
    }
    if (!currentMerchantLud16) {
      throw new Error(
        say({
          text: "The merchant's current profile does not include a Lightning address.",
          fallback: "blocked",
        })
      )
    }
    // Guest orders use a one-time key and are answered out of band. Best
    // effort: past the limit the order goes on without the inbox.
    if (connectedBuyerIdentity)
      await withinRelayTimeLimit(
        ensureBuyerPrivateInbox(),
        () => undefined,
        relayTimeoutMs
      )
    const currentLnurlMetadata =
      await getFreshLnurlMetadata(currentMerchantLud16)
    const freshPricingRate = await getFreshPricingRateInput(
      scope,
      checkoutItems
    )
    const checkoutAuthorization = await assertCheckoutItemsAvailable(
      scope,
      requestedCheckoutMode,
      freshPricingRate
    )
    const authoritativeCheckoutItems = checkoutAuthorization.items
    const authoritativeDestinationEligibility =
      getCartFulfillmentLane(authoritativeCheckoutItems) !== "shipping"
        ? ({ eligible: true } as const)
        : getCartShippingDestinationEligibility(
            {
              country: shipping.country,
              subdivision: shipping.state,
              postalCode: shipping.postalCode,
            },
            authoritativeCheckoutItems
          )
    if (authoritativeDestinationEligibility.eligible !== true) {
      throw new Error(
        "Order flow needs current shipping rules before direct payment."
      )
    }
    const authoritativeShippingZoneEligibility =
      getShippingZoneEligibilityForItems(
        checkoutForm,
        authoritativeCheckoutItems
      )
    const pricingIntent = buildCheckoutPricingIntent(
      authoritativeCheckoutItems,
      freshPricingRate
    )
    if (pricingIntent.status !== "ok") {
      throw new Error(pricingIntent.reason)
    }
    assertClaimedZapAuthorization(
      scope,
      zapAuthorization,
      pricingIntent.totalMsats,
      authoritativeCheckoutItems
    )
    purchaseClaim = await cart.capturePurchase(
      selectedPurchase.id,
      rawCheckoutItems
    )
    const checkoutPricing = pricingIntent
    const effectiveZapTargetAddress = getCheckoutZapTargetAddress({
      productAddresses: checkoutPricing.items.map((item) => item.productId),
      recipientPubkey: selectedMerchant,
      mode: checkoutMode,
      policy: publicZapPolicy.effectiveZapMessagePolicy,
      contentEdited: zapContentEdited,
      content: zapContent,
    })
    const effectiveZapContent = buildZapRequestContent(
      getCheckoutZapVisibility(checkoutMode),
      zapContent,
      effectiveZapTargetAddress
    )
    if (
      checkoutPricing.totalMsats < currentLnurlMetadata.minSendable ||
      checkoutPricing.totalMsats > currentLnurlMetadata.maxSendable
    ) {
      throw new Error(
        "The merchant payment endpoint does not accept this order amount."
      )
    }
    if (requiresPublicZap && !currentLnurlMetadata.allowsNostr) {
      throw new Error(
        "The merchant payment endpoint no longer supports public zaps."
      )
    }
    const finalWalletPaymentConstraint = getKnownWalletPaymentConstraint({
      amountMsats: checkoutPricing.totalMsats,
      balance: wallet.balance,
      budget: wallet.budget,
      methods: wallet.info?.methods,
      formatSatsAmount: (sats) => shopperPricing.formatSatsAmount(sats).primary,
    })
    const shouldTrySelectedNwcWallet =
      !isGuestCheckout &&
      selectedWallet?.providerId === "nwc" &&
      !!wallet.connection &&
      wallet.status === "pay-capable" &&
      !finalWalletPaymentConstraint

    const orderId = crypto.randomUUID()
    publishedOrderId = orderId

    const guestIdentity = isGuestCheckout
      ? createSessionGuestOrderSigningIdentity(orderId, selectedMerchant)
      : null
    guestOrderIdToClear = guestIdentity ? orderId : null
    const buyerIdentity = guestIdentity ?? connectedBuyerIdentity
    if (!buyerIdentity) throw new Error("Buyer order identity is unavailable.")
    const buyerPubkey = buyerIdentity.pubkey
    const buyerIdentityKind = guestIdentity
      ? ("guest_ephemeral" as const)
      : ("signed_in" as const)
    const guestContact = buildGuestContact(checkoutForm)
    if (guestIdentity && !guestContact) {
      throw new Error("Email is required for guest checkout.")
    }
    const orderCreatedAt = guestIdentity?.createdAt ?? Date.now()
    const currency = "SATS"
    const orderPayload = {
      id: orderId,
      merchantPubkey: selectedMerchant,
      buyerPubkey,
      buyerIdentityKind,
      items: checkoutPricing.items,
      subtotal: checkoutPricing.totalSats,
      currency,
      shippingCostSats: checkoutPricing.shippingCost.totalSats,
      shippingCostStatus: checkoutPricing.shippingCost.status,
      shippingAddress,
      guestContact,
      note: guestIdentity
        ? buildBuyerNote(checkoutForm)
        : buildContactNote(checkoutForm),
      createdAt: orderCreatedAt,
      pricingQuote: checkoutPricing.quote,
    }
    const validatedOrderPayload = orderSchema.parse(orderPayload)

    const orderRumor = {
      id: "",
      pubkey: buyerPubkey,
      kind: 16,
      tags: [],
      content: "",
    } as PrivateMessageEvent
    orderRumor.kind = EVENT_KINDS.ORDER
    orderRumor.created_at = Math.floor(Date.now() / 1000)
    orderRumor.tags = [
      ["p", selectedMerchant],
      ["type", "order"],
      ["order", orderId],
      ["amount", String(checkoutPricing.totalSats)],
      ["currency", currency],
    ]
    for (const item of checkoutPricing.items) {
      orderRumor.tags.push(["item", item.productId, String(item.quantity)])
      if (item.shippingOptionId) {
        orderRumor.tags.push(["shipping", item.shippingOptionId])
      }
    }
    orderRumor.tags = appendConduitClientTag(orderRumor.tags, "market")
    orderRumor.content = serializeOrderRumorContent({
      ...orderPayload,
      ...validatedOrderPayload,
    })

    const canAutoPay =
      !guestIdentity &&
      (selectedPaymentTarget.type === "wallet"
        ? shouldTrySelectedNwcWallet
        : selectedPaymentTarget.type === "webln"
          ? webLnAvailableNow
          : false)
    const storedPaymentTarget = getCheckoutOrderPaymentTarget({
      selectedTarget: selectedPaymentTarget,
      canAutoPay,
      isGuest: !!guestIdentity,
    })
    // The order is now durably with the merchant. Persist the lifecycle so
    // Orders can render it immediately, then hand payment to the service.
    const orderLifecycle: StagedOrderLifecycleInput = {
      orderId,
      claimedReferralSource: getCheckoutReferralClaim(
        selectedMerchant,
        selectedPurchase?.id,
        checkoutItems,
        getCheckoutReferralScope()
      ),
      createdAt: orderCreatedAt,
      buyerPubkey,
      buyerIdentityKind,
      merchantPubkey: selectedMerchant,
      checkoutMode: requiresPublicZap
        ? checkoutMode
        : canAutoPay
          ? checkoutMode
          : "external_wallet",
      publicZapSigner: getCheckoutPublicZapSigner(checkoutMode) ?? undefined,
      merchantLightningAddress: currentMerchantLud16,
      paymentTarget: storedPaymentTarget,
      items: buildLifecycleItems(checkoutPricing.items),
      itemSubtotalSats: checkoutPricing.itemSubtotalSats,
      shippingCostSats: checkoutPricing.shippingCost.totalSats,
      totalSats: checkoutPricing.totalSats,
      totalMsats: checkoutPricing.totalMsats,
      currency: "SATS",
      pricingQuote: checkoutPricing.quote
        ? {
            rate: checkoutPricing.quote.rate,
            fetchedAt: checkoutPricing.quote.fetchedAt,
            source: String(checkoutPricing.quote.source),
            fiatSource: checkoutPricing.quote.fiatSource
              ? String(checkoutPricing.quote.fiatSource)
              : undefined,
            fiatUsdRates: checkoutPricing.quote.fiatUsdRates
              ? { ...checkoutPricing.quote.fiatUsdRates }
              : undefined,
          }
        : undefined,
      zapContent: effectiveZapContent,
      // The merchant receives guest fulfillment/contact data inside the
      // encrypted order. Do not retain another plaintext copy in IndexedDB.
      shippingAddress: guestIdentity
        ? undefined
        : (shippingAddress ?? undefined),
      contactNote: guestIdentity ? undefined : buildContactNote(checkoutForm),
      guestContact: undefined,
      addressValidity: addressValidity.status as OrderAddressValidity,
      shippingZoneEligibility: authoritativeShippingZoneEligibility,
      checkoutPurchase: getStoredPurchaseBatches(purchaseClaim),
    }

    const orderDelivery = await publishOrderWithinRelayTimeLimit(
      (gate) =>
        (scope.deps?.publishBuyerOrderMessage ?? publishBuyerOrderMessage)(
          orderRumor,
          selectedMerchant,
          buyerIdentity,
          {
            accountPubkey: signedBuyerPubkey,
            authenticatedPubkey: signedBuyerPubkey,
            ...(authMethod ? { relayAuthMethod: authMethod } : {}),
            orderLifecycle,
            ...gate,
          }
        ),
      {
        shouldContinue: shouldContinueBuyerSession,
        timeoutMs: relayTimeoutMs,
        forgetAttempt: forgetCheckoutOrderAttempt,
      }
    )
    startOrderPostAcceptanceWork = orderDelivery.startPostAcceptanceWork ?? null
    orderDelivered = true
    // Merchant delivery ends the contact draft's lifetime.
    clearCheckoutShippingSession()

    if (!shouldContinueBuyerSession()) {
      throw new Error(
        "Order delivery stopped after relay acceptance because the buyer session changed."
      )
    }

    // Payment continues on the focused surface after the durable first ACK.
    // The non-interactive rails run in the background.
    purchaseConsumeStarted = true
    const purchaseCleanup = Promise.resolve()
      .then(() =>
        purchaseClaim ? cart.consumePurchase(purchaseClaim) : undefined
      )
      .then(() => {})
    const postAcceptanceWork = startOrderPostAcceptanceWork?.()
    void postAcceptanceWork?.catch(() => {
      // The payment service keeps the original rejection for proof recovery.
    })
    const serviceCtx: OrderPaymentContext = {
      orderId,
      buyerPubkey,
      accountPubkey: signedBuyerPubkey,
      authenticatedPubkey: signedBuyerPubkey,
      shouldContinue: shouldContinueBuyerSession,
      buyerIdentity: guestIdentity ?? undefined,
      merchantPubkey: selectedMerchant,
      merchantLud16: currentMerchantLud16,
      zapMode: checkoutMode,
      zapContent: effectiveZapContent,
      totalSats: checkoutPricing.totalSats,
      totalMsats: checkoutPricing.totalMsats,
      items: checkoutPricing.items.map((item) => ({
        productAddress: item.productId,
        quantity: item.quantity,
      })),
      paymentTarget: storedPaymentTarget,
      formatSatsAmount: (sats) => shopperPricing.formatSatsAmount(sats).primary,
      beforeBackgroundProofDelivery: async () => {
        await postAcceptanceWork
      },
    }

    trackCheckoutHandOff(
      orderId,
      (scope.deps?.runOrderPayment ?? runOrderPayment)(serviceCtx).then(
        async () => {
          await purchaseCleanup
          await resolveCheckoutOrderAttemptAfterPaymentProgress(orderId)
        }
      )
    )

    void purchaseCleanup.catch(() => {
      // Orders retains the accepted-order recovery marker if cleanup fails.
    })

    // Keep recovery fenced until the destination component finishes loading.
    await navigate({
      to: "/orders",
      search: {
        order: orderId,
        counterparty: selectedMerchant,
        focus: "payment",
      },
      replace: true,
    })
    paymentInFlightRef.current = false
  } catch (e) {
    void startOrderPostAcceptanceWork?.()
    const message = e instanceof Error ? e.message : "Payment failed"
    let stagedOrderReadFailed = false
    const stagedOrder = publishedOrderId
      ? await getOrderLifecycle(publishedOrderId).catch(() => {
          stagedOrderReadFailed = true
          return undefined
        })
      : undefined
    const preserveExactOrderAttempt =
      stagedOrderReadFailed || shouldPreserveCheckoutOrderAttempt(e)
    const acceptedOrder =
      orderDelivered || stagedOrder?.orderDeliveryStatus === "sent"
    // The order is on a relay, as on success: its delivery details leave the
    // checkout draft, whichever buyer session is current now.
    if (acceptedOrder && publishedOrderId) clearCheckoutShippingSession()
    const buyerSessionCurrent = shouldContinueBuyerSession()
    if (acceptedOrder && publishedOrderId && !buyerSessionCurrent) {
      setError(
        "A delivery relay accepted this order, but the buyer session changed. Switch back and continue it from Orders."
      )
      setStep("payment")
      paymentInFlightRef.current = false
      return
    }
    // Once the order is delivered, later failures (like local lifecycle
    // persistence) must not return the buyer to a retry path that republishes.
    // Orders pays it: until a payment makes progress the recovery marker
    // stays, offering Continue payment there and keeping checkout from
    // sending a second order for this purchase, even if it is still in the
    // cart because consuming it failed here.
    if (acceptedOrder && publishedOrderId) {
      if (purchaseClaim && !purchaseConsumeStarted)
        await cart.consumePurchase(purchaseClaim).catch(() => {})
      paymentInFlightRef.current = false

      void navigate({
        to: "/orders",
        search: {
          order: publishedOrderId,
          counterparty: selectedMerchant,
          focus: "payment",
        },
        replace: true,
      })
      return
    }

    // Failure before the order reached the merchant. No order was published,
    // so a full retry can't create a duplicate.

    if (
      !stagedOrder &&
      !preserveExactOrderAttempt &&
      !orderDelivered &&
      guestOrderIdToClear
    ) {
      clearSessionGuestOrderSigningIdentity(guestOrderIdToClear)
    }
    if (!stagedOrder && !preserveExactOrderAttempt && publishedOrderId) {
      forgetCheckoutOrderAttempt(publishedOrderId)
    }
    if (
      !orderDelivered &&
      (stagedOrder?.orderRelayDelivery || preserveExactOrderAttempt)
    ) {
      setError(
        "Order delivery was not confirmed. The staged order remains fenced for exact recovery; do not create another order."
      )
      if (buyerSessionCurrent && stagedOrder) {
        void navigate({
          to: "/orders",
          search: {
            order: stagedOrder.orderId,
            counterparty: stagedOrder.merchantPubkey,
          },
          replace: true,
        })
      }
    } else {
      setError(message)
    }
    setStep("payment")
    paymentInFlightRef.current = false
  }
}
