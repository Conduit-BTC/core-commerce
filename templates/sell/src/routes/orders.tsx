import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { useCallback, useEffect, useMemo, useState } from "react"
import {
  getOrderConversationId,
  buildOrderStatusTimeline,
  config,
  decodeLightningInvoiceAmount,
  formatNpub,
  getCurrencyAmountStep,
  getLightningNetworkMismatchMessage,
  getPaymentEvidenceLabel,
  isInvoiceCompatibleWithCurrentNetwork,
  normalizeSafeHttpUrl,
  pubkeyToNpub,
  type MerchantConversationSummary,
  type Profile,
  useAuth,
  useNip05Verification,
  useShopperTrustEvidence,
  getMerchantConversationQueue,
  getMerchantOrderSelection,
  isMerchantGuestOrder,
  sortMerchantConversations,
  type MerchantOrderSort,
  type OrderQueueTab,
  type MerchantInvoiceActionSource,
  INVOICE_CURRENCY_OPTIONS,
  ORDER_NOTE_MAX_LENGTH,
  type AcceptedOrderNotice,
  useMerchantOrder,
  useMerchantOrderActions,
  useMerchantOrderStock,
  useMerchantOrders,
} from "@conduit-markets/core"

import {
  CommerceInboxRecovery,
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  getStoreTipMessage,
  Input,
  Label,
  MessagingReadinessNotice,
  toMessagingReadinessNoticeState,
  OrderMessagesWidget,
  ProtectedInboxNotice,
  RefreshChip,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  SignerRecoveryNotice,
  StatusPill,
  StatusStepper,
  cn,
} from "@conduit-markets/ui"
import { requireAuth } from "../lib/auth"
import { OrderCardScroller } from "../components/OrderCardScroller"
import { BuyerAvatar, OrderListItem } from "../components/OrderListItem"
import { OrderItemsCard } from "../components/OrderItemsCard"
import { MerchantProjectTip } from "../components/MerchantProjectTip"
import { ShopperTrustCard } from "../components/ShopperTrustCard"
import {
  getMerchantBuyerDisplayName,
  getMerchantConversationStatusDisplay,
  ORDER_PHASE_OPTIONS,
  ORDER_SORT_OPTIONS,
} from "../lib/order-phase"
import {
  readMerchantOrderSort,
  saveMerchantOrderSort,
} from "../lib/order-sort-preference"
import { parseMerchantOrderSearch } from "../lib/order-search"
import {
  getMerchantOrderCancellationCopy,
  getSentInvoiceBlockedNotice,
} from "../lib/order-action-view"
import { formatMerchantOrderAmount } from "../lib/order-summary-display"
import { Check, ChevronRight, Copy, MessageCircle, Search } from "lucide-react"
import { OrderStockPanel } from "../components/OrderStockPanel"

function MerchantOrderSendNotice({ notice }: { notice: AcceptedOrderNotice }) {
  const { delivery, label } = notice
  if (delivery.localHistory === "unavailable")
    return (
      <p
        role="alert"
        className="rounded-md border border-warning/30 bg-warning/10 p-3 text-sm text-[var(--warning-text)]"
      >
        {label} was accepted by a relay, but it could not be saved on this
        device. Do not send it again.
      </p>
    )
  if (delivery.checkpointFailure)
    return (
      <p
        role="alert"
        className="rounded-md border border-warning/30 bg-warning/10 p-3 text-sm text-[var(--warning-text)]"
      >
        {label} was accepted and saved on this device, but its delivery status
        could not be saved. Do not send it again.
      </p>
    )
  if (delivery.selfCopy === "complete") return null
  return (
    <p
      role="status"
      className="rounded-md border border-warning/30 bg-warning/10 p-3 text-sm text-[var(--warning-text)]"
    >
      {label} was accepted and saved on this device. Sync to your other devices
      is incomplete.
    </p>
  )
}

export const Route = createFileRoute("/orders")({
  validateSearch: parseMerchantOrderSearch,
  beforeLoad: () => {
    requireAuth()
  },
  component: OrdersPage,
})

const panelCard =
  "rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-5"

function CopyInline({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false)
  return (
    // eslint-disable-next-line no-restricted-syntax -- Legacy control; adopt @conduit-markets/ui when this surface changes.
    <button
      type="button"
      aria-label={label}
      onClick={() => {
        void navigator.clipboard?.writeText(value)
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1200)
      }}
      className="text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
    >
      {copied ? (
        <Check className="h-3.5 w-3.5" />
      ) : (
        <Copy className="h-3.5 w-3.5" />
      )}
    </button>
  )
}

function DetailRow({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[var(--text-secondary)]">{label}</span>
      <span className="flex items-center gap-2 text-[var(--text-primary)]">
        {children}
      </span>
    </div>
  )
}

function SearchBox({
  value,
  onChange,
}: {
  value: string
  onChange: (value: string) => void
}) {
  return (
    <div className="relative mt-3">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
      {/* eslint-disable-next-line no-restricted-syntax -- Legacy control; adopt @conduit-markets/ui when this surface changes. */}
      <input
        aria-label="Search orders"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Search orders"
        className="h-11 w-full rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] pl-9 pr-3 text-sm text-[var(--text-primary)] outline-none transition-colors placeholder:text-[var(--text-muted)] focus:border-primary-500 focus:ring-2 focus:ring-primary-500/30"
      />
    </div>
  )
}

function emptyOrdersLabel(query: string, phase: OrderQueueTab): string {
  if (query) return `No orders match "${query}".`
  if (phase !== "all") {
    const label =
      ORDER_PHASE_OPTIONS.find((option) => option.value === phase)?.label ?? ""
    return `No ${label.toLowerCase()} orders.`
  }
  return "No orders yet."
}

function OrderListSelect<T extends string>({
  id,
  label,
  value,
  options,
  onChange,
  describedBy,
}: {
  id: string
  label: string
  value: T
  options: Array<{ value: T; label: string }>
  onChange: (value: T) => void
  describedBy?: string
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs text-[var(--text-secondary)]">
        {label}
      </Label>
      <Select
        value={value}
        onValueChange={(nextValue) => {
          const selected = options.find((option) => option.value === nextValue)
          if (selected) onChange(selected.value)
        }}
      >
        <SelectTrigger
          id={id}
          aria-label={`${label} orders`}
          aria-describedby={describedBy}
          className="h-11 rounded-[var(--radius-md)] bg-[var(--surface)] px-3 shadow-none"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function OrderListControls({
  idPrefix,
  phase,
  onPhaseChange,
  sort,
  onSortChange,
}: {
  idPrefix: string
  phase: OrderQueueTab
  onPhaseChange: (value: OrderQueueTab) => void
  sort: MerchantOrderSort
  onSortChange: (value: MerchantOrderSort) => void
}) {
  const filterId = `${idPrefix}-order-filter`
  const sortId = `${idPrefix}-order-sort`
  const sortDescriptionId = `${idPrefix}-order-sort-description`
  return (
    <div className="mt-3 space-y-2">
      <OrderListSelect
        id={filterId}
        label="Filter"
        value={phase}
        options={ORDER_PHASE_OPTIONS}
        onChange={onPhaseChange}
      />
      <OrderListSelect
        id={sortId}
        label="Sort"
        value={sort}
        options={ORDER_SORT_OPTIONS}
        onChange={onSortChange}
        describedBy={sortDescriptionId}
      />
      <p
        id={sortDescriptionId}
        className="text-pretty text-xs text-[var(--text-muted)]"
      >
        {sort === "newest"
          ? "Newest placed orders first. Orders with an unavailable placed date appear last."
          : sort === "priority"
            ? "Orders are grouped by the action needed, oldest first within each active group."
            : "Most recently updated orders first, including later messages and status changes."}
      </p>
    </div>
  )
}

function MobileOrdersScroller({
  conversations,
  selectedId,
  buyerProfiles,
  onSelect,
}: {
  conversations: MerchantConversationSummary[]
  selectedId: string | null
  buyerProfiles: Record<string, Profile | undefined>
  onSelect: (id: string) => void
}) {
  return (
    <section className="min-w-0 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-elevated)] p-4">
      {conversations.length === 0 ? (
        <div className="rounded-[var(--radius-md)] border border-dashed border-[var(--border)] bg-[var(--surface)] px-4 py-5 text-sm text-[var(--text-secondary)]">
          No orders match this filter.
        </div>
      ) : (
        <OrderCardScroller
          conversations={conversations}
          selectedId={selectedId}
          buyerName={(_, conversation) =>
            getMerchantBuyerDisplayName(
              conversation,
              buyerProfiles[conversation.buyerPubkey]
            )
          }
          buyerPicture={(pubkey, conversation) =>
            isMerchantGuestOrder(conversation)
              ? undefined
              : buyerProfiles[pubkey]?.picture
          }
          onSelect={(conversation) => onSelect(conversation.id)}
        />
      )}
    </section>
  )
}

function OrdersPage() {
  const { accountPubkey } = useAuth()
  return <OrdersWorkspace key={accountPubkey ?? "no-account"} />
}

function OrdersWorkspace() {
  const navigate = useNavigate()
  const {
    order: selectedFromUrl,
    counterparty: counterpartyFromUrl,
    queue: queueFromUrl,
  } = Route.useSearch()
  const selectedQueueFromUrl = queueFromUrl ?? "all"
  const orders = useMerchantOrders()
  const {
    pubkey,
    signerConnected,
    hasAccount,
    authenticatedPubkey,
    authGeneration,
    status,
    remoteSignerRecovery,
    connect,
    isCurrentOrderOwner,
    session,
    inbox,
    inboxReadiness,
    ordersQuery,
    isOrdersInitialHydration,
    conversations,
    protectedOrdersReadState,
    ordersRefreshState,
    protectedOrderCountsUnavailable,
    handleRefresh,
    decryptFailureCount,
    retryOrdersRead,
    buyerProfilesQuery,
    buyerProfiles,
    productLookup,
    productSearchIndex,
    awaitingInvoiceCount,
    activeFulfillmentCount,
  } = orders
  const [selectedConversationId, setSelectedConversationId] = useState<
    string | null
  >(null)
  const [orderSearch, setOrderSearch] = useState("")
  const [phaseTab, setPhaseTab] = useState<OrderQueueTab>(selectedQueueFromUrl)
  const [orderSort, setOrderSort] = useState<MerchantOrderSort>(() =>
    readMerchantOrderSort()
  )
  const changeOrderSort = useCallback((nextSort: MerchantOrderSort) => {
    setOrderSort(nextSort)
    saveMerchantOrderSort(nextSort)
  }, [])
  const [ordersSheetOpen, setOrdersSheetOpen] = useState(false)
  const inboxReadinessNoticeState = toMessagingReadinessNoticeState(
    inboxReadiness.status
  )

  const filteredConversations = useMemo(() => {
    const query = orderSearch.trim().toLowerCase()
    const matchingConversations = conversations.filter((conversation) => {
      if (
        phaseTab !== "all" &&
        getMerchantConversationQueue(conversation) !== phaseTab
      ) {
        return false
      }
      if (!query) return true
      const buyerName = getMerchantBuyerDisplayName(
        conversation,
        buyerProfiles?.[conversation.buyerPubkey]
      )
      const orderMessage = (conversation.messages ?? []).find(
        (message) => message.type === "order"
      )
      const items =
        orderMessage?.type === "order" ? orderMessage.payload.items : []
      const itemText = items
        .map(
          (item) =>
            `${item.title ?? ""} ${productSearchIndex.get(item.productId) ?? ""}`
        )
        .join(" ")
      return [
        buyerName,
        pubkeyToNpub(conversation.buyerPubkey),
        conversation.orderId,
        conversation.buyerPubkey,
        conversation.preview,
        conversation.totalSummary ?? "",
        getMerchantConversationStatusDisplay(conversation).label,
        itemText,
      ]
        .join(" ")
        .toLowerCase()
        .includes(query)
    })
    return sortMerchantConversations(matchingConversations, orderSort)
  }, [
    conversations,
    orderSearch,
    orderSort,
    phaseTab,
    buyerProfiles,
    productSearchIndex,
  ])

  const selectConversation = useCallback(
    (conversationId: string) => {
      setSelectedConversationId(conversationId)
      const selectedConversation = conversations.find(
        (conversation) => conversation.id === conversationId
      )
      if (!selectedConversation) return
      void navigate({
        to: "/orders",
        search: parseMerchantOrderSearch({
          order: selectedConversation.orderId,
          counterparty: selectedConversation.buyerPubkey,
          queue: phaseTab,
        }),
        replace: true,
      })
    },
    [conversations, navigate, phaseTab]
  )

  const changePhaseTab = useCallback(
    (nextPhase: OrderQueueTab) => {
      setPhaseTab(nextPhase)
      void navigate({
        to: "/orders",
        search: parseMerchantOrderSearch({
          queue: nextPhase,
        }),
        replace: true,
      })
    },
    [navigate]
  )

  useEffect(() => {
    setPhaseTab(selectedQueueFromUrl)
  }, [selectedQueueFromUrl])

  useEffect(() => {
    setSelectedConversationId((current) =>
      getMerchantOrderSelection(
        filteredConversations,
        current,
        selectedFromUrl,
        selectedFromUrl && counterpartyFromUrl && pubkey
          ? getOrderConversationId({
              orderId: selectedFromUrl,
              buyerPubkey: counterpartyFromUrl,
              merchantPubkey: pubkey,
            })
          : undefined,
        conversations
      )
    )
  }, [
    conversations,
    counterpartyFromUrl,
    filteredConversations,
    pubkey,
    selectedFromUrl,
  ])

  const selected =
    filteredConversations.find(
      (conversation) =>
        conversation.id === selectedConversationId &&
        (!selectedFromUrl || conversation.orderId === selectedFromUrl)
    ) ?? null
  const order = useMerchantOrder(orders, selected)
  const {
    selectedOrderMessage,
    orderSummary,
    isGuestOrder,
    acceptedInventory,
    inventoryAcceptanceConflict,
    inventoryNotice,
    acceptedOrderNotice,
    acceptedInvoiceCheckpointFailure,
    pendingInvoiceQuery,
    successFlash,
    orderDetailsOpen,
    setOrderDetailsOpen,
    messagesOpen,
    setMessagesOpen,
  } = order
  const {
    invoice,
    setInvoice,
    setInvoiceSourceOverride,
    invoiceAmount,
    setInvoiceAmount,
    invoiceCurrency,
    setInvoiceCurrency,
    invoiceNote,
    setInvoiceNote,
    invoiceSource,
    invoiceAmountNumber,
    invoiceAmountSats,
    selectedOrderCurrency,
    invoiceCurrencyUnsupported,
    invoicePriceWarning,
    invoiceTotalWarning,
    invoiceReady,
    nwc,
    profileInvoiceAvailable,
    nwcInvoiceAvailable,
    weblnAvailable,
  } = order.invoiceForm
  const {
    carrier,
    setCarrier,
    trackingNumber,
    setTrackingNumber,
    trackingUrl,
    setTrackingUrl,
    shippingNote,
    setShippingNote,
  } = order.shippingForm
  const { replyNote, setReplyNote } = order.reply
  const {
    pendingDestructiveAction,
    setPendingDestructiveAction,
    reopenConfirmation,
    setReopenConfirmation,
    reopenConfirmationError,
    setReopenConfirmationError,
    setPaymentConfirmationTarget,
    paymentPriceWarning,
    paymentPriceBlocker,
  } = order.dialogs
  const {
    buyerInboxKnown,
    orderFulfillment,
    merchantOrderState,
    merchantPaid,
    currentReopenInput,
    canSendInvoice,
    canCreateInvoice,
    invoicePayableUntil,
    canRecordShipping,
    canRequestPaymentOutOfBand,
    actionView,
    paymentConfirmationSelection,
    acceptanceRetryNeeded,
  } = order.view
  const {
    stockAdjustments,
    stockMutationDisabledKeys,
    unpublishedStockKeys,
    pendingStockKeys,
    selectedStockDelivery,
    stockDeliveryCanRetry,
  } = order.stockView
  const manualInvoiceDecoded = useMemo(
    () =>
      invoice.trim() ? decodeLightningInvoiceAmount(invoice.trim()) : null,
    [invoice]
  )
  const selectedStatusDisplay = useMemo(
    () =>
      selected ? getMerchantConversationStatusDisplay(selected) : undefined,
    [selected]
  )
  const safeTrackingUrl = normalizeSafeHttpUrl(orderSummary?.trackingUrl)
  const { primaryButtonActions, destructiveActions, hasNextStep } = actionView
  const destructiveCancellationCopy = destructiveActions[0]
    ? getMerchantOrderCancellationCopy({
        actionLabel: destructiveActions[0].label,
        buyerInboxKnown,
        merchantPaid,
        paymentObserved: !!merchantOrderState.paymentObserved,
      })
    : null
  const cancellationCopy = pendingDestructiveAction
    ? getMerchantOrderCancellationCopy({
        actionLabel: pendingDestructiveAction.label,
        buyerInboxKnown,
        merchantPaid,
        paymentObserved: !!merchantOrderState.paymentObserved,
      })
    : null

  const selectedBuyerProfile =
    selected && !isGuestOrder
      ? buyerProfilesQuery.data?.[selected.buyerPubkey]
      : undefined
  const selectedShopperPubkey =
    selected && !isGuestOrder ? selected.buyerPubkey : null
  const shopperTrustQuery = useShopperTrustEvidence(
    pubkey && selectedShopperPubkey
      ? {
          merchantPubkey: pubkey,
          shopperPubkey: selectedShopperPubkey,
        }
      : null,
    {
      enabled:
        signerConnected &&
        session.relaySettingsReady &&
        !isOrdersInitialHydration,
      relayScope: session.relayScope,
      authenticatedPubkey,
      shouldContinue: () =>
        !!pubkey && isCurrentOrderOwner(pubkey, authGeneration),
    }
  )
  const selectedBuyerNip05 = selectedBuyerProfile?.nip05?.trim()
  const selectedBuyerNip05Verification = useNip05Verification(
    selectedShopperPubkey,
    selectedBuyerNip05,
    {
      enabled:
        signerConnected && !isOrdersInitialHydration && !!selectedBuyerNip05,
    }
  )
  const selectedBuyerProfileState = !selectedShopperPubkey
    ? "unavailable"
    : buyerProfilesQuery.hasProfile(selectedShopperPubkey)
      ? "loaded"
      : isOrdersInitialHydration || !buyerProfilesQuery.lookupSettled
        ? "loading"
        : "unavailable"
  const selectedBuyerName = selected
    ? getMerchantBuyerDisplayName(selected, selectedBuyerProfile)
    : null
  const stock = useMerchantOrderStock(order)
  const {
    stockUpdateMutation,
    stockUpdateErrorMessage,
    updateStock,
    retryStockDelivery,
    republishStock,
    dismissStockDelivery,
  } = stock
  const {
    createInvoiceMutation,
    retryInvoiceMutation,
    confirmPaymentMutation,
    retryInventoryMutation,
    advanceStatusMutation,
    reopenOrderMutation,
    shippingMutation,
    noteMutation,
    orderActionPending,
    runPrimaryAction,
    confirmDestructive,
    confirmReopen,
    confirmPayment,
  } = useMerchantOrderActions(orders, order, stock)

  return (
    <div className="space-y-6">
      <CommerceInboxRecovery {...inbox} />
      <div className="flex flex-wrap items-start justify-between gap-4 xl:shrink-0">
        <div>
          <h1 className="text-balance text-4xl font-semibold tracking-tight text-[var(--text-primary)]">
            Orders
          </h1>
          <p className="mt-2 max-w-2xl text-pretty text-sm leading-7 text-[var(--text-secondary)]">
            Review incoming buyer orders, send invoices, update status, and
            share shipping details.
          </p>
          <div className="mt-3">
            <RefreshChip
              refreshing={ordersRefreshState.refreshing}
              stale={ordersRefreshState.stale}
              onRefresh={handleRefresh}
              disabled={!signerConnected}
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 md:gap-4 xl:shrink-0">
        <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-elevated)] p-3 md:p-4">
          <div className="text-[10px] uppercase tracking-[0.1em] text-[var(--text-muted)] md:text-xs md:tracking-[0.18em]">
            Open threads
          </div>
          <div className="mt-2 text-2xl font-semibold text-[var(--text-primary)] md:mt-3 md:text-3xl">
            {protectedOrderCountsUnavailable ? "—" : conversations.length}
          </div>
        </div>
        <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-elevated)] p-3 md:p-4">
          <div className="text-[10px] uppercase tracking-[0.1em] text-[var(--text-muted)] md:text-xs md:tracking-[0.18em]">
            Awaiting invoice
          </div>
          <div className="mt-2 text-2xl font-semibold text-[var(--text-primary)] md:mt-3 md:text-3xl">
            {protectedOrderCountsUnavailable ? "—" : awaitingInvoiceCount}
          </div>
        </div>
        <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-elevated)] p-3 md:p-4">
          <div className="text-[10px] uppercase tracking-[0.1em] text-[var(--text-muted)] md:text-xs md:tracking-[0.18em]">
            Active fulfillment
          </div>
          <div className="mt-2 text-2xl font-semibold text-[var(--text-primary)] md:mt-3 md:text-3xl">
            {protectedOrderCountsUnavailable ? "—" : activeFulfillmentCount}
          </div>
        </div>
      </div>

      {remoteSignerRecovery ? (
        <SignerRecoveryNotice
          description={`Your order drafts and saved exact-delivery retries are still here. Reconnect the same signer, review the order, then choose the action again. ${config.app.name} will not sign or send it automatically.`}
          reconnecting={status === "restoring"}
          restoreFailed={!!remoteSignerRecovery.restoreError}
          restoreFailureDescription="That saved signer connection could not be restored. Your drafts remain for this account, and no order action was replayed."
          onReconnect={() => connect({ mode: "restore" })}
        />
      ) : null}

      {!hasAccount && (
        <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-elevated)] p-4 text-sm text-[var(--text-secondary)]">
          Connect your signer to view incoming orders.
        </div>
      )}

      {signerConnected &&
        !inboxReadiness.isLoading &&
        inboxReadinessNoticeState && (
          <MessagingReadinessNotice
            state={inboxReadinessNoticeState}
            onAction={() => {
              if (
                inboxReadiness.status === "lookup_partial" ||
                inboxReadiness.status === "lookup_unavailable"
              ) {
                inboxReadiness.refetch()
              } else {
                void navigate({ to: "/network" })
              }
            }}
            pending={inboxReadiness.isRefetching}
          />
        )}

      {hasAccount && protectedOrdersReadState !== "pending" && (
        <ProtectedInboxNotice
          state={protectedOrdersReadState}
          subject="orders"
          decryptFailureCount={decryptFailureCount}
          onRetry={signerConnected ? retryOrdersRead : undefined}
          retrying={ordersQuery.isRefetching}
        />
      )}

      {hasAccount &&
        !ordersQuery.isLoading &&
        conversations.length === 0 &&
        protectedOrdersReadState === "complete" && (
          <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-elevated)] p-4 text-sm text-[var(--text-secondary)]">
            No orders yet. Place an order from the Market app targeting this
            merchant pubkey.
          </div>
        )}

      {hasAccount && conversations.length > 0 && (
        <div className="grid gap-4 xl:grid-cols-[320px_minmax(0,1fr)] xl:items-start">
          <aside className="hidden rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-elevated)] p-4 xl:sticky xl:top-4 xl:flex xl:max-h-[calc(100vh-2rem)] xl:flex-col xl:overflow-hidden">
            <div className="text-xs uppercase tracking-wide text-[var(--text-secondary)] xl:shrink-0">
              Orders
            </div>
            <div className="xl:shrink-0">
              <SearchBox value={orderSearch} onChange={setOrderSearch} />
              <OrderListControls
                idPrefix="desktop"
                phase={phaseTab}
                onPhaseChange={changePhaseTab}
                sort={orderSort}
                onSortChange={changeOrderSort}
              />
            </div>
            <div className="mt-4 space-y-2 xl:min-h-0 xl:flex-1 xl:overflow-y-auto xl:pr-1">
              {filteredConversations.length === 0 && (
                <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-4 py-5 text-sm text-[var(--text-secondary)]">
                  {emptyOrdersLabel(orderSearch.trim(), phaseTab)}
                </div>
              )}
              {filteredConversations.map((conversation) => (
                <OrderListItem
                  key={conversation.id}
                  conversation={conversation}
                  buyerProfile={buyerProfiles?.[conversation.buyerPubkey]}
                  active={conversation.id === selectedConversationId}
                  onClick={() => selectConversation(conversation.id)}
                />
              ))}
            </div>
          </aside>

          <div className="min-w-0 space-y-4 xl:hidden">
            <Sheet open={ordersSheetOpen} onOpenChange={setOrdersSheetOpen}>
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs uppercase tracking-wide text-[var(--text-secondary)]">
                  Orders
                </div>
                <SheetTrigger asChild>
                  {/* eslint-disable-next-line no-restricted-syntax -- Legacy control; adopt @conduit-markets/ui when this surface changes. */}
                  <button
                    type="button"
                    className="inline-flex h-9 shrink-0 items-center gap-2 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-elevated)] px-4 text-sm font-medium text-[var(--text-primary)] transition-[border-color,background-color] hover:border-[var(--text-secondary)]"
                  >
                    <Search className="size-4" aria-hidden="true" />
                    Filter &amp; sort
                  </button>
                </SheetTrigger>
              </div>
              <MobileOrdersScroller
                conversations={filteredConversations}
                selectedId={selectedConversationId}
                buyerProfiles={buyerProfiles}
                onSelect={selectConversation}
              />
              <SheetContent
                side="bottom"
                className="h-[100dvh] overflow-y-auto"
              >
                <SheetHeader>
                  <SheetTitle>Your orders</SheetTitle>
                </SheetHeader>
                <SearchBox value={orderSearch} onChange={setOrderSearch} />
                <OrderListControls
                  idPrefix="mobile"
                  phase={phaseTab}
                  onPhaseChange={changePhaseTab}
                  sort={orderSort}
                  onSortChange={changeOrderSort}
                />
                <div className="mt-4 space-y-2">
                  {filteredConversations.length === 0 && (
                    <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-4 py-5 text-sm text-[var(--text-secondary)]">
                      {emptyOrdersLabel(orderSearch.trim(), phaseTab)}
                    </div>
                  )}
                  {filteredConversations.map((conversation) => (
                    <OrderListItem
                      key={conversation.id}
                      conversation={conversation}
                      buyerProfile={buyerProfiles?.[conversation.buyerPubkey]}
                      active={conversation.id === selectedConversationId}
                      onClick={() => {
                        selectConversation(conversation.id)
                        setOrdersSheetOpen(false)
                      }}
                    />
                  ))}
                </div>
              </SheetContent>
            </Sheet>
          </div>

          <section className="min-w-0">
            {selected && orderSummary ? (
              <div className="space-y-4">
                {inventoryAcceptanceConflict ? (
                  <p role="alert" className="text-sm text-[var(--error-text)]">
                    Saved inventory could not be verified for this order. Stock
                    and fulfillment actions are blocked.
                  </p>
                ) : null}
                {acceptedInventory ? (
                  <section className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-4">
                    <p role="status" className="text-pretty text-sm">
                      {inventoryNotice ||
                        (acceptedInventory.stockMoves?.at(-1)?.kind ===
                        "released"
                          ? "Reserved stock is released on this device. Retries never release it again."
                          : "Accepted inventory is saved on this device. Retries never consume it again.")}
                    </p>
                    {acceptanceRetryNeeded ||
                    retryInventoryMutation.isPending ? (
                      <Button
                        variant="outline"
                        disabled={orderActionPending}
                        onClick={() => retryInventoryMutation.mutate()}
                      >
                        Retry acceptance publication
                      </Button>
                    ) : null}
                    {retryInventoryMutation.error ? (
                      <p
                        role="alert"
                        className="text-sm text-[var(--error-text)]"
                      >
                        Acceptance remains saved. Publication could not finish;
                        retry when your signer and relays are available.
                      </p>
                    ) : null}
                  </section>
                ) : null}
                {acceptedOrderNotice?.merchantPubkey === pubkey &&
                  acceptedOrderNotice.buyerPubkey === selected.buyerPubkey &&
                  acceptedOrderNotice.orderId === selected.orderId && (
                    <MerchantOrderSendNotice notice={acceptedOrderNotice} />
                  )}
                {selectedOrderMessage && (
                  <div className="xl:hidden">
                    <OrderItemsCard
                      items={orderSummary.items}
                      productLookup={productLookup}
                      itemSubtotal={orderSummary.itemSubtotal}
                      shippingCostSats={orderSummary.shippingCostSats}
                      shippingCostStatus={orderSummary.shippingCostStatus}
                      total={orderSummary.subtotal}
                      currency={orderSummary.currency}
                    />
                  </div>
                )}

                <div className="grid gap-4 2xl:grid-cols-[minmax(0,1fr)_320px]">
                  <div className="min-w-0 space-y-4">
                    <section className={panelCard}>
                      <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                        Order progress
                      </h2>
                      <p className="mt-1 text-sm text-[var(--text-secondary)]">
                        Track this order through fulfillment.
                      </p>
                      <div className="mt-5">
                        <StatusStepper
                          rows={buildOrderStatusTimeline(merchantOrderState)}
                          ariaLabel="Order progress"
                        />
                      </div>
                      {merchantOrderState.paymentEvidence ? (
                        <p className="mt-3 text-sm text-[var(--text-secondary)]">
                          {getPaymentEvidenceLabel(
                            merchantOrderState.paymentEvidence
                          )}
                        </p>
                      ) : null}
                    </section>

                    {config.tips.enabled &&
                      merchantOrderState.status === "complete" && (
                        <section className={panelCard}>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-sm text-[var(--text-secondary)]">
                              {getStoreTipMessage() ??
                                "This order is complete. Leave a tip if you like."}
                            </p>
                            <MerchantProjectTip className="min-h-11 text-[var(--link-text)]" />
                          </div>
                        </section>
                      )}

                    <section className={panelCard}>
                      <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                        {isGuestOrder ? "Guest order" : "Actions"}
                      </h3>
                      <>
                        {!buyerInboxKnown && (
                          <p className="mt-4 rounded-md border border-warning/30 bg-warning/10 p-3 text-sm leading-6 text-[var(--warning-text)]">
                            {isGuestOrder
                              ? orderSummary.guestContact
                                ? "This guest has no Nostr reply inbox. Contact them by phone or email; fulfillment actions below are recorded to your encrypted order history."
                                : "This guest has no Nostr reply inbox and the order is missing required contact details. Fulfillment actions below are recorded only to your encrypted order history."
                              : "This partial order history does not prove the buyer has a Nostr reply inbox. Actions are recorded to your encrypted order history until the order identity is recovered."}
                          </p>
                        )}
                        <div className="mt-4 space-y-5">
                          {successFlash && (
                            <div
                              role="status"
                              aria-live="polite"
                              className="rounded-md border border-success/30 bg-success/10 p-3 text-sm text-[var(--success-text)]"
                            >
                              {successFlash}
                            </div>
                          )}

                          <OrderStockPanel
                            adjustments={stockAdjustments}
                            stockMutationDisabledKeys={
                              stockMutationDisabledKeys
                            }
                            unpublishedStockKeys={unpublishedStockKeys}
                            pendingStockKeys={pendingStockKeys}
                            delivery={selectedStockDelivery}
                            deliveryNeedsAttention={stockDeliveryCanRetry}
                            pending={orderActionPending}
                            retryPending={stockUpdateMutation.isPending}
                            updatePending={stockUpdateMutation.isPending}
                            errorMessage={stockUpdateErrorMessage}
                            canMessageBuyer={buyerInboxKnown}
                            onUpdate={updateStock}
                            onMessageBuyer={() => setMessagesOpen(true)}
                            onRetry={retryStockDelivery}
                            onRepublish={republishStock}
                            onDismissDelivery={dismissStockDelivery}
                          />

                          {hasNextStep && (
                            <h4 className="text-sm font-semibold text-[var(--text-primary)]">
                              Next step
                            </h4>
                          )}

                          {confirmPaymentMutation.error &&
                            confirmPaymentMutation.variables?.orderId ===
                              selected?.orderId && (
                              <p
                                role="alert"
                                className="text-sm text-[var(--error-text)]"
                              >
                                Payment confirmation could not be recorded.
                                {paymentPriceBlocker
                                  ? ` ${paymentPriceBlocker}`
                                  : " Review the order status before retrying."}
                              </p>
                            )}

                          {canRequestPaymentOutOfBand && (
                            <div className="rounded-md border border-warning/30 bg-warning/10 p-3 text-sm leading-6 text-[var(--warning-text)]">
                              <div className="font-semibold">
                                Request payment outside Nostr
                              </div>
                              <p className="mt-1">
                                {orderSummary.guestContact
                                  ? "Use the phone or email on this order to request payment. Confirm it below only after settlement."
                                  : "Recover a buyer contact method before requesting payment. Confirm it below only after settlement."}
                              </p>
                            </div>
                          )}

                          {primaryButtonActions.length > 0 && (
                            <div className="space-y-2">
                              <div className="flex flex-wrap gap-2">
                                {primaryButtonActions.map((action) => (
                                  <Button
                                    key={action.action}
                                    size="sm"
                                    variant="primary"
                                    disabled={
                                      orderActionPending ||
                                      (action.action === "reopen" &&
                                        !currentReopenInput)
                                    }
                                    onClick={() => runPrimaryAction(action)}
                                  >
                                    {(advanceStatusMutation.isPending &&
                                      advanceStatusMutation.variables
                                        ?.nextStatus === action.status) ||
                                    (action.action === "reopen" &&
                                      reopenOrderMutation.isPending)
                                      ? buyerInboxKnown
                                        ? "Sending…"
                                        : "Recording…"
                                      : action.label}
                                  </Button>
                                ))}
                              </div>
                              {canSendInvoice &&
                                !merchantOrderState.invoiceSent && (
                                  <p className="text-pretty text-xs text-[var(--text-secondary)]">
                                    Buyer already paid? Check your wallet, then
                                    confirm. Otherwise send an invoice below.
                                  </p>
                                )}
                            </div>
                          )}

                          {(canSendInvoice ||
                            canRecordShipping ||
                            advanceStatusMutation.error ||
                            reopenOrderMutation.error ||
                            createInvoiceMutation.error ||
                            retryInvoiceMutation.error ||
                            shippingMutation.error ||
                            noteMutation.error) && (
                            <div className="space-y-3">
                              {canSendInvoice && (
                                <div className="space-y-2">
                                  {pendingInvoiceQuery.isPending && (
                                    <p className="text-xs text-[var(--text-secondary)]">
                                      Checking for a saved invoice…
                                    </p>
                                  )}

                                  {pendingInvoiceQuery.error && (
                                    <div className="space-y-2 rounded-md border border-error/30 bg-error/10 p-3 text-xs text-[var(--error-text)]">
                                      <p>
                                        Could not load the saved invoice status.
                                        Refresh before creating one.
                                      </p>
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        onClick={() =>
                                          void pendingInvoiceQuery.refetch()
                                        }
                                      >
                                        Retry status check
                                      </Button>
                                    </div>
                                  )}

                                  {pendingInvoiceQuery.data?.state ===
                                    "pending" &&
                                    !acceptedInvoiceCheckpointFailure && (
                                      <div className="space-y-2 rounded-md border border-[var(--border)] bg-[var(--surface)] p-3">
                                        <p className="text-sm font-medium text-[var(--text-primary)]">
                                          A saved invoice still needs delivery.
                                        </p>
                                        <p className="text-xs text-[var(--text-secondary)]">
                                          Retry sends the exact same invoice; it
                                          does not create another one.
                                        </p>
                                        <Button
                                          type="button"
                                          size="sm"
                                          className="w-full"
                                          disabled={orderActionPending}
                                          onClick={() =>
                                            retryInvoiceMutation.mutate()
                                          }
                                        >
                                          {retryInvoiceMutation.isPending
                                            ? "Retrying…"
                                            : "Retry saved invoice"}
                                        </Button>
                                      </div>
                                    )}

                                  {pendingInvoiceQuery.data?.state ===
                                    "sent" && (
                                    <div className="space-y-2 rounded-md border border-success/30 bg-success/10 p-3 text-xs text-[var(--success-text)]">
                                      <p>
                                        Invoice sent to the buyer's relay.
                                        Waiting for payment.
                                      </p>
                                      {invoicePayableUntil !== null && (
                                        <p>
                                          {getSentInvoiceBlockedNotice(
                                            invoicePayableUntil,
                                            true
                                          )}
                                        </p>
                                      )}
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        className="w-full"
                                        disabled={orderActionPending}
                                        onClick={() =>
                                          retryInvoiceMutation.mutate()
                                        }
                                      >
                                        {retryInvoiceMutation.isPending
                                          ? "Resending…"
                                          : "Resend same invoice"}
                                      </Button>
                                    </div>
                                  )}

                                  {(pendingInvoiceQuery.data?.state ===
                                    "accepted_unrecorded" ||
                                    pendingInvoiceQuery.data?.state ===
                                      "delivery_unknown") && (
                                    <div className="space-y-2 rounded-md border border-warning/30 bg-warning/10 p-3 text-sm text-[var(--warning-text)]">
                                      <p role="status">
                                        {pendingInvoiceQuery.data.state ===
                                        "accepted_unrecorded"
                                          ? "This invoice was accepted by a relay, but its sent status could not be saved. Do not send it again."
                                          : "This invoice has an unresolved delivery attempt. Use saved exact-delivery recovery; do not send a new invoice message."}
                                      </p>
                                      {pendingInvoiceQuery.data.state ===
                                        "delivery_unknown" && (
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="outline"
                                          onClick={() =>
                                            void navigate({ to: "/network" })
                                          }
                                        >
                                          Open Network recovery
                                        </Button>
                                      )}
                                    </div>
                                  )}

                                  {invoicePayableUntil !== null &&
                                    !pendingInvoiceQuery.isPending &&
                                    !pendingInvoiceQuery.error &&
                                    (!pendingInvoiceQuery.data ||
                                      pendingInvoiceQuery.data.state ===
                                        "none") && (
                                      <p
                                        role="status"
                                        className="rounded-md border border-[var(--border)] bg-[var(--surface)] p-3 text-xs text-[var(--text-secondary)]"
                                      >
                                        {getSentInvoiceBlockedNotice(
                                          invoicePayableUntil,
                                          false
                                        )}
                                      </p>
                                    )}

                                  {canCreateInvoice &&
                                    !pendingInvoiceQuery.isPending &&
                                    !pendingInvoiceQuery.error &&
                                    (!pendingInvoiceQuery.data ||
                                      pendingInvoiceQuery.data.state ===
                                        "none") && (
                                      <div className="space-y-2">
                                        <div className="grid gap-1">
                                          <Label htmlFor="invoice-source">
                                            Invoice source
                                          </Label>
                                          <Select
                                            value={invoiceSource}
                                            onOpenChange={(open) => {
                                              // Preserve intent even when the current option is selected again.
                                              if (open)
                                                setInvoiceSourceOverride(
                                                  invoiceSource
                                                )
                                            }}
                                            onValueChange={(value) =>
                                              setInvoiceSourceOverride(
                                                value as MerchantInvoiceActionSource
                                              )
                                            }
                                          >
                                            <SelectTrigger id="invoice-source">
                                              <SelectValue placeholder="Choose invoice source" />
                                            </SelectTrigger>
                                            <SelectContent>
                                              <SelectItem
                                                value="wallet"
                                                disabled={
                                                  !nwc.receivingWalletId
                                                }
                                              >
                                                My receiving wallet
                                              </SelectItem>
                                              <SelectItem
                                                value="profile_lud16"
                                                disabled={
                                                  !profileInvoiceAvailable
                                                }
                                              >
                                                Profile Lightning address
                                              </SelectItem>
                                              <SelectItem
                                                value="webln"
                                                disabled={!weblnAvailable}
                                              >
                                                Browser wallet (WebLN)
                                              </SelectItem>
                                              <SelectItem
                                                value="nwc"
                                                disabled={!nwcInvoiceAvailable}
                                              >
                                                Connected wallet (NWC)
                                              </SelectItem>
                                              <SelectItem value="manual">
                                                Paste BOLT11 manually
                                              </SelectItem>
                                            </SelectContent>
                                          </Select>
                                        </div>

                                        <p className="text-xs text-[var(--text-secondary)]">
                                          Payments are checked automatically
                                          when the original receiving wallet
                                          supports invoice lookup. Keep this app
                                          open and the wallet connected.
                                          Changing your public address does not
                                          change existing invoices.
                                        </p>
                                        {invoiceSource === "profile_lud16" && (
                                          <p className="text-xs text-[var(--text-secondary)]">
                                            {profileInvoiceAvailable
                                              ? "Uses the Lightning address in your signed merchant profile."
                                              : "Manage your public address in Wallets, or choose another source."}
                                          </p>
                                        )}
                                        {invoiceSource === "nwc" &&
                                          nwc.addressStatus === "mismatch" && (
                                            <p className="text-xs text-[var(--error-text)]">
                                              The connected wallet destination
                                              does not match your profile
                                              Lightning address.
                                            </p>
                                          )}

                                        {invoicePriceWarning && (
                                          <p className="text-xs text-[var(--error-text)]">
                                            {invoicePriceWarning}
                                          </p>
                                        )}
                                        <div className="grid grid-cols-2 gap-2">
                                          <div className="grid gap-1">
                                            <Label htmlFor="invoice-amount">
                                              Amount
                                            </Label>
                                            <Input
                                              id="invoice-amount"
                                              type="number"
                                              min="0"
                                              step={getCurrencyAmountStep(
                                                invoiceCurrency
                                              )}
                                              value={invoiceAmount}
                                              onChange={(event) =>
                                                setInvoiceAmount(
                                                  event.target.value
                                                )
                                              }
                                            />
                                          </div>
                                          <div className="grid gap-1">
                                            <Label htmlFor="invoice-currency">
                                              Currency
                                            </Label>
                                            <Select
                                              value={invoiceCurrency}
                                              onValueChange={(value) =>
                                                setInvoiceCurrency(value)
                                              }
                                            >
                                              <SelectTrigger id="invoice-currency">
                                                <SelectValue placeholder="Choose currency" />
                                              </SelectTrigger>
                                              <SelectContent>
                                                {INVOICE_CURRENCY_OPTIONS.map(
                                                  (currency) => (
                                                    <SelectItem
                                                      key={currency}
                                                      value={currency}
                                                    >
                                                      {currency}
                                                    </SelectItem>
                                                  )
                                                )}
                                              </SelectContent>
                                            </Select>
                                          </div>
                                        </div>
                                        <Input
                                          aria-label="Invoice note"
                                          value={invoiceNote}
                                          onChange={(event) =>
                                            setInvoiceNote(event.target.value)
                                          }
                                          placeholder="Optional note"
                                        />

                                        {invoiceSource === "manual" && (
                                          <div className="grid gap-1">
                                            <Label htmlFor="invoice-bolt11">
                                              BOLT11 (paste manually)
                                            </Label>
                                            <Input
                                              id="invoice-bolt11"
                                              value={invoice}
                                              onChange={(event) =>
                                                setInvoice(event.target.value)
                                              }
                                              placeholder="lnbc..."
                                            />
                                            {invoice.trim() &&
                                              !isInvoiceCompatibleWithCurrentNetwork(
                                                invoice.trim()
                                              ) && (
                                                <div className="text-xs text-[var(--error-text)]">
                                                  {getLightningNetworkMismatchMessage(
                                                    invoice.trim()
                                                  )}
                                                </div>
                                              )}
                                            {invoice.trim() &&
                                              isInvoiceCompatibleWithCurrentNetwork(
                                                invoice.trim()
                                              ) &&
                                              manualInvoiceDecoded?.currency && (
                                                <div className="text-xs text-[var(--text-secondary)]">
                                                  Parsed invoice amount:{" "}
                                                  {manualInvoiceDecoded.sats ??
                                                    manualInvoiceDecoded.msats}{" "}
                                                  {
                                                    manualInvoiceDecoded.currency
                                                  }
                                                </div>
                                              )}
                                          </div>
                                        )}

                                        <div className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                                          {invoiceCurrencyUnsupported ? (
                                            <>
                                              This order was placed in{" "}
                                              {selectedOrderCurrency}. Choose
                                              USD or SATS before creating an
                                              invoice.
                                            </>
                                          ) : invoiceAmountNumber > 0 ? (
                                            invoiceAmountSats ? (
                                              <>
                                                The invoice must be exactly{" "}
                                                {invoiceAmountSats.toLocaleString()}{" "}
                                                sats.
                                              </>
                                            ) : (
                                              <>
                                                BTC/USD conversion is
                                                unavailable right now.
                                              </>
                                            )
                                          ) : (
                                            <>
                                              Enter the order amount to create
                                              an invoice.
                                            </>
                                          )}
                                        </div>
                                        {invoiceTotalWarning && (
                                          <p
                                            role="status"
                                            className="text-xs text-[var(--warning-text)]"
                                          >
                                            {invoiceTotalWarning}
                                          </p>
                                        )}

                                        <Button
                                          type="button"
                                          size="sm"
                                          className="w-full"
                                          disabled={
                                            orderActionPending || !invoiceReady
                                          }
                                          onClick={() =>
                                            createInvoiceMutation.mutate(
                                              invoiceSource
                                            )
                                          }
                                        >
                                          {createInvoiceMutation.isPending
                                            ? "Creating…"
                                            : invoiceSource === "manual"
                                              ? "Validate & send invoice"
                                              : "Generate & send invoice"}
                                        </Button>
                                        <p className="text-xs text-[var(--text-secondary)]">
                                          This private order flow does not
                                          create a public zap request or
                                          receipt.
                                        </p>
                                      </div>
                                    )}
                                </div>
                              )}

                              {canRecordShipping && (
                                <form
                                  className="space-y-2"
                                  onSubmit={(event) => {
                                    event.preventDefault()
                                    shippingMutation.mutate()
                                  }}
                                >
                                  <div className="grid gap-1">
                                    <Label htmlFor="shipping-tracking-code">
                                      Tracking code
                                    </Label>
                                    <Input
                                      id="shipping-tracking-code"
                                      required
                                      pattern=".*\S.*"
                                      title="Enter a tracking code."
                                      value={trackingNumber}
                                      onChange={(event) =>
                                        setTrackingNumber(event.target.value)
                                      }
                                    />
                                  </div>
                                  <div className="grid gap-1">
                                    <Label htmlFor="shipping-carrier">
                                      Carrier
                                    </Label>
                                    <Input
                                      id="shipping-carrier"
                                      required
                                      pattern=".*\S.*"
                                      title="Enter a carrier."
                                      value={carrier}
                                      onChange={(event) =>
                                        setCarrier(event.target.value)
                                      }
                                    />
                                  </div>
                                  <div className="grid gap-1">
                                    <Label htmlFor="shipping-tracking-url">
                                      Tracking URL (optional)
                                    </Label>
                                    <Input
                                      id="shipping-tracking-url"
                                      type="url"
                                      inputMode="url"
                                      value={trackingUrl}
                                      onChange={(event) =>
                                        setTrackingUrl(event.target.value)
                                      }
                                    />
                                  </div>
                                  <div className="grid gap-1">
                                    <Label htmlFor="shipping-additional-notes">
                                      Additional notes (optional)
                                    </Label>
                                    <Input
                                      id="shipping-additional-notes"
                                      maxLength={ORDER_NOTE_MAX_LENGTH}
                                      value={shippingNote}
                                      onChange={(event) =>
                                        setShippingNote(event.target.value)
                                      }
                                    />
                                  </div>
                                  <Button
                                    type="submit"
                                    size="sm"
                                    className="w-full"
                                    disabled={orderActionPending}
                                  >
                                    {shippingMutation.isPending
                                      ? "Sending…"
                                      : buyerInboxKnown
                                        ? "Send shipping update"
                                        : "Record shipping update"}
                                  </Button>
                                </form>
                              )}

                              {(advanceStatusMutation.error ||
                                reopenOrderMutation.error ||
                                createInvoiceMutation.error ||
                                retryInvoiceMutation.error ||
                                shippingMutation.error ||
                                noteMutation.error) && (
                                <div
                                  role="alert"
                                  className="rounded-md border border-error/30 bg-error/10 p-3 text-sm text-[var(--error-text)]"
                                >
                                  {[
                                    advanceStatusMutation.error,
                                    reopenOrderMutation.error,
                                    createInvoiceMutation.error,
                                    retryInvoiceMutation.error,
                                    shippingMutation.error,
                                    noteMutation.error,
                                  ]
                                    .filter(Boolean)
                                    .map((error) =>
                                      error instanceof Error
                                        ? error.message
                                        : "Failed to send message"
                                    )
                                    .join(" • ")}
                                </div>
                              )}
                            </div>
                          )}

                          {destructiveActions.length > 0 && (
                            <div
                              className={cn(
                                "space-y-3",
                                hasNextStep &&
                                  "border-t border-[var(--border)] pt-4"
                              )}
                            >
                              <h4 className="text-sm font-semibold text-[var(--text-primary)]">
                                Other actions
                              </h4>
                              {destructiveCancellationCopy?.warning && (
                                <p className="text-pretty text-xs leading-5 text-[var(--text-secondary)]">
                                  {destructiveCancellationCopy.warning}
                                </p>
                              )}
                              <div className="flex flex-wrap gap-2">
                                {destructiveActions.map((action) => (
                                  <Button
                                    key={action.action}
                                    size="sm"
                                    variant="destructive"
                                    disabled={orderActionPending}
                                    onClick={() => {
                                      if (action.status) {
                                        setPendingDestructiveAction(action)
                                      }
                                    }}
                                  >
                                    {action.label}
                                  </Button>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      </>
                    </section>
                  </div>

                  <div className="space-y-4">
                    {selectedOrderMessage && (
                      <div className="hidden xl:block">
                        <OrderItemsCard
                          items={orderSummary.items}
                          productLookup={productLookup}
                          itemSubtotal={orderSummary.itemSubtotal}
                          shippingCostSats={orderSummary.shippingCostSats}
                          shippingCostStatus={orderSummary.shippingCostStatus}
                          total={orderSummary.subtotal}
                          currency={orderSummary.currency}
                        />
                      </div>
                    )}

                    {isGuestOrder ? (
                      <section className={panelCard}>
                        <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                          Buyer
                        </h3>
                        <div className="mt-3 flex items-center gap-3">
                          <BuyerAvatar name={selectedBuyerName ?? ""} />
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-semibold text-[var(--text-primary)]">
                              {selectedBuyerName}
                            </div>
                            <div className="truncate font-mono text-xs text-[var(--text-muted)]">
                              Guest checkout
                            </div>
                          </div>
                          <StatusPill
                            variant={selectedStatusDisplay?.tone ?? "neutral"}
                            className="shrink-0 capitalize"
                          >
                            {selectedStatusDisplay?.label ?? "Unknown"}
                          </StatusPill>
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          className="mt-3 w-full"
                          onClick={() => setMessagesOpen(true)}
                        >
                          <MessageCircle
                            className="size-4"
                            aria-hidden="true"
                          />
                          Order history
                          {(selected.messages?.length ?? 0) > 0 && (
                            <span className="ml-1 rounded-full bg-[var(--surface)] px-1.5 text-xs text-[var(--text-secondary)]">
                              {selected.messages?.length}
                            </span>
                          )}
                        </Button>
                      </section>
                    ) : (
                      <ShopperTrustCard
                        shopperPubkey={selected.buyerPubkey}
                        profile={selectedBuyerProfile}
                        profileState={selectedBuyerProfileState}
                        evidence={shopperTrustQuery.evidence}
                        isHydrating={
                          shopperTrustQuery.isHydrating ||
                          isOrdersInitialHydration ||
                          !session.relaySettingsReady
                        }
                        nip05Status={
                          selectedBuyerNip05 && isOrdersInitialHydration
                            ? "checking"
                            : selectedBuyerNip05Verification.status
                        }
                        statusDisplay={{
                          label: selectedStatusDisplay?.label ?? "Unknown",
                          tone: selectedStatusDisplay?.tone ?? "neutral",
                        }}
                        messageCount={selected.messages?.length ?? 0}
                        messageLabel={
                          buyerInboxKnown ? "Message" : "Order history"
                        }
                        onRefresh={shopperTrustQuery.refetch}
                        onOpenMessages={() => setMessagesOpen(true)}
                      />
                    )}

                    {orderFulfillment.requiresShipping &&
                      orderSummary.shippingAddress && (
                        <section className={panelCard}>
                          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                            Shipping address
                          </h3>
                          <div className="mt-3 text-sm leading-6 text-[var(--text-secondary)]">
                            <div className="text-[var(--text-primary)]">
                              {orderSummary.shippingAddress.name}
                            </div>
                            <div>{orderSummary.shippingAddress.street}</div>
                            <div>
                              {orderSummary.shippingAddress.city}
                              {orderSummary.shippingAddress.state
                                ? `, ${orderSummary.shippingAddress.state}`
                                : ""}{" "}
                              {orderSummary.shippingAddress.postalCode}
                            </div>
                            <div>{orderSummary.shippingAddress.country}</div>
                          </div>
                        </section>
                      )}

                    {orderSummary.guestContact &&
                      (orderSummary.guestContact.phone ||
                        orderSummary.guestContact.email) && (
                        <section className={panelCard}>
                          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                            Guest contact
                          </h3>
                          <div className="mt-3 space-y-1 text-sm text-[var(--text-secondary)]">
                            {orderSummary.guestContact.phone && (
                              <div>
                                Phone: {orderSummary.guestContact.phone}
                              </div>
                            )}
                            {orderSummary.guestContact.email && (
                              <div>
                                Email: {orderSummary.guestContact.email}
                              </div>
                            )}
                          </div>
                        </section>
                      )}

                    {orderSummary.orderNote && (
                      <section className={panelCard}>
                        <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                          Order note
                        </h3>
                        <p className="mt-3 text-sm leading-6 text-[var(--text-secondary)]">
                          {orderSummary.orderNote}
                        </p>
                      </section>
                    )}

                    {orderFulfillment.requiresShipping &&
                      (orderSummary.trackingCarrier ||
                        orderSummary.trackingNumber ||
                        orderSummary.trackingUrl) && (
                        <section className={panelCard}>
                          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                            Tracking
                          </h3>
                          <div className="mt-3 space-y-1 text-sm text-[var(--text-secondary)]">
                            {orderSummary.trackingCarrier && (
                              <div className="text-[var(--text-primary)]">
                                {orderSummary.trackingCarrier}
                              </div>
                            )}
                            {orderSummary.trackingNumber && (
                              <div className="font-mono text-xs">
                                {orderSummary.trackingNumber}
                              </div>
                            )}
                            {safeTrackingUrl && (
                              <a
                                href={safeTrackingUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-xs text-[var(--accent)] underline-offset-2 hover:underline"
                              >
                                Open tracking link
                              </a>
                            )}
                          </div>
                        </section>
                      )}

                    <section className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)]">
                      {/* eslint-disable-next-line no-restricted-syntax -- Legacy control; adopt @conduit-markets/ui when this surface changes. */}
                      <button
                        type="button"
                        onClick={() => setOrderDetailsOpen((open) => !open)}
                        aria-expanded={orderDetailsOpen}
                        aria-controls="merchant-order-details-panel"
                        className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left"
                      >
                        <span className="text-sm font-semibold text-[var(--text-primary)]">
                          Order details
                        </span>
                        <ChevronRight
                          className={`h-4 w-4 text-[var(--text-muted)] transition-transform ${orderDetailsOpen ? "rotate-90" : ""}`}
                        />
                      </button>
                      {orderDetailsOpen && (
                        <div
                          id="merchant-order-details-panel"
                          className="space-y-2 border-t border-[var(--border)] px-5 py-4 text-sm"
                        >
                          <DetailRow label="Order ID">
                            <span
                              className="max-w-[9rem] truncate font-mono text-xs"
                              title={selected.orderId}
                            >
                              {selected.orderId}
                            </span>
                            <CopyInline
                              value={selected.orderId}
                              label="Copy order id"
                            />
                          </DetailRow>
                          <DetailRow label="Buyer">
                            <span className="font-mono text-xs">
                              {formatNpub(selected.buyerPubkey, 8)}
                            </span>
                            <CopyInline
                              value={selected.buyerPubkey}
                              label="Copy buyer pubkey"
                            />
                          </DetailRow>
                          {selectedOrderMessage && (
                            <>
                              <DetailRow label="Total">
                                <span>
                                  {formatMerchantOrderAmount(
                                    orderSummary.subtotal,
                                    orderSummary.currency
                                  )}
                                </span>
                              </DetailRow>
                              <DetailRow label="Ordered">
                                <span>
                                  {new Date(
                                    selectedOrderMessage.createdAt
                                  ).toLocaleString()}
                                </span>
                              </DetailRow>
                            </>
                          )}
                        </div>
                      )}
                    </section>
                  </div>
                </div>

                <OrderMessagesWidget
                  open={messagesOpen}
                  onOpenChange={setMessagesOpen}
                  subtitle={
                    selectedBuyerName ?? formatNpub(selected.buyerPubkey, 8)
                  }
                  messages={selected.messages ?? []}
                  historyIncomplete={protectedOrdersReadState !== "complete"}
                  notice={
                    acceptedOrderNotice?.label === "Message" &&
                    acceptedOrderNotice.merchantPubkey === pubkey &&
                    acceptedOrderNotice.buyerPubkey === selected.buyerPubkey &&
                    acceptedOrderNotice.orderId === selected.orderId ? (
                      <MerchantOrderSendNotice notice={acceptedOrderNotice} />
                    ) : null
                  }
                  selfPubkey={pubkey}
                  replyValue={replyNote}
                  onReplyChange={setReplyNote}
                  onSend={() => noteMutation.mutate(replyNote)}
                  sending={noteMutation.isPending}
                  error={
                    noteMutation.error instanceof Error
                      ? noteMutation.error.message
                      : noteMutation.error
                        ? "Failed to send message"
                        : null
                  }
                  placeholder="Message the buyer, then press Enter"
                  readOnly={!buyerInboxKnown || !signerConnected}
                  resolveItem={(id) => productLookup.get(id)}
                />

                <AlertDialog
                  open={!!pendingDestructiveAction}
                  onOpenChange={(open) => {
                    if (!open) setPendingDestructiveAction(null)
                  }}
                >
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>
                        {cancellationCopy?.title}
                      </AlertDialogTitle>
                      <AlertDialogDescription>
                        {cancellationCopy?.description}
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setPendingDestructiveAction(null)}
                      >
                        Keep order
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        disabled={orderActionPending}
                        onClick={confirmDestructive}
                      >
                        {advanceStatusMutation.isPending
                          ? buyerInboxKnown
                            ? "Sending…"
                            : "Recording…"
                          : cancellationCopy?.confirmLabel}
                      </Button>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>

                <AlertDialog
                  open={reopenConfirmation !== null}
                  onOpenChange={(open) => {
                    if (!open && !reopenOrderMutation.isPending) {
                      setReopenConfirmation(null)
                      setReopenConfirmationError(null)
                    }
                  }}
                >
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle className="text-balance">
                        Reopen this order?
                      </AlertDialogTitle>
                      <AlertDialogDescription className="text-pretty">
                        {reopenConfirmation?.communication === "nostr_replyable"
                          ? "This restores the order workflow and submits the correction through the buyer's Nostr inbox. Payment, refunds, stock, and shipping are unchanged. Review any refund or stock changes separately."
                          : reopenConfirmation?.communication ===
                              "guest_out_of_band"
                            ? "This restores the order in your encrypted order history. It does not notify the guest. Payment, refunds, stock, and shipping are unchanged; contact the guest separately."
                            : "This restores the order in your encrypted order history without claiming buyer notification. Payment, refunds, stock, and shipping are unchanged."}
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    {(reopenConfirmationError || reopenOrderMutation.error) && (
                      <p
                        role="alert"
                        className="text-pretty text-sm leading-6 text-[var(--error-text)]"
                      >
                        {reopenConfirmationError ?? (
                          <>
                            Couldn&apos;t reopen the order. Check your signer
                            and network, then try again.
                          </>
                        )}
                      </p>
                    )}
                    <AlertDialogFooter>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={reopenOrderMutation.isPending}
                        onClick={() => {
                          setReopenConfirmation(null)
                          setReopenConfirmationError(null)
                        }}
                      >
                        Keep cancelled
                      </Button>
                      <Button
                        type="button"
                        disabled={orderActionPending || !reopenConfirmation}
                        onClick={confirmReopen}
                      >
                        {reopenOrderMutation.isPending
                          ? reopenConfirmation?.delivery === "buyer_and_self"
                            ? "Sending…"
                            : "Recording…"
                          : "Reopen order"}
                      </Button>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>

                <AlertDialog
                  open={paymentConfirmationSelection !== null}
                  onOpenChange={(open) => {
                    if (!open) {
                      setPaymentConfirmationTarget(null)
                    }
                  }}
                >
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>
                        Confirm payment received?
                      </AlertDialogTitle>
                      <AlertDialogDescription>
                        {buyerInboxKnown
                          ? "Continue only after checking your wallet and verifying this order's payment settled. This marks payment as confirmed, notifies the buyer, and unlocks fulfillment."
                          : "Continue only after independently verifying this order's payment settled. This records payment as confirmed in your encrypted order history and unlocks fulfillment."}
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    {(paymentPriceBlocker ?? paymentPriceWarning) && (
                      <p className="text-sm text-[var(--error-text)]">
                        {paymentPriceBlocker ?? paymentPriceWarning}
                      </p>
                    )}
                    <AlertDialogFooter>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          setPaymentConfirmationTarget(null)
                        }}
                      >
                        Keep unpaid
                      </Button>
                      <Button
                        type="button"
                        disabled={
                          orderActionPending || !paymentConfirmationSelection
                        }
                        onClick={confirmPayment}
                      >
                        {confirmPaymentMutation.isPending
                          ? buyerInboxKnown
                            ? "Sending…"
                            : "Recording…"
                          : paymentPriceWarning
                            ? "Accept buyer's price and confirm"
                            : buyerInboxKnown
                              ? "Confirm payment"
                              : "Record payment received"}
                      </Button>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            ) : (
              <div className="text-sm text-[var(--text-secondary)]">
                Select a conversation.
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
