// Order first ("Send order"): the order goes to the merchant without a
// payment; the merchant answers with an invoice in Orders. The checkout
// screen's own body over a CheckoutScope.
import {
  getStoredPurchaseBatches,
  type CartPurchaseClaim,
} from "../../../protocol/cart/cart-repository-rules"
import {
  buildContactNote,
  buildLifecycleItems,
  buildShippingAddress,
  computeAddressValidity,
  getShippingZoneEligibilityForItems,
} from "../../../protocol/checkout/checkout-form"
import { buildCheckoutPricingIntent } from "../../../protocol/checkout/checkout-payment"
import { EVENT_KINDS } from "../../../protocol/kernel/kinds"
import type { PrivateMessageEvent } from "../../../protocol/messaging/model"
import type { OrderAddressValidity } from "../../../protocol/orders/model"
import { serializeOrderRumorContent } from "../../../protocol/orders/order-message"
import { shouldPreserveCheckoutOrderAttempt } from "../../../protocol/orders/order-publish-rules"
import { orderSchema } from "../../../protocol/orders/order-schema"
import { forgetCheckoutOrderAttempt } from "../../../platform-web/storage/checkout-order-attempt-store"
import { clearCheckoutShippingSession } from "../../../platform-web/storage/checkout-session-store"
import { getOrderLifecycle } from "../../../platform-web/storage-dexie/order-lifecycle"
import { config } from "../../../config"
import { appendConduitClientTag } from "../../runtime/nip89-app-identity"
import type { StagedOrderLifecycleInput } from "../../runtime/order-relay-delivery"
import { getCheckoutReferralClaim } from "../checkout-referral"
import { publishBuyerOrderMessage } from "../order-publish"
import {
  assertCheckoutItemsAvailable,
  getFreshPricingRateInput,
} from "./authorization"
import {
  getCheckoutBuyerIdentity,
  resolveCheckoutOrderAttempt,
  trackCheckoutHandOff,
} from "./order-attempt"
import {
  checkoutRelayTimeoutMs,
  publishOrderWithinRelayTimeLimit,
  withinRelayTimeLimit,
} from "./relay-time-limit"
import type { CheckoutScope } from "./scope"

/** Send the order without paying; Orders takes over once a relay accepts it. */
export async function placeCheckoutOrder(scope: CheckoutScope): Promise<void> {
  const {
    selectedMerchant,
    selectedPurchase,
    rawCheckoutItems,
    checkoutItems,
    form: checkoutForm,
    signedBuyerPubkey,
    authMethod,
    shouldContinueBuyerSession,
    getCheckoutReferralScope,
    orderFirstOffered,
    checkoutRecoveryIsChecking,
    checkoutRecoveryBlockingMessage,
    checkoutEvidenceIsChecking,
    merchantLud16,
    cart,
    paymentInFlight: paymentInFlightRef,
    setError,
    setStep,
    validateCheckoutDetailsForSubmit,
    ensureBuyerPrivateInbox,
    navigate,
  } = scope
  // The app does not offer the order-first flow (config.checkout.flows).
  if (!orderFirstOffered) return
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
  if (!signedBuyerPubkey) {
    setError("Connect your signer to send this order. Nothing was sent.")
    return
  }
  const buyerIdentity = getCheckoutBuyerIdentity(scope)
  if (!buyerIdentity) return
  if (checkoutEvidenceIsChecking) {
    setError(
      `Wait while ${config.app.name} checks current product and fulfillment evidence.`
    )
    return
  }
  // A send is already running; the buttons say so ("Sending order…").
  if (paymentInFlightRef.current) return
  paymentInFlightRef.current = true
  const relayTimeoutMs = checkoutRelayTimeoutMs(scope)

  let publishedOrderId: string | null = null
  let orderDelivered = false
  let startOrderPostAcceptanceWork: (() => Promise<unknown>) | null = null

  let purchaseClaim: CartPurchaseClaim | null = null

  setError(null)
  setStep("signing")

  try {
    // Best effort: past the limit the order goes on without the inbox.
    await withinRelayTimeLimit(
      ensureBuyerPrivateInbox(),
      () => undefined,
      relayTimeoutMs
    )
    const freshPricingRate = await getFreshPricingRateInput(
      scope,
      checkoutItems
    )
    const checkoutAuthorization = await assertCheckoutItemsAvailable(
      scope,
      "order_first",
      freshPricingRate
    )
    const authoritativeCheckoutItems = checkoutAuthorization.items
    const checkoutPricing = buildCheckoutPricingIntent(
      authoritativeCheckoutItems,
      freshPricingRate
    )
    if (checkoutPricing.status !== "ok") {
      throw new Error(checkoutPricing.reason)
    }
    purchaseClaim = await cart.capturePurchase(
      selectedPurchase.id,
      rawCheckoutItems
    )
    const orderTotalSats = checkoutPricing.totalSats

    const orderId = crypto.randomUUID()
    publishedOrderId = orderId
    const buyerPubkey = buyerIdentity.pubkey
    const buyerIdentityKind = "signed_in" as const
    const orderCreatedAt = Date.now()
    const currency = "SATS"
    const items = checkoutPricing.items

    const payload = {
      id: orderId,
      merchantPubkey: selectedMerchant,
      buyerPubkey,
      buyerIdentityKind,
      items,
      subtotal: orderTotalSats,
      currency,
      shippingCostSats:
        checkoutPricing.shippingCost.status === "manual"
          ? undefined
          : checkoutPricing.shippingCost.totalSats,
      shippingCostStatus: checkoutPricing.shippingCost.status,
      shippingAddress: buildShippingAddress(checkoutForm),
      note: buildContactNote(checkoutForm),
      createdAt: orderCreatedAt,
    }
    const validatedPayload = orderSchema.parse(payload)
    const rumor = {
      id: "",
      pubkey: buyerPubkey,
      kind: 16,
      tags: [],
      content: "",
    } as PrivateMessageEvent
    rumor.kind = EVENT_KINDS.ORDER
    rumor.created_at = Math.floor(Date.now() / 1000)
    rumor.tags = [
      ["p", selectedMerchant],
      ["type", "order"],
      ["order", orderId],
      ["amount", String(orderTotalSats)],
      ["currency", currency],
    ]
    for (const item of checkoutPricing.items) {
      rumor.tags.push(["item", item.productId, String(item.quantity)])
      if (item.shippingOptionId) {
        rumor.tags.push(["shipping", item.shippingOptionId])
      }
    }
    rumor.tags = appendConduitClientTag(rumor.tags, "market")
    rumor.content = serializeOrderRumorContent({
      ...payload,
      ...validatedPayload,
    })

    const shippingAddress = buildShippingAddress(checkoutForm)
    const addressValidity = computeAddressValidity(
      checkoutForm,
      shippingAddress
    )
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
      checkoutMode: "pay_later",
      merchantLightningAddress: merchantLud16 ?? undefined,
      items: buildLifecycleItems(items),
      itemSubtotalSats: checkoutPricing.itemSubtotalSats,
      shippingCostSats:
        checkoutPricing.shippingCost.status === "manual"
          ? 0
          : checkoutPricing.shippingCost.totalSats,
      totalSats: orderTotalSats,
      totalMsats: orderTotalSats * 1000,
      currency: "SATS",
      shippingAddress: shippingAddress ?? undefined,
      contactNote: buildContactNote(checkoutForm),
      guestContact: undefined,
      addressValidity: addressValidity.status as OrderAddressValidity,
      shippingZoneEligibility: getShippingZoneEligibilityForItems(
        checkoutForm,
        authoritativeCheckoutItems
      ),
      checkoutPurchase: getStoredPurchaseBatches(purchaseClaim),
    }

    setStep("sending")

    const delivery = await publishOrderWithinRelayTimeLimit(
      (gate) =>
        (scope.deps?.publishBuyerOrderMessage ?? publishBuyerOrderMessage)(
          rumor,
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
    startOrderPostAcceptanceWork = delivery.startPostAcceptanceWork ?? null
    orderDelivered = true
    // Merchant delivery ends the contact draft's lifetime.
    clearCheckoutShippingSession()

    if (!shouldContinueBuyerSession()) {
      throw new Error(
        "Order delivery stopped after relay acceptance because the buyer session changed."
      )
    }

    void startOrderPostAcceptanceWork?.()
    paymentInFlightRef.current = false

    void navigate({
      to: "/orders",
      search: { order: orderId, counterparty: selectedMerchant },
      replace: true,
    })
    // The session check above is the last one: nothing is awaited between it
    // and the consume, and once the purchase is consumed the marker goes as
    // well. On failure the durable recovery marker remains available in Orders.
    trackCheckoutHandOff(
      orderId,
      (async () => {
        if (purchaseClaim) await cart.consumePurchase(purchaseClaim)
        await resolveCheckoutOrderAttempt(orderId)
      })()
    )
  } catch (e) {
    void startOrderPostAcceptanceWork?.()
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
        "A merchant relay accepted this order, but checkout stopped because the buyer session changed. Switch back to the original session and open Orders; do not submit another order."
      )
      setStep("payment")
      paymentInFlightRef.current = false
      return
    }
    if (acceptedOrder && publishedOrderId) {
      // As the hand-off: the marker is cleared only once the purchase is
      // consumed; otherwise Orders offers to finish saving the order.
      const consumed = purchaseClaim
        ? await cart.consumePurchase(purchaseClaim).then(
            () => true,
            () => false
          )
        : true
      if (consumed)
        await resolveCheckoutOrderAttempt(publishedOrderId).catch(() => {})
      paymentInFlightRef.current = false

      void navigate({
        to: "/orders",
        search: { order: publishedOrderId, counterparty: selectedMerchant },
        replace: true,
      })
      return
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
      setError(e instanceof Error ? e.message : "Failed to send order")
    }
    if (!stagedOrder && !preserveExactOrderAttempt && publishedOrderId) {
      forgetCheckoutOrderAttempt(publishedOrderId)
    }
    setStep("payment")
    paymentInFlightRef.current = false
  }
}
