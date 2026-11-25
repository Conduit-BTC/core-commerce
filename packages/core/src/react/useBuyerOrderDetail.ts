// One buyer order as the Orders screen shows it: the session fences, the
// payment target choice, and the payment, recovery, report, resend and reply
// actions, each wrapped so the screen shows one busy state and one error.
//
// The caller keys the component that calls this hook by buyer, merchant and
// order: the unmount cleanup and every piece of state here belong to one order.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { config } from "../config"
import { getCheckoutPaymentTargetOptions } from "../engine/shop/checkout-payment-target"
import {
  isCheckoutHandOffRunning,
  subscribeCheckoutHandOffs,
} from "../engine/shop/checkout-session/order-attempt"
import {
  getSessionGuestOrderSigningIdentity,
  isCurrentGuestOrderSigningIdentity,
  type GuestOrderSigningIdentity,
} from "../engine/shop/guest-order-identity"
import { isMerchantInvoicePaymentActionBound } from "../engine/shop/order-payment-service"
import {
  buildBuyerOrderPaymentContext,
  checkMerchantInvoiceUse,
  confirmBuyerPaymentAddressUpdate,
  continueAcceptedBuyerCheckout,
  continueBuyerPrivateFallback,
  finishAcceptedOrderRecovery,
  payBuyerMerchantInvoice,
  prepareBuyerMerchantInvoice,
  renewExpiredBuyerInvoice,
  reportBuyerExternalPayment,
  reportPriorExpiredBuyerInvoice,
  resendBuyerOrderProof,
  retryBuyerOrderPayment,
  retryStagedOrderDelivery,
  sendBuyerOrderReply,
  type BuyerOrderRow,
} from "../engine/shop/order-tracking/index"
import { fetchStoreProducts } from "../engine/shop/store-products"
import {
  getWalletDisplayLabels,
  getWalletNetworkFromLightningConfig,
  resolveWalletPaymentInstance,
} from "../engine/wallet/index"
import { getNwcPaymentReadiness } from "../engine/wallet/wallet-payment-coordinator"
import { getCheckoutPaymentTargetValue } from "../protocol/checkout/checkout-payment-target"
import type { OrderPaymentTarget } from "../protocol/checkout/model"
import type { OrderPaymentAddressUpdate } from "../protocol/checkout/order-payment-address"
import {
  deriveBuyerOrderActions,
  getPersistedRetryTarget,
} from "../protocol/orders/buyer-order-actions"
import { getDeliveryNotice } from "../protocol/orders/order-publish-rules"
import { hasWebLN } from "../wallets/webln/webln"
import { useAuth } from "./AuthContext"
import { buyerOrderQueryKeys } from "./useBuyerOrders"
import { useCart } from "./useCart"
import { useProfile } from "./useProfile"
import { useShopperPricing } from "./useShopperPricing"
import { useWallets } from "./useWallets"

export function useBuyerOrderDetail(
  row: BuyerOrderRow,
  {
    buyerPubkey,
    guestIdentity,
    accountPubkey,
    authenticatedPubkey,
    signerReady,
  }: {
    buyerPubkey: string
    guestIdentity?: GuestOrderSigningIdentity | null
    accountPubkey?: string | null
    authenticatedPubkey?: string | null
    signerReady: boolean
  }
) {
  const { vm, headerStatus } = row
  const currentViewRef = useRef(vm)
  const viewMountedRef = useRef(false)
  useLayoutEffect(() => {
    viewMountedRef.current = true
    currentViewRef.current = vm
  }, [vm])
  useLayoutEffect(
    () => () => {
      viewMountedRef.current = false
      currentViewRef.current = { ...currentViewRef.current, orderId: "" }
    },
    []
  )
  const { authGeneration, isAuthGenerationCurrent, isGuestGenerationCurrent } =
    useAuth()
  const authGenerationRef = useRef(authGeneration)
  useLayoutEffect(() => {
    authGenerationRef.current = authGeneration
  }, [authGeneration])
  const shouldContinueBuyerSession = () =>
    guestIdentity
      ? isGuestGenerationCurrent(authGeneration)
      : isAuthGenerationCurrent(authGeneration)
  function getCurrentGuestOrderIdentity(): GuestOrderSigningIdentity | null {
    const currentIdentity = guestIdentity
      ? getSessionGuestOrderSigningIdentity(vm.orderId)
      : null
    if (
      !guestIdentity ||
      !currentIdentity ||
      !isGuestGenerationCurrent(authGeneration) ||
      currentIdentity.pubkey !== guestIdentity.pubkey ||
      currentIdentity.createdAt !== guestIdentity.createdAt ||
      currentIdentity.expiresAt !== guestIdentity.expiresAt ||
      !isCurrentGuestOrderSigningIdentity(currentIdentity, {
        orderId: vm.orderId,
        merchantPubkey: row.merchantPubkey,
        pubkey: buyerPubkey,
      })
    ) {
      return null
    }
    return currentIdentity
  }
  const actionsReady = guestIdentity
    ? getCurrentGuestOrderIdentity() !== null
    : signerReady
  const shouldContinueAccountRead = () =>
    authGenerationRef.current === authGeneration
  const cart = useCart()
  const wallets = useWallets()
  const shopperPricing = useShopperPricing()
  const formatSats = (sats: number) =>
    shopperPricing.formatSatsAmount(sats).primary
  const { data: profile } = useProfile(row.merchantPubkey, {
    accountPubkey,
    authenticatedPubkey,
    shouldContinue: shouldContinueAccountRead,
    maxUnresolvedRefetches: 1,
  })
  const [busy, setBusy] = useState(false)
  const [privateFallbackOpen, setPrivateFallbackOpen] = useState(false)
  const [recoveryError, setRecoveryError] = useState<string | null>(null)
  const [paymentAddressUpdate, setPaymentAddressUpdate] =
    useState<OrderPaymentAddressUpdate | null>(null)
  const [replyText, setReplyText] = useState("")
  const [replyNotice, setReplyNotice] = useState<{
    buyerPubkey: string
    merchantPubkey: string
    orderId: string
    text: string | null
  } | null>(null)
  const persistedRetryTarget = row.lifecycle?.paymentTarget ?? null
  const persistedRetryTargetType = persistedRetryTarget?.type ?? null
  const persistedRetryWalletId =
    persistedRetryTarget?.type === "wallet"
      ? persistedRetryTarget.walletId
      : null
  const persistedRetryProviderId =
    persistedRetryTarget?.type === "wallet"
      ? persistedRetryTarget.providerId
      : null
  const [retryTarget, setRetryTarget] = useState<OrderPaymentTarget | null>(
    persistedRetryTarget
  )
  const [priorInvoiceIndex, setPriorInvoiceIndex] = useState("0")
  const queryClient = useQueryClient()
  // While this tab's checkout still hands the order over, the recovery
  // actions its marker offers wait. When it settles, the saved order is read
  // again first, so a marker the checkout cleared never shows its actions.
  const [checkoutHandOffRunning, setCheckoutHandOffRunning] = useState(() =>
    isCheckoutHandOffRunning(vm.orderId)
  )
  useEffect(() => {
    let active = true
    const settle = () => {
      void queryClient
        .invalidateQueries({
          queryKey: buyerOrderQueryKeys.lifecycles(buyerPubkey),
        })
        .finally(() => {
          if (active)
            setCheckoutHandOffRunning(isCheckoutHandOffRunning(vm.orderId))
        })
    }
    const unsubscribe = subscribeCheckoutHandOffs((orderId) => {
      if (orderId !== vm.orderId) return
      if (isCheckoutHandOffRunning(orderId)) setCheckoutHandOffRunning(true)
      else settle()
    })
    // A hand-off that settled between the first render and this subscription.
    if (checkoutHandOffRunning && !isCheckoutHandOffRunning(vm.orderId))
      settle()
    return () => {
      active = false
      unsubscribe()
    }
    // Once per order: the first render's value only catches that early end.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buyerPubkey, queryClient, vm.orderId])

  useEffect(() => {
    setRetryTarget(getPersistedRetryTarget(row.lifecycle))
    // The three saved-target fields and the order decide when to resync.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    persistedRetryProviderId,
    persistedRetryTargetType,
    persistedRetryWalletId,
    vm.orderId,
  ])

  const productsQuery = useQuery({
    queryKey: buyerOrderQueryKeys.orderProducts(
      row.merchantPubkey,
      authenticatedPubkey
    ),
    enabled: !!row.merchantPubkey,
    queryFn: ({ signal }) =>
      fetchStoreProducts(
        row.merchantPubkey,
        accountPubkey,
        authenticatedPubkey,
        () => !signal.aborted && shouldContinueAccountRead()
      ),
  })
  const productsById = useMemo(() => {
    const map = new Map<
      string,
      Awaited<ReturnType<typeof fetchStoreProducts>>["data"][number]
    >()
    for (const product of productsQuery.data?.data ?? [])
      map.set(product.id, product)
    return map
  }, [productsQuery.data])

  const walletNetwork = getWalletNetworkFromLightningConfig(
    config.lightningNetwork
  )
  const eligibleWallets = wallets.wallets.filter(
    (candidate) =>
      candidate.network === walletNetwork &&
      candidate.capabilities.includes("pay_invoice")
  )
  const eligibleWalletDisplayLabels = getWalletDisplayLabels(eligibleWallets)
  const weblnAvailable = !guestIdentity && hasWebLN()
  const retryTargetOptions = getCheckoutPaymentTargetOptions({
    eligibleWallets,
    selectedTarget: retryTarget ?? { type: "manual" },
    weblnAvailable,
  })
  const retryTargetValue = retryTarget
    ? getCheckoutPaymentTargetValue(retryTarget)
    : ""
  const retryWalletTarget = retryTarget?.type === "wallet" ? retryTarget : null
  const paymentWallet = resolveWalletPaymentInstance(wallets.wallets, {
    walletId: retryWalletTarget?.walletId,
    providerId: retryWalletTarget?.providerId,
    network: walletNetwork,
  })
  const retryWalletTargetIsStale =
    retryWalletTarget !== null && paymentWallet === null
  const nwcSnapshot =
    paymentWallet?.providerId === "nwc"
      ? wallets.nwcSnapshots[paymentWallet.id]
      : null
  const nwcReadiness =
    paymentWallet?.providerId === "nwc" && nwcSnapshot
      ? getNwcPaymentReadiness({
          snapshot: nwcSnapshot,
          walletNetwork: paymentWallet.network,
          configuredNetwork: walletNetwork,
        })
      : null
  const canTryNwc =
    !guestIdentity &&
    paymentWallet?.providerId === "nwc" &&
    nwcReadiness?.ready === true
  const selectedStoredPaymentTarget: OrderPaymentTarget | null =
    retryTarget?.type === "wallet" && !paymentWallet ? null : retryTarget

  const withBusy = useCallback(
    async (fn: () => Promise<unknown>) => {
      if (!actionsReady) {
        setRecoveryError(
          "Reconnect your signer, review this order, then try again."
        )
        return
      }
      setBusy(true)
      setRecoveryError(null)
      try {
        await fn()
      } catch (error) {
        setRecoveryError(
          error instanceof Error ? error.message : "Payment recovery failed."
        )
      } finally {
        setBusy(false)
      }
    },
    [actionsReady]
  )

  const flags = deriveBuyerOrderActions({
    vm,
    lifecycle: row.lifecycle,
    conversationMessages: row.conversation?.messages,
    checkoutHandOffRunning,
  })
  const {
    merchantInvoiceReopenEvidence,
    priorInvoiceChoices,
    showContinueAcceptedCheckout,
    canRenewExpiredInvoice,
  } = flags
  const scope = {
    orderId: vm.orderId,
    merchantPubkey: row.merchantPubkey,
    buyerPubkey,
    guestIdentity: guestIdentity ?? null,
    authenticatedPubkey: authenticatedPubkey ?? null,
    lifecycle: row.lifecycle,
    view: vm,
    flags,
    actionsReady,
    signerReady,
    shouldContinueBuyerSession,
    shouldContinueAccountRead,
    isViewMounted: () => viewMountedRef.current,
    getCurrentView: () => currentViewRef.current,
    refreshLifecycles: () =>
      queryClient.invalidateQueries({
        queryKey: buyerOrderQueryKeys.lifecycles(buyerPubkey),
      }),
    setNotice: setRecoveryError,
    requestAddressUpdate: setPaymentAddressUpdate,
  }
  const choice = {
    retryTarget,
    storedTarget: selectedStoredPaymentTarget,
    hasPaymentWallet: !!paymentWallet,
    canTryNwc,
    weblnAvailable,
    formatSats,
  }

  async function confirmPaymentAddressUpdate(): Promise<void> {
    const pending = paymentAddressUpdate
    if (!pending) return
    await confirmBuyerPaymentAddressUpdate(scope, choice, pending)
    setPaymentAddressUpdate((current) => (current === pending ? null : current))
  }

  async function continuePrivateFallback(): Promise<void> {
    await continueBuyerPrivateFallback(scope, choice)
    setPrivateFallbackOpen(false)
  }

  function beginMerchantInvoicePayment(): boolean {
    const check = checkMerchantInvoiceUse(scope)
    if (!check.ok) {
      setRecoveryError(check.reason)
      return false
    }
    if (check.clearError) setRecoveryError(null)
    return true
  }

  async function reportPriorExpiredInvoice(): Promise<void> {
    const prior =
      priorInvoiceChoices.find(
        ({ index }) => index === Number(priorInvoiceIndex)
      )?.entry ?? priorInvoiceChoices[0]?.entry
    await reportPriorExpiredBuyerInvoice(scope, prior)
  }

  const merchantInvoicePrepared =
    !!vm.merchantInvoiceAction &&
    vm.merchantInvoiceAction.status === "payable" &&
    isMerchantInvoicePaymentActionBound(
      row.lifecycle,
      vm.merchantInvoiceAction,
      merchantInvoiceReopenEvidence
    )

  const replyMutation = useMutation({
    mutationFn: () => sendBuyerOrderReply(scope, replyText),
    onSuccess: (sent) => {
      setReplyNotice({
        buyerPubkey: sent.buyerPubkey,
        merchantPubkey: sent.merchantPubkey,
        orderId: sent.orderId,
        text: getDeliveryNotice(sent.delivery, "Message"),
      })
      if (
        !sent.isCurrent() ||
        !viewMountedRef.current ||
        currentViewRef.current.orderId !== sent.orderId ||
        currentViewRef.current.merchantPubkey !== sent.merchantPubkey
      )
        return
      setReplyText((draft) => (draft === sent.draft ? "" : draft))
      void Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["buyer-messages", buyerPubkey],
        }),
        queryClient.invalidateQueries({
          queryKey: ["buyer-messages-live", buyerPubkey],
        }),
      ]).catch(() => console.warn("Could not refresh accepted order reply"))
    },
  })

  return {
    vm,
    headerStatus,
    pricing: shopperPricing,
    formatSats,
    merchantProfile: profile,
    productsById,
    actionsReady,
    busy,
    error: recoveryError,
    flags: { ...flags, merchantInvoicePrepared },
    payment: {
      target: retryTarget,
      value: retryTargetValue,
      options: retryTargetOptions,
      eligibleWallets,
      walletDisplayLabels: eligibleWalletDisplayLabels,
      weblnAvailable,
      staleWallet: retryWalletTargetIsStale,
      hasStoredTarget: !!selectedStoredPaymentTarget,
      contextReady: !!buildBuyerOrderPaymentContext(scope, choice),
      /** Connected wallets for the merchant invoice: the options without manual payment. */
      walletOptions: retryTargetOptions.filter(
        (option) => option.target.type !== "manual"
      ),
      walletReady: !!buildBuyerOrderPaymentContext(scope, choice, true),
      choose: (value: string) => {
        const option = retryTargetOptions.find(
          (candidate) => candidate.value === value
        )
        if (option) setRetryTarget(option.target)
      },
      walletsLoading: wallets.loading,
      walletsError: wallets.initializationError,
      retryWallets: wallets.retryInitialization,
    },
    addressUpdate: paymentAddressUpdate,
    dismissAddressUpdate: () => setPaymentAddressUpdate(null),
    privateFallbackOpen,
    setPrivateFallbackOpen,
    priorInvoice: { value: priorInvoiceIndex, select: setPriorInvoiceIndex },
    /** Changes when the session, account, buyer or order does; the external wallet panel re-prepares on change. */
    preparationScope: `${authGeneration}:${authenticatedPubkey ?? "guest"}:${buyerPubkey}:${vm.orderId}`,
    run: {
      payment: () =>
        withBusy(
          showContinueAcceptedCheckout
            ? () => continueAcceptedBuyerCheckout(scope, choice, cart)
            : () => retryBuyerOrderPayment(scope, choice)
        ),
      finishRecovery: () =>
        withBusy(() => finishAcceptedOrderRecovery(scope, cart)),
      retryOrderDelivery: () =>
        withBusy(() => retryStagedOrderDelivery(scope, cart)),
      renewExpiredInvoice: canRenewExpiredInvoice
        ? () => withBusy(() => renewExpiredBuyerInvoice(scope, choice))
        : undefined,
      confirmAddressUpdate: () => withBusy(confirmPaymentAddressUpdate),
      continuePrivateFallback: () => withBusy(continuePrivateFallback),
      reportExternalPayment: () =>
        withBusy(() => reportBuyerExternalPayment(scope)),
      reportPriorInvoice: () => withBusy(reportPriorExpiredInvoice),
      resendProof: () => withBusy(() => resendBuyerOrderProof(scope)),
      payMerchantInvoice: () =>
        withBusy(() => payBuyerMerchantInvoice(scope, choice)),
    },
    beginMerchantInvoicePayment,
    prepareMerchantInvoice: () => prepareBuyerMerchantInvoice(scope),
    reply: {
      text: replyText,
      setText: setReplyText,
      send: () => replyMutation.mutate(),
      sending: replyMutation.isPending,
      error:
        replyMutation.error instanceof Error
          ? replyMutation.error.message
          : replyMutation.error
            ? "Failed to send message"
            : null,
      notice:
        replyNotice?.buyerPubkey === buyerPubkey &&
        replyNotice.merchantPubkey === row.merchantPubkey &&
        replyNotice.orderId === vm.orderId
          ? replyNotice.text
          : null,
    },
  }
}
