// The seller's orders: the signer session and its fences, the invoice inputs
// that do not depend on the selected order (BTC rate, merchant profile,
// browser wallet), the inbox conversations, the buyers' profiles and the
// listings behind every loaded order.
//
// The Orders screen calls this hook before it selects an order, then
// useMerchantOrder, useMerchantOrderStock and useMerchantOrderActions; the
// effects keep the order they had in the screen.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { clearProtectedReadAuthenticationSuppression } from "../engine/account/protected-read-authorization"
import { getProductsByIds } from "../engine/catalog/commerce"
import type { MerchantOrderAuthority } from "../engine/merchant/fulfilment/index"
import {
  deriveProtectedReadPresentationState,
  prepareProtectedReadRefreshState,
} from "../engine/runtime/protected-read-state"
import { getProductImageCandidates } from "../protocol/catalog/product-event"
import {
  getMerchantConversationCommunication,
  getMerchantOrderSummary,
  isMerchantConversationActiveFulfillment,
  isMerchantGuestOrder,
} from "../protocol/orders/merchant-order-phase"
import { hasWebLN } from "../wallets/webln/webln"
import { useAuth } from "./AuthContext"
import { useConduitSession } from "./ConduitSessionContext"
import { useBtcUsdRate } from "./useBtcUsdRate"
import { useCommerceInbox } from "./useCommerceInbox"
import { useInboxDeclaration } from "./useInboxDeclaration"
import { useProfile } from "./useProfile"
import { useProfiles } from "./useProfiles"

/**
 * The seller order query keys, shared by the seller order hooks. The
 * `merchantProducts` keys are also written by the merchant Products screen;
 * `allOrderProducts`, `acceptedInventoryForOrder` and `pendingInvoices` are
 * prefixes of the keys above them (`acceptedInventoryForOrder` of both
 * accepted-inventory keys).
 */
export const merchantOrderQueryKeys = {
  orderProducts: (
    relayScope: string | null | undefined,
    merchantPubkey: string | null,
    productIds: string[]
  ) => [
    "order-products",
    relayScope ?? "no-relay-scope",
    merchantPubkey ?? "anonymous",
    productIds,
  ],
  allOrderProducts: () => ["order-products"],
  merchantProducts: (merchantPubkey: string | null) => [
    "merchant-products",
    merchantPubkey ?? "none",
  ],
  merchantProductsLive: (merchantPubkey: string | null) => [
    "merchant-products-live",
    merchantPubkey ?? "none",
  ],
  orderMessages: (merchantPubkey: string | null) => [
    "merchant-order-messages",
    merchantPubkey ?? "none",
  ],
  orderMessagesLive: (merchantPubkey: string | null) => [
    "merchant-order-messages-live",
    merchantPubkey ?? "none",
  ],
  stockJournal: (
    merchantPubkey: string | null,
    orderId: string | undefined
  ) => ["merchant-order-stock-journal", merchantPubkey, orderId],
  acceptedInventory: (
    merchantPubkey: string | null,
    orderId: string | undefined,
    orderMessageId: string | undefined
  ) => ["merchant-accepted-inventory", merchantPubkey, orderId, orderMessageId],
  acceptedInventoryPublication: (
    merchantPubkey: string | null,
    orderId: string | undefined,
    acceptedAt: number | undefined
  ) => [
    "merchant-accepted-inventory",
    merchantPubkey,
    orderId,
    "publication",
    acceptedAt,
  ],
  acceptedInventoryForOrder: (merchantPubkey: string, orderId: string) => [
    "merchant-accepted-inventory",
    merchantPubkey,
    orderId,
  ],
  pendingInvoice: (token: string) => ["merchant-pending-invoice", token],
  pendingInvoices: () => ["merchant-pending-invoice"],
}

// Cap how many recent orders' product listings we resolve for search, so the
// batched relay read stays bounded on large inboxes.
const ORDER_SEARCH_PRODUCT_CAP = 100

export type MerchantOrders = ReturnType<typeof useMerchantOrders>

export function useMerchantOrders() {
  const {
    accountPubkey,
    pubkey: signerPubkey,
    status,
    authGeneration,
    isAuthGenerationCurrent,
    remoteSignerRecovery,
    signerReadiness,
    connect,
  } = useAuth()
  const pubkey = accountPubkey
  const mountedRef = useRef(true)
  const orderAuthorityRef = useRef({
    accountPubkey,
    authGeneration,
    signerPubkey,
    signerReadiness,
  })
  useLayoutEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  useLayoutEffect(() => {
    orderAuthorityRef.current = {
      accountPubkey,
      authGeneration,
      signerPubkey,
      signerReadiness,
    }
  }, [accountPubkey, authGeneration, signerPubkey, signerReadiness])
  const isCurrentOrderAccount = (ownerPubkey: string) =>
    mountedRef.current &&
    orderAuthorityRef.current.accountPubkey === ownerPubkey
  const isCurrentOrderOwner = (ownerPubkey: string, generation: number) => {
    const current = orderAuthorityRef.current
    return (
      isCurrentOrderAccount(ownerPubkey) &&
      isAuthGenerationCurrent(generation) &&
      current.authGeneration === generation
    )
  }
  const isCurrentOrderSigner = (ownerPubkey: string, generation: number) => {
    const current = orderAuthorityRef.current
    return (
      isCurrentOrderOwner(ownerPubkey, generation) &&
      current.signerPubkey === ownerPubkey &&
      current.signerReadiness === "ready"
    )
  }
  const captureFreshOrderAuthority = (): MerchantOrderAuthority => {
    const current = orderAuthorityRef.current
    if (
      !current.accountPubkey ||
      current.signerPubkey !== current.accountPubkey ||
      current.signerReadiness !== "ready" ||
      !isAuthGenerationCurrent(current.authGeneration)
    ) {
      throw new Error("Merchant signer is not connected")
    }
    return {
      accountPubkey: current.accountPubkey,
      authGeneration: current.authGeneration,
    }
  }
  const isCurrentOrderAction = (authority: MerchantOrderAuthority) =>
    isCurrentOrderSigner(authority.accountPubkey, authority.authGeneration)
  const session = useConduitSession()
  const signerConnected =
    signerReadiness === "ready" &&
    !!accountPubkey &&
    signerPubkey === accountPubkey
  const hasAccount = !!accountPubkey
  const authenticatedPubkey = signerConnected ? signerPubkey : null
  const btcUsdRateQuery = useBtcUsdRate()
  const btcUsdRate = btcUsdRateQuery.data ?? null
  const queryClient = useQueryClient()
  const merchantProfileQuery = useProfile(pubkey, {
    accountPubkey: pubkey,
    authenticatedPubkey,
    shouldContinue: () =>
      !!pubkey && isCurrentOrderOwner(pubkey, authGeneration),
  })
  const [weblnAvailable, setWeblnAvailable] = useState(false)

  useEffect(() => {
    // Detect WebLN (Alby extension) — may load after page render
    const check = () => setWeblnAvailable(hasWebLN())
    check()
    const timer = setTimeout(check, 1000)
    return () => clearTimeout(timer)
  }, [])

  // Orders reads stay permissive without a NIP-17 declaration (CND-208);
  // this banner only reports readiness and links to Network for repair.
  const inboxReadiness = useInboxDeclaration(pubkey, {
    enabled: signerConnected && session.relaySettingsReady,
    relayScope: session.relayScope,
  })

  const inbox = useCommerceInbox(pubkey, signerConnected)
  const ordersQuery = inbox.merchant
  const isOrdersInitialHydration = signerConnected && ordersQuery.isPending
  const refetchOrders = ordersQuery.refetch

  const handleRefresh = useCallback(async () => {
    if (!signerConnected || !pubkey) return
    clearProtectedReadAuthenticationSuppression(pubkey)
    await refetchOrders()
  }, [pubkey, refetchOrders, signerConnected])

  const conversations = useMemo(
    () => ordersQuery.data?.data ?? [],
    [ordersQuery.data]
  )
  const ordersMeta = ordersQuery.data?.meta
  const protectedOrdersReadState = deriveProtectedReadPresentationState({
    visibleCount: conversations.length,
    pending: signerConnected && ordersQuery.isPending,
    error: ordersQuery.error,
    meta: ordersMeta,
  })
  const ordersRefreshState = prepareProtectedReadRefreshState({
    protectedReadState: protectedOrdersReadState,
    protectedReadRefreshing: ordersQuery.isFetching,
    protectedReadPaused: ordersQuery.isPaused,
  })
  const protectedOrderCountsUnavailable =
    conversations.length === 0 && protectedOrdersReadState !== "complete"
  const buyerPubkeys = useMemo(
    () =>
      Array.from(
        new Set(
          conversations
            .filter((conversation) => !isMerchantGuestOrder(conversation))
            .map((conversation) => conversation.buyerPubkey)
            .filter(Boolean)
        )
      ),
    [conversations]
  )
  const buyerProfilesQuery = useProfiles(buyerPubkeys, {
    accountPubkey: pubkey,
    authenticatedPubkey,
    shouldContinue: () =>
      !!pubkey && isCurrentOrderOwner(pubkey, authGeneration),
    enabled: hasAccount && !isOrdersInitialHydration && buyerPubkeys.length > 0,
    priority: "background",
    refetchUnresolvedMs: 12_000,
    maxUnresolvedRefetches: 1,
  })

  const buyerProfiles = buyerProfilesQuery.data

  // Order messages carry no image and no reliable title, so resolve each item
  // from its product listing (addressId). One batched relay read covers every
  // loaded order (bounded to the most recent), and feeds both the selected
  // order's name/image and item search (title, description, tags).
  const allOrderProductIds = useMemo(() => {
    const ids = new Set<string>()
    for (const conversation of conversations) {
      for (const message of conversation.messages ?? []) {
        if (message.type !== "order") continue
        for (const item of message.payload.items) {
          if (item.productId) ids.add(item.productId)
        }
      }
      if (ids.size >= ORDER_SEARCH_PRODUCT_CAP) break
    }
    return [...ids].sort().slice(0, ORDER_SEARCH_PRODUCT_CAP)
  }, [conversations])

  const orderProductsQuery = useQuery({
    queryKey: merchantOrderQueryKeys.orderProducts(
      session.relayScope,
      pubkey,
      allOrderProductIds
    ),
    enabled: hasAccount && allOrderProductIds.length > 0,
    queryFn: ({ signal }) =>
      getProductsByIds(allOrderProductIds, {
        includeMarketHidden: true,
        accountPubkey: pubkey,
        authenticatedPubkey,
        shouldContinue: () =>
          !signal.aborted &&
          !!pubkey &&
          isCurrentOrderOwner(pubkey, authGeneration),
      }),
    staleTime: 5 * 60_000,
  })

  const productLookup = useMemo(() => {
    const map = new Map<
      string,
      {
        title: string
        imageUrl?: string
        format: "physical" | "digital"
      }
    >()
    for (const record of orderProductsQuery.data?.data ?? []) {
      if (record.product.pubkey !== pubkey) continue
      map.set(record.addressId, {
        title: record.product.title,
        imageUrl: getProductImageCandidates(record.product)[0]?.url,
        format: record.product.format,
      })
    }
    return map
  }, [orderProductsQuery.data, pubkey])

  // Searchable text (name + description + tags) per resolved product listing,
  // populated once the listings load; search falls back to order-message item
  // titles until then.
  const productSearchIndex = useMemo(() => {
    const map = new Map<string, string>()
    for (const record of orderProductsQuery.data?.data ?? []) {
      map.set(
        record.addressId,
        [
          record.product.title,
          record.product.summary ?? "",
          record.product.tags.join(" "),
          record.product.location ?? "",
        ]
          .join(" ")
          .toLowerCase()
      )
    }
    return map
  }, [orderProductsQuery.data])

  const awaitingInvoiceCount = useMemo(
    () =>
      conversations.filter((conversation) => {
        const summary = getMerchantOrderSummary(conversation)
        if (
          getMerchantConversationCommunication(conversation) !==
          "nostr_replyable"
        ) {
          return false
        }
        return (
          !summary.invoiceSent &&
          !summary.paymentProofReceived &&
          !summary.externalPaymentReportReceived &&
          !summary.paymentConfirmed
        )
      }).length,
    [conversations]
  )
  const activeFulfillmentCount = useMemo(
    () =>
      conversations.filter((conversation) =>
        isMerchantConversationActiveFulfillment(conversation)
      ).length,
    [conversations]
  )

  const invalidateOrderQueries = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: merchantOrderQueryKeys.orderMessages(pubkey),
      }),
      queryClient.invalidateQueries({
        queryKey: merchantOrderQueryKeys.orderMessagesLive(pubkey),
      }),
    ])
  }, [pubkey, queryClient])

  const invalidateProductQueries = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: merchantOrderQueryKeys.allOrderProducts(),
      }),
      queryClient.invalidateQueries({
        queryKey: merchantOrderQueryKeys.merchantProducts(pubkey),
      }),
      queryClient.invalidateQueries({
        queryKey: merchantOrderQueryKeys.merchantProductsLive(pubkey),
      }),
    ])
  }, [pubkey, queryClient])

  return {
    pubkey,
    signerPubkey,
    signerConnected,
    hasAccount,
    authenticatedPubkey,
    authGeneration,
    signerReadiness,
    status,
    remoteSignerRecovery,
    connect,
    isCurrentOrderAccount,
    isCurrentOrderOwner,
    captureFreshOrderAuthority,
    isCurrentOrderAction,
    session,
    queryClient,
    /** Invoice inputs that do not depend on the selected order. */
    btcUsdRate,
    merchantProfileQuery,
    weblnAvailable,
    /** Spread into `<CommerceInboxRecovery>`. */
    inbox,
    inboxReadiness,
    ordersQuery,
    isOrdersInitialHydration,
    conversations,
    ordersMeta,
    protectedOrdersReadState,
    ordersRefreshState,
    protectedOrderCountsUnavailable,
    handleRefresh,
    buyerProfilesQuery,
    buyerProfiles,
    orderProductsQuery,
    productLookup,
    productSearchIndex,
    awaitingInvoiceCount,
    activeFulfillmentCount,
    invalidateOrderQueries,
    invalidateProductQueries,
  }
}
