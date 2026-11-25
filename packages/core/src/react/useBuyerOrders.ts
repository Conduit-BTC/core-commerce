// The buyer's orders: signer and guest session, the saved lifecycles and the
// inbox conversations joined into rows, refresh on focus and at payment lease
// expiry, public receipt observers, and the merchants' profiles.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { useQuery } from "@tanstack/react-query"
import { clearProtectedReadAuthenticationSuppression } from "../engine/account/protected-read-authorization"
import {
  deriveProtectedReadPresentationState,
  holdProtectedReadStateWhileOpening,
  isCommerceInboxFirstReadRunning,
  prepareProtectedReadRefreshState,
  type ProtectedReadPresentationState,
} from "../engine/runtime/protected-read-state"
import { getSessionGuestOrderSigningIdentity } from "../engine/shop/guest-order-identity"
import {
  buildBuyerOrderRows,
  expireGuestOrderSession,
  loadBuyerOrderLifecycles,
  resumeBuyerReceiptObservers,
} from "../engine/shop/order-tracking/index"
import { getNextOrderPaymentLeaseExpiry } from "../protocol/checkout/order-payment-recovery"
import { useAuth } from "./AuthContext"
import { useConduitSession } from "./ConduitSessionContext"
import { useCommerceInbox } from "./useCommerceInbox"
import { useInboxDeclaration } from "./useInboxDeclaration"
import { useProfiles } from "./useProfiles"

/**
 * The buyer order query keys, shared by the three buyer order hooks. The
 * two-part keys are prefixes: invalidating one refreshes every key under it.
 */
export const buyerOrderQueryKeys = {
  lifecycles: (buyerPubkey: string) => ["order-lifecycles", buyerPubkey],
  lifecycleList: (buyerPubkey: string | null, orderId: string | undefined) => [
    "order-lifecycles",
    buyerPubkey ?? "none",
    orderId ?? "all",
  ],
  paymentAttempts: (orderId: string) => ["buyer-payment-attempt", orderId],
  paymentAttempt: (
    orderId: string | undefined,
    buyerPubkey: string | null,
    merchantPubkey: string | undefined
  ) => [
    "buyer-payment-attempt",
    orderId ?? "none",
    buyerPubkey,
    merchantPubkey,
  ],
  orderProducts: (
    merchantPubkey: string,
    authenticatedPubkey: string | null | undefined
  ) => [
    "selected-order-products",
    merchantPubkey,
    authenticatedPubkey ?? "guest",
  ],
}

export type BuyerOrders = ReturnType<typeof useBuyerOrders>

/** `orderId` is the order the URL asks for; a guest session can open only that one. */
export function useBuyerOrders({
  orderId: selectedFromUrl,
}: {
  orderId: string | undefined
}) {
  const { accountPubkey, authGeneration, pubkey, signerReadiness, status } =
    useAuth()
  const authGenerationRef = useRef(authGeneration)
  useLayoutEffect(() => {
    authGenerationRef.current = authGeneration
  }, [authGeneration])
  const signerConnected =
    signerReadiness === "ready" &&
    status === "connected" &&
    !!accountPubkey &&
    pubkey === accountPubkey
  const hasAccount = !!accountPubkey
  const [, setGuestSessionEpoch] = useState(0)
  const guestIdentity =
    !hasAccount && selectedFromUrl
      ? getSessionGuestOrderSigningIdentity(selectedFromUrl)
      : null
  const activeBuyerPubkey = accountPubkey ?? guestIdentity?.pubkey ?? null
  useEffect(() => {
    if (!guestIdentity) return
    const delayMs = Math.max(0, guestIdentity.expiresAt - Date.now())
    const timer = window.setTimeout(() => {
      expireGuestOrderSession(guestIdentity.orderId)
      // Hide cached guest payment projections immediately, not after DB pruning.
      setGuestSessionEpoch((epoch) => epoch + 1)
    }, delayMs)
    return () => window.clearTimeout(timer)
  }, [guestIdentity])
  const lifecyclesQuery = useQuery({
    queryKey: buyerOrderQueryKeys.lifecycleList(
      activeBuyerPubkey,
      selectedFromUrl
    ),
    enabled: !!activeBuyerPubkey,
    queryFn: () =>
      loadBuyerOrderLifecycles({
        buyerPubkey: activeBuyerPubkey,
        hasAccount,
        orderId: selectedFromUrl,
        guestIdentity,
      }),
    refetchInterval: 30_000,
  })
  const inbox = useCommerceInbox(activeBuyerPubkey, signerConnected)
  // Checkout sets up a missing private inbox when it can. This notice covers
  // the cases it leaves alone: incomplete lookups, repairs, a declined signer.
  const session = useConduitSession()
  const replyInboxReadiness = useInboxDeclaration(accountPubkey, {
    enabled: signerConnected && session.relaySettingsReady,
    relayScope: session.relayScope,
  })
  const messagesQuery = inbox.buyer
  const { syncRecent } = inbox

  const refetchAll = useCallback(
    async (fresh = true) => {
      const refreshes: Promise<unknown>[] = [lifecyclesQuery.refetch()]
      if (signerConnected && activeBuyerPubkey) {
        clearProtectedReadAuthenticationSuppression(activeBuyerPubkey)
        refreshes.push(fresh ? messagesQuery.refetch() : syncRecent())
      }
      await Promise.all(refreshes)
    },
    [
      activeBuyerPubkey,
      lifecyclesQuery,
      messagesQuery,
      syncRecent,
      signerConnected,
    ]
  )

  useEffect(() => {
    const refetchAfterResume = () => {
      if (document.visibilityState === "hidden") return
      // Automatic resume joins an active read; only explicit Refresh queues one.
      void refetchAll(false)
    }

    window.addEventListener("focus", refetchAfterResume)
    window.addEventListener("online", refetchAfterResume)
    document.addEventListener("visibilitychange", refetchAfterResume)
    return () => {
      window.removeEventListener("focus", refetchAfterResume)
      window.removeEventListener("online", refetchAfterResume)
      document.removeEventListener("visibilitychange", refetchAfterResume)
    }
  }, [refetchAll])

  const conversations = useMemo(
    () => messagesQuery.data?.data ?? [],
    [messagesQuery.data]
  )
  const messagesMeta = messagesQuery.data?.meta
  // Right after checkout the inbox is often still on its first read, or
  // opening the copies of what this tab just sent: neither is a missing
  // order update, so neither says so (2026-11-25 paid-run finding).
  const currentReadState = deriveProtectedReadPresentationState({
    visibleCount: conversations.length,
    pending: signerConnected && messagesQuery.isPending,
    firstReadRunning:
      signerConnected && isCommerceInboxFirstReadRunning(inbox.snapshot),
    error: messagesQuery.error,
    meta: messagesMeta,
  })
  const opening =
    signerConnected && !!inbox.snapshot?.pending && !messagesQuery.error
  const [settledReadState, setSettledReadState] = useState<{
    buyerPubkey: string | null
    state: ProtectedReadPresentationState
  } | null>(null)
  useEffect(() => {
    if (!opening)
      setSettledReadState({
        buyerPubkey: activeBuyerPubkey,
        state: currentReadState,
      })
  }, [activeBuyerPubkey, currentReadState, opening])
  const protectedOrdersReadState = holdProtectedReadStateWhileOpening({
    opening,
    settled:
      settledReadState?.buyerPubkey === activeBuyerPubkey
        ? settledReadState.state
        : null,
    current: currentReadState,
  })
  const ordersRefreshState = prepareProtectedReadRefreshState({
    protectedReadState: protectedOrdersReadState,
    protectedReadRefreshing: messagesQuery.isFetching,
    protectedReadPaused: messagesQuery.isPaused,
    additionalSources: [
      {
        refreshing: lifecyclesQuery.isFetching,
        stale: lifecyclesQuery.isError || lifecyclesQuery.isPaused,
      },
    ],
  })
  const lifecycles = useMemo(
    () => lifecyclesQuery.data ?? [],
    [lifecyclesQuery.data]
  )
  const refetchLifecycles = lifecyclesQuery.refetch
  useEffect(() => {
    const nextLeaseExpiry = getNextOrderPaymentLeaseExpiry(lifecycles)
    if (nextLeaseExpiry === null) return

    const timer = window.setTimeout(
      () => {
        void refetchLifecycles()
      },
      Math.max(0, nextLeaseExpiry - Date.now() + 50)
    )
    return () => window.clearTimeout(timer)
  }, [lifecycles, refetchLifecycles])

  useEffect(() => {
    const resumeReceiptObservers = () => {
      if (document.visibilityState === "hidden") return
      resumeBuyerReceiptObservers({
        lifecycles,
        guestIdentity,
        signerConnected,
        buyerPubkey: activeBuyerPubkey,
        shouldContinue: () => authGenerationRef.current === authGeneration,
      })
    }

    resumeReceiptObservers()
    window.addEventListener("focus", resumeReceiptObservers)
    document.addEventListener("visibilitychange", resumeReceiptObservers)
    return () => {
      window.removeEventListener("focus", resumeReceiptObservers)
      document.removeEventListener("visibilitychange", resumeReceiptObservers)
    }
  }, [
    activeBuyerPubkey,
    authGeneration,
    guestIdentity,
    lifecycles,
    signerConnected,
  ])

  const orders = useMemo(
    () => buildBuyerOrderRows(activeBuyerPubkey, lifecycles, conversations),
    [activeBuyerPubkey, conversations, lifecycles]
  )

  const merchantPubkeys = useMemo(
    () =>
      Array.from(new Set(orders.map((o) => o.merchantPubkey).filter(Boolean))),
    [orders]
  )
  const merchantProfilesQuery = useProfiles(merchantPubkeys, {
    accountPubkey: hasAccount ? activeBuyerPubkey : null,
    authenticatedPubkey: signerConnected ? activeBuyerPubkey : null,
    shouldContinue: () => authGenerationRef.current === authGeneration,
    enabled: merchantPubkeys.length > 0,
    priority: "background",
    refetchUnresolvedMs: 12_000,
    maxUnresolvedRefetches: 1,
  })

  return {
    buyerPubkey: activeBuyerPubkey,
    hasAccount,
    signerConnected,
    guestIdentity,
    authGeneration,
    rows: orders,
    lifecyclesPending: lifecyclesQuery.isPending,
    refetchLifecycles,
    /** Spread into `<CommerceInboxRecovery>`. */
    inbox,
    messagesPending: messagesQuery.isPending,
    messagesRefetching: messagesQuery.isRefetching,
    protectedReadState: protectedOrdersReadState,
    decryptFailureCount: messagesMeta?.decryptFailures?.length ?? 0,
    refreshState: ordersRefreshState,
    refetchAll,
    replyInboxStatus: signerConnected ? replyInboxReadiness.status : null,
    merchantProfiles: merchantProfilesQuery.data,
  }
}
