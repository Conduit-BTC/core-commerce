// Pay now: the order goes to the merchant and the payment service takes over
// (saved wallet, browser wallet or a manual invoice), for a signed-in buyer, a
// guest with an email, or a zap out armed in the cart HUD. The checkout
// screen's own body over a CheckoutScope.
import { config } from "../../../config"
import type { CartPurchaseClaim } from "../../../protocol/cart/cart-repository-rules"
import { getCartFulfillmentLane } from "../../../protocol/cart/cart-model"
import {
  buildBuyerNote,
  buildContactNote,
  buildGuestContact,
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
  getCheckoutZapVisibility,
  isCheckoutPublicZapMode,
} from "../../../protocol/checkout/checkout-payment"
import { getCheckoutOrderPaymentTarget } from "../../../protocol/checkout/checkout-payment-target"
import { getFastCheckoutUnavailableReasons } from "../../../protocol/checkout/checkout-validation"
import type { HudZapAuthorization } from "../../../protocol/checkout/hud-zap-intent"
import { EVENT_KINDS } from "../../../protocol/kernel/kinds"
import type { PrivateMessageEvent } from "../../../protocol/messaging/model"
import type { OrderAddressValidity } from "../../../protocol/orders/model"
import { serializeOrderRumorContent } from "../../../protocol/orders/order-message"
import { orderSchema } from "../../../protocol/orders/order-schema"
import { getCartShippingDestinationEligibility } from "../../../protocol/shipping/cart-shipping-options"
import { forgetCheckoutOrderAttempt } from "../../../platform-web/storage/checkout-order-attempt-store"
import { clearCheckoutShippingSession } from "../../../platform-web/storage/checkout-session-store"
import { appendConduitClientTag } from "../../runtime/nip89-app-identity"
import { getKnownWalletPaymentConstraint } from "../../wallet/wallet-readiness"
import {
  buildZapRequestContent,
  getCheckoutZapTargetAddress,
} from "../checkout-payment"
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
  assertNoSavedOrderForPurchase,
  endFailedCheckoutSend,
  resolveCheckoutOrderAttemptAfterPaymentProgress,
  trackCheckoutHandOff,
} from "./order-attempt"
import {
  buildPayNowOrderRecord,
  getPayNowStart,
  readFreshMerchantPaymentTerms,
} from "./pay-now-steps"
import {
  checkoutRelayTimeoutMs,
  publishOrderWithinRelayTimeLimit,
  waitForSellerInbox,
} from "./relay-time-limit"
import type { CheckoutScope } from "./scope"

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
    rawCheckoutItems,
    checkoutItems,
    form: checkoutForm,
    signedBuyerPubkey,
    authMethod,
    shouldContinueBuyerSession,
    orderFirstOffered,
    isGuestCheckout,
    hasUnpricedCheckoutItems,
    checkoutShippingCost,
    selectedZapMode: checkoutMode,
    publicZapPolicy,
    zapContent,
    zapContentEdited,
    selectedPaymentTarget,
    selectedWallet,
    wallet,
    shopperPricing,
    cart,
    paymentInFlight: paymentInFlightRef,
    setError,
    setStep,
    navigate,
  } = scope
  const { shippingEligibleForFastCheckout, fastEligibilityInput } =
    scope.eligibility
  const { shipping } = scope.form
  // What the buyer reads, with order first offered where the app has it.
  const say = (message: CheckoutMessage) =>
    checkoutMessageText(message, orderFirstOffered)
  const start = getPayNowStart(scope)
  if (!start) return
  const {
    selectedMerchant,
    selectedPurchase,
    connectedBuyerIdentity,
    webLnAvailableNow,
  } = start
  let publishedOrderId: string | null = null
  let orderDelivered = false
  let guestOrderIdToClear: string | null = null
  let startOrderPostAcceptanceWork: (() => Promise<unknown>) | null = null
  let purchaseClaim: CartPurchaseClaim | null = null
  // The purchase is consumed once per order attempt, after the order was
  // delivered; a later failure must not consume it again.
  let purchaseConsumeStarted = false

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

    const requiresPublicZap = isCheckoutPublicZapMode(checkoutMode)
    const { merchantLud16, lnurlMetadata } =
      await readFreshMerchantPaymentTerms(scope, selectedMerchant)
    const freshPricingRate = await getFreshPricingRateInput(
      scope,
      checkoutItems
    )
    const checkoutAuthorization = await assertCheckoutItemsAvailable(
      scope,
      checkoutMode,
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
    const checkoutPricing = buildCheckoutPricingIntent(
      authoritativeCheckoutItems,
      freshPricingRate,
      Date.now(),
      config.pricing.rateMaxAgeMs
    )
    if (checkoutPricing.status !== "ok") {
      throw new Error(checkoutPricing.reason)
    }
    assertClaimedZapAuthorization(
      scope,
      zapAuthorization,
      checkoutPricing.totalMsats,
      authoritativeCheckoutItems
    )
    await assertNoSavedOrderForPurchase(scope, selectedPurchase)
    purchaseClaim = await cart.capturePurchase(
      selectedPurchase.id,
      rawCheckoutItems
    )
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
      checkoutPricing.totalMsats < lnurlMetadata.minSendable ||
      checkoutPricing.totalMsats > lnurlMetadata.maxSendable
    ) {
      throw new Error(
        "The merchant payment endpoint does not accept this order amount."
      )
    }
    if (requiresPublicZap && !lnurlMetadata.allowsNostr) {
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
    // The order record, saved with the order before it is sent, so Orders
    // can render it at once and payment can be handed to the service.
    const orderLifecycle = buildPayNowOrderRecord(scope, {
      orderId,
      createdAt: orderCreatedAt,
      buyerPubkey,
      buyerIdentityKind,
      merchantPubkey: selectedMerchant,
      checkoutMode,
      canAutoPay,
      merchantLightningAddress: merchantLud16,
      paymentTarget: storedPaymentTarget,
      pricing: checkoutPricing,
      zapContent: effectiveZapContent,
      shippingAddress,
      addressValidity: addressValidity.status as OrderAddressValidity,
      shippingZoneEligibility: authoritativeShippingZoneEligibility,
      purchaseClaim,
    })

    await waitForSellerInbox(scope)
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
      merchantLud16,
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
    const acceptedOrderId = await endFailedCheckoutSend(scope, {
      error: e,
      fallbackMessage: "Payment failed",
      sessionChangedMessage:
        "A delivery relay accepted this order, but the buyer session changed. Switch back and continue it from Orders.",
      publishedOrderId,
      orderDelivered,
      startOrderPostAcceptanceWork,
      guestOrderId: guestOrderIdToClear,
    })
    if (!acceptedOrderId) return
    // Once the order is delivered, later failures (like local lifecycle
    // persistence) must not return the buyer to a retry path that republishes.
    // Orders pays it: until a payment makes progress the recovery marker
    // stays, offering Continue payment there and keeping checkout from
    // sending a second order for this purchase, even if it is still in the
    // cart because consuming it failed here.
    if (purchaseClaim && !purchaseConsumeStarted)
      await cart.consumePurchase(purchaseClaim).catch(() => {})
    paymentInFlightRef.current = false

    void navigate({
      to: "/orders",
      search: {
        order: acceptedOrderId,
        counterparty: selectedMerchant,
        focus: "payment",
      },
      replace: true,
    })
  }
}
