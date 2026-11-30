// The seller's selected order as the Orders screen shows it: its forms and
// dialogs, the stock decision state, the saved acceptance, stock journal and
// invoice reads, the per-order reset and reload recovery, the order and stock
// views, and the MerchantOrderScope the fulfilment workflow runs over.
//
// The screen does not remount per order: the reset effect clears this state
// when the selection changes, and must run before the journal effect.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { useQuery } from "@tanstack/react-query"
import {
  createMerchantFulfilmentStores,
  getUnsettledStockDeliveries,
  type MerchantFulfilmentStores,
  type MerchantOrderScope,
} from "../engine/merchant/fulfilment/index"
import { readMerchantAcceptedOrder } from "../engine/merchant/merchant-order-acceptance"
import type { PublishMerchantOrderMessageResult } from "../engine/merchant/merchant-order-publish"
import { getLocalProductStockRecoveryForOrder } from "../platform-web/storage-dexie/local-product-stock"
import { buildLocalProductRetryNotice } from "../protocol/catalog/product-delivery-notice"
import {
  convertCommerceAmountToSats,
  isValidLud16Address,
} from "../protocol/checkout/lightning-invoice"
import { getProfilePaymentAddress } from "../protocol/identity/profile-frontier"
import type { MerchantInvoiceActionSource } from "../protocol/orders/merchant-invoice-rules"
import { matchesMerchantOrderAcceptance } from "../protocol/orders/merchant-order-acceptance"
import type { MerchantPaymentConfirmationTarget } from "../protocol/orders/merchant-order-action-view"
import {
  getMerchantOrderSummary,
  isMerchantGuestOrder,
} from "../protocol/orders/merchant-order-phase"
import {
  deriveMerchantOrderStockView,
  deriveMerchantOrderView,
  normalizeInvoiceCurrencyChoice,
  type MerchantReopenInput,
  type StockDeliveryState,
} from "../protocol/orders/merchant-order-view"
import type { MerchantConversationSummary } from "../protocol/orders/order-conversation-summary"
import type { MerchantOrderAction } from "../protocol/orders/order-status"
import { suggestOrderInvoiceAmountSats } from "../protocol/orders/order-price-binding"
import { normalizeCurrencyAmount } from "../protocol/pricing/index"
import { useMerchantPaymentAutomation } from "./useMerchantPaymentAutomation"
import {
  merchantOrderQueryKeys,
  type MerchantOrders,
} from "./useMerchantOrders"

/** The delivery result of an order message, shown on the order it was sent for. */
export type AcceptedOrderNotice = {
  merchantPubkey: string
  buyerPubkey: string
  orderId: string
  label: string
  delivery: PublishMerchantOrderMessageResult
}

const pendingInvoiceQueryTokens = new WeakMap<
  MerchantConversationSummary,
  string
>()
let nextPendingInvoiceQueryToken = 0

function getPendingInvoiceQueryToken(
  conversation: MerchantConversationSummary | null
): string {
  if (!conversation) return "none"
  const existing = pendingInvoiceQueryTokens.get(conversation)
  if (existing) return existing
  nextPendingInvoiceQueryToken += 1
  const token = `selection-${nextPendingInvoiceQueryToken}`
  pendingInvoiceQueryTokens.set(conversation, token)
  return token
}

export type MerchantOrder = ReturnType<typeof useMerchantOrder>

/** `selected` is the order the screen selected from its filtered list, or null. */
export function useMerchantOrder(
  orders: MerchantOrders,
  selected: MerchantConversationSummary | null
) {
  const {
    pubkey,
    authenticatedPubkey,
    authGeneration,
    signerConnected,
    captureFreshOrderAuthority,
    isCurrentOrderAction,
    isCurrentOrderAccount,
    queryClient,
    btcUsdRate,
    merchantProfileQuery,
    weblnAvailable,
    orderProductsQuery,
    invalidateOrderQueries,
    invalidateProductQueries,
  } = orders
  const [orderDetailsOpen, setOrderDetailsOpen] = useState(false)
  const [messagesOpen, setMessagesOpen] = useState(false)
  const [invoice, setInvoice] = useState("")
  const [invoiceSourceOverride, setInvoiceSourceOverride] =
    useState<MerchantInvoiceActionSource | null>(null)
  const [invoiceAmount, setInvoiceAmount] = useState("")
  const [invoiceCurrency, setInvoiceCurrency] = useState("USD")
  const [invoiceNote, setInvoiceNote] = useState("")
  const [carrier, setCarrier] = useState("")
  const [trackingNumber, setTrackingNumber] = useState("")
  const [trackingUrl, setTrackingUrl] = useState("")
  const [shippingNote, setShippingNote] = useState("")
  const [replyNote, setReplyNote] = useState("")
  const [successFlash, setSuccessFlash] = useState<string | null>(null)
  const [acceptedOrderNotice, setAcceptedOrderNotice] =
    useState<AcceptedOrderNotice | null>(null)
  const [sessionStockDecisionKeys, setSessionStockDecisionKeys] = useState(
    () => new Set<string>()
  )
  const [
    stockDecisionHydratedSelectionId,
    setStockDecisionHydratedSelectionId,
  ] = useState<string | null>(null)
  const [stockDelivery, setStockDelivery] = useState<StockDeliveryState | null>(
    null
  )
  const [pendingDestructiveAction, setPendingDestructiveAction] =
    useState<MerchantOrderAction | null>(null)
  const [reopenConfirmation, setReopenConfirmation] =
    useState<MerchantReopenInput | null>(null)
  const [reopenConfirmationError, setReopenConfirmationError] = useState<
    string | null
  >(null)
  const [paymentConfirmationTarget, setPaymentConfirmationTarget] =
    useState<MerchantPaymentConfirmationTarget | null>(null)
  const orderActionLockRef = useRef(false)
  // One set of stores per mount: each store keeps its own in-memory fallback.
  const fulfilmentStoresRef = useRef<MerchantFulfilmentStores | null>(null)
  if (fulfilmentStoresRef.current === null)
    fulfilmentStoresRef.current = createMerchantFulfilmentStores()
  const fulfilmentStores = fulfilmentStoresRef.current
  const merchantInvoiceModule = fulfilmentStores.invoices
  const selectedOrderResetRef = useRef<string | null>(null)
  const invoicePrefillRef = useRef<string | null>(null)
  const invoiceEditedRef = useRef(false)
  const editInvoiceAmount = useCallback((value: string) => {
    invoiceEditedRef.current = true
    setInvoiceAmount(value)
  }, [])
  const editInvoiceCurrency = useCallback((value: string) => {
    invoiceEditedRef.current = true
    setInvoiceCurrency(value)
  }, [])
  const invoiceAmountNumber = useMemo(() => {
    const amount = Number(invoiceAmount)
    if (!Number.isFinite(amount) || amount < 0) return 0
    const normalized = normalizeCurrencyAmount(amount, invoiceCurrency)
    return normalized.status === "ok" ? normalized.amount : 0
  }, [invoiceAmount, invoiceCurrency])
  const invoiceAmountSats = useMemo(
    () =>
      invoiceCurrency
        ? convertCommerceAmountToSats(
            invoiceAmountNumber,
            invoiceCurrency,
            btcUsdRate
          )
        : null,
    [btcUsdRate, invoiceAmountNumber, invoiceCurrency]
  )

  useLayoutEffect(() => {
    orderActionLockRef.current = false
    setPendingDestructiveAction(null)
    setReopenConfirmation(null)
    setReopenConfirmationError(null)
    setPaymentConfirmationTarget(null)
  }, [authGeneration, signerConnected])

  const flash = useCallback((message: string) => {
    setSuccessFlash(message)
  }, [])

  const nwc = useMerchantPaymentAutomation()
  const invoiceSource: MerchantInvoiceActionSource =
    invoiceSourceOverride ??
    (nwc.receivingWalletId ? "wallet" : "profile_lud16")
  const profileLud16 =
    getProfilePaymentAddress(merchantProfileQuery.profileContext) ?? ""
  const profileInvoiceAvailable = isValidLud16Address(profileLud16)
  const nwcInvoiceAvailable =
    !!nwc.connection && nwc.canCreateInvoices && nwc.addressStatus === "match"
  const selectedInvoiceSourceAvailable =
    invoiceSource === "wallet"
      ? !!nwc.receivingWalletId
      : invoiceSource === "profile_lud16"
        ? profileInvoiceAvailable
        : invoiceSource === "webln"
          ? weblnAvailable
          : invoiceSource === "nwc"
            ? nwcInvoiceAvailable
            : true
  /** The create-invoice button's guard, apart from a pending order action. */
  const invoiceReady = !(
    !selectedInvoiceSourceAvailable ||
    !(invoiceAmountNumber > 0) ||
    !invoiceAmountSats ||
    (invoiceSource === "manual" && !invoice.trim())
  )

  const selectedOrderContextRef = useRef({
    merchantPubkey: pubkey,
    buyerPubkey: selected?.buyerPubkey,
    orderId: selected?.orderId,
  })
  useLayoutEffect(() => {
    selectedOrderContextRef.current = {
      merchantPubkey: pubkey,
      buyerPubkey: selected?.buyerPubkey,
      orderId: selected?.orderId,
    }
  }, [pubkey, selected?.buyerPubkey, selected?.orderId])
  const isCurrentSelectedOrder = (
    merchantPubkey: string,
    buyerPubkey: string,
    orderId: string
  ) => {
    const current = selectedOrderContextRef.current
    return (
      current.merchantPubkey === merchantPubkey &&
      current.buyerPubkey === buyerPubkey &&
      current.orderId === orderId
    )
  }
  const acceptedInvoiceCheckpointFailure =
    acceptedOrderNotice?.label === "Invoice" &&
    acceptedOrderNotice.delivery.checkpointFailure === true &&
    acceptedOrderNotice.merchantPubkey === pubkey &&
    acceptedOrderNotice.buyerPubkey === selected?.buyerPubkey &&
    acceptedOrderNotice.orderId === selected?.orderId
  const pendingInvoiceQueryToken = useMemo(
    () => getPendingInvoiceQueryToken(selected),
    [selected]
  )
  const selectedStockDecisionId = selected
    ? `${pubkey ?? "none"}:${selected.id}`
    : null
  const localStockJournalQuery = useQuery({
    queryKey: merchantOrderQueryKeys.stockJournal(pubkey, selected?.orderId),
    queryFn: () =>
      getLocalProductStockRecoveryForOrder(pubkey!, selected!.orderId),
    enabled: !!pubkey && !!selected,
  })
  const localStockJournal = useMemo(
    () => localStockJournalQuery.data ?? [],
    [localStockJournalQuery.data]
  )
  const selectedOrderMessage = selected?.messages?.find(
    (message) => message.type === "order"
  )
  const selectedOrder =
    selectedOrderMessage?.type === "order" ? selectedOrderMessage.payload : null
  const acceptedInventoryQuery = useQuery({
    queryKey: merchantOrderQueryKeys.acceptedInventory(
      pubkey,
      selected?.orderId,
      selectedOrderMessage?.id
    ),
    queryFn: async () =>
      (await readMerchantAcceptedOrder({
        merchantPubkey: pubkey!,
        orderId: selected!.orderId,
        order: selectedOrder,
      })) ?? null,
    enabled: !!pubkey && !!selected,
    retry: false,
  })
  const acceptedInventory = useMemo(
    () =>
      acceptedInventoryQuery.data &&
      selectedOrder &&
      matchesMerchantOrderAcceptance(acceptedInventoryQuery.data, selectedOrder)
        ? acceptedInventoryQuery.data
        : undefined,
    [acceptedInventoryQuery.data, selectedOrder]
  )
  const inventoryAcceptanceConflict =
    acceptedInventoryQuery.isError ||
    (!!acceptedInventoryQuery.data && !acceptedInventory)
  const inventoryAcceptanceReady =
    acceptedInventoryQuery.isSuccess && !inventoryAcceptanceConflict
  const [inventoryNotice, setInventoryNotice] = useState("")
  const selectedOrderCurrency =
    selectedOrderMessage?.type === "order"
      ? selectedOrderMessage.payload.currency
      : null
  const invoiceCurrencyUnsupported =
    !!selectedOrderCurrency &&
    normalizeInvoiceCurrencyChoice(selectedOrderCurrency) === ""
  const orderProductRecords = orderProductsQuery.data?.data
  const invoiceSuggestion = useMemo(
    () =>
      selectedOrder
        ? suggestOrderInvoiceAmountSats(
            selectedOrder,
            (orderProductRecords ?? []).map((record) => record.product),
            btcUsdRate,
            { fiatQuoteAccepted: !!acceptedInventory }
          )
        : null,
    [acceptedInventory, btcUsdRate, orderProductRecords, selectedOrder]
  )
  const invoicePriceWarning =
    !invoiceSuggestion || invoiceSuggestion.status === "bound"
      ? null
      : invoiceSuggestion.status === "below_listing"
        ? `The buyer's quote does not match your listing: ${invoiceSuggestion.reason} The amount was not filled in.`
        : "Your listing prices or exchange rates are not loaded, so the buyer's quoted total was not filled in. Check your listings before you set the invoice amount."

  useEffect(() => {
    const selectedId = selectedStockDecisionId
    if (selectedOrderResetRef.current === selectedId) return
    selectedOrderResetRef.current = selectedId
    invoicePrefillRef.current = null
    invoiceEditedRef.current = false

    setSuccessFlash(null)
    setReopenConfirmation(null)
    setReopenConfirmationError(null)
    setPaymentConfirmationTarget(null)
    const pendingStockDeliveries =
      pubkey && selected
        ? getUnsettledStockDeliveries(
            fulfilmentStoresRef.current!,
            pubkey,
            selected.orderId
          )
        : []
    const pendingStockDelivery = pendingStockDeliveries[0]
    setStockDelivery(
      pendingStockDelivery
        ? {
            orderId: pendingStockDelivery.orderId,
            adjustment: pendingStockDelivery.adjustment,
            notice: buildLocalProductRetryNotice("publish"),
            signedEvent: pendingStockDelivery.signedEvent,
          }
        : null
    )
    if (pubkey && pendingStockDeliveries.length > 0) {
      setSessionStockDecisionKeys((current) => {
        const next = new Set(current)
        for (const delivery of pendingStockDeliveries) {
          next.add(`${pubkey}:${delivery.adjustment.key}`)
        }
        return next
      })
    }
    setStockDecisionHydratedSelectionId(selectedId)
    setOrderDetailsOpen(false)
    setMessagesOpen(false)
    setInvoice("")
    setInvoiceSourceOverride(null)
    setInvoiceAmount("")
    setInvoiceCurrency("USD")
    setInvoiceNote("")
    setCarrier("")
    setTrackingNumber("")
    setTrackingUrl("")
    setShippingNote("")
    setReplyNote("")
    const firstOrder = selected?.messages?.find(
      (message) => message.type === "order"
    )
    if (firstOrder?.type !== "order") return
    setInvoiceCurrency(
      normalizeInvoiceCurrencyChoice(firstOrder.payload.currency)
    )
  }, [pubkey, selected, selectedStockDecisionId])

  // The buyer's subtotal is a quote, not a price: prefill only from the
  // merchant's own listings, once per selection, and never over an edit.
  useEffect(() => {
    if (!selectedStockDecisionId || invoiceSuggestion?.status !== "bound")
      return
    if (invoicePrefillRef.current === selectedStockDecisionId) return
    invoicePrefillRef.current = selectedStockDecisionId
    if (invoiceEditedRef.current) return
    setInvoiceAmount(String(invoiceSuggestion.amountSats))
    setInvoiceCurrency("SATS")
  }, [selectedStockDecisionId, invoiceSuggestion])

  useEffect(() => {
    if (!pubkey || !selected || !localStockJournalQuery.isSuccess) return
    const pending = localStockJournal.find(
      (row) => row.checkpoint.state === "pending"
    )
    if (pending) {
      setStockDelivery({
        orderId: pending.checkpoint.orderId,
        adjustment: pending.checkpoint.adjustment,
        notice: buildLocalProductRetryNotice("publish"),
        signedEvent: pending.signedEvent,
        authority: "journal",
      })
      setSessionStockDecisionKeys((current) => {
        const next = new Set(current)
        next.add(`${pubkey}:${pending.checkpoint.adjustment.key}`)
        return next
      })
    } else {
      setStockDelivery((current) =>
        current?.authority === "journal" && current.orderId === selected.orderId
          ? null
          : current
      )
    }
  }, [pubkey, selected, localStockJournal, localStockJournalQuery.isSuccess])

  const orderSummary = useMemo(
    () => (selected ? getMerchantOrderSummary(selected) : null),
    [selected]
  )
  const isGuestOrder = selected ? isMerchantGuestOrder(selected) : false
  const orderView = deriveMerchantOrderView({
    merchantPubkey: pubkey,
    selected,
    orderSummary,
    acceptedInventory,
    inventoryAcceptanceConflict,
    inventoryAcceptanceReady,
    paymentConfirmationTarget,
  })
  const { merchantOrderState, canSendInvoice, selectedInvoiceScope } = orderView
  // Confirming payment on an unaccepted order accepts it; a price now below
  // the listing (e.g. raised after the buyer paid) needs the merchant's consent.
  // Consent is offered only when it is all the order lacks.
  const buyerQuoteSuggestion =
    selectedOrder && invoiceSuggestion?.status === "below_listing"
      ? suggestOrderInvoiceAmountSats(
          selectedOrder,
          (orderProductRecords ?? []).map((record) => record.product),
          btcUsdRate,
          { buyerQuoteAccepted: true }
        )
      : null
  const paymentAcceptsOrder = !acceptedInventory && !merchantOrderState.accepted
  // A blocker the buyer's price cannot fix, e.g. a listing currency change.
  const paymentPriceBlocker =
    paymentAcceptsOrder && buyerQuoteSuggestion?.status === "below_listing"
      ? `This order does not match the listing loaded here: ${buyerQuoteSuggestion.reason} Refresh Orders if you changed the listing.`
      : null
  const paymentPriceWarning =
    !paymentAcceptsOrder ||
    !invoiceSuggestion ||
    invoiceSuggestion.status === "bound" ||
    buyerQuoteSuggestion?.status === "below_listing"
      ? null
      : invoiceSuggestion.status === "below_listing"
        ? `This order's price does not match your current listing: ${invoiceSuggestion.reason} Confirming accepts the order at the buyer's price.`
        : "Your listing prices or exchange rates are not loaded, so this order's price was not checked against your listing. Confirming accepts the order at the buyer's price."

  // Not memoised: the decision store is read on every render.
  const stockView = deriveMerchantOrderStockView({
    merchantPubkey: pubkey,
    selected,
    orderSummary,
    acceptedInventory,
    inventoryAcceptanceReady,
    stockDecisionHydratedSelectionId,
    selectedStockDecisionId,
    localStockJournalLoaded: localStockJournalQuery.isSuccess,
    localStockJournal,
    orderProducts: orderProductsQuery.data?.data ?? [],
    stockDelivery,
    sessionStockDecisionKeys,
    merchantOrderState,
    stockDecisionStore: fulfilmentStores.decisions,
  })
  const pendingInvoiceQuery = useQuery({
    queryKey: merchantOrderQueryKeys.pendingInvoice(pendingInvoiceQueryToken),
    enabled: canSendInvoice && !!selectedInvoiceScope,
    queryFn: async () => {
      try {
        return await merchantInvoiceModule.getStatus(selectedInvoiceScope!)
      } catch {
        throw new Error("Could not load the saved invoice status.")
      }
    },
  })

  // Built every render: React Query runs a mutation's mutationFn and
  // onSuccess from the render before the click.
  const orderScope: MerchantOrderScope = {
    merchantPubkey: pubkey,
    authenticatedPubkey,
    captureFreshOrderAuthority,
    isCurrentOrderAction,
    isCurrentOrderAccount,
    isCurrentSelectedOrder,
    selected,
    selectedOrder,
    view: orderView,
    orderProducts: orderProductsQuery.data?.data ?? [],
    pricingRate: btcUsdRate,
    sessionStockDecisionKeys,
    lock: orderActionLockRef,
    stores: fulfilmentStores,
    setInventoryNotice,
    setStockDelivery,
    updateSessionStockDecisionKeys: setSessionStockDecisionKeys,
    flash,
    refreshAcceptedInventory: (merchantPubkey, orderId) =>
      queryClient.invalidateQueries({
        queryKey: merchantOrderQueryKeys.acceptedInventoryForOrder(
          merchantPubkey,
          orderId
        ),
      }),
    refreshStockJournal: (merchantPubkey, orderId) =>
      queryClient.invalidateQueries({
        queryKey: merchantOrderQueryKeys.stockJournal(merchantPubkey, orderId),
      }),
    refreshProducts: invalidateProductQueries,
    refreshOrderHistory: invalidateOrderQueries,
  }

  return {
    selected,
    selectedOrderMessage,
    selectedOrder,
    orderSummary,
    isGuestOrder,
    view: orderView,
    /** Not memoised; read on every render. */
    stockView,
    acceptedInventory,
    inventoryAcceptanceConflict,
    inventoryNotice,
    acceptedOrderNotice,
    setAcceptedOrderNotice,
    acceptedInvoiceCheckpointFailure,
    pendingInvoiceQuery,
    invoiceForm: {
      invoice,
      setInvoice,
      setInvoiceSourceOverride,
      invoiceAmount,
      setInvoiceAmount: editInvoiceAmount,
      invoiceCurrency,
      setInvoiceCurrency: editInvoiceCurrency,
      invoiceNote,
      setInvoiceNote,
      invoiceSource,
      invoiceAmountNumber,
      invoiceAmountSats,
      selectedOrderCurrency,
      invoiceCurrencyUnsupported,
      invoicePriceWarning,
      invoiceReady,
      nwc,
      profileInvoiceAvailable,
      nwcInvoiceAvailable,
      weblnAvailable,
    },
    shippingForm: {
      carrier,
      setCarrier,
      trackingNumber,
      setTrackingNumber,
      trackingUrl,
      setTrackingUrl,
      shippingNote,
      setShippingNote,
    },
    reply: { replyNote, setReplyNote },
    successFlash,
    flash,
    orderDetailsOpen,
    setOrderDetailsOpen,
    messagesOpen,
    setMessagesOpen,
    dialogs: {
      pendingDestructiveAction,
      setPendingDestructiveAction,
      reopenConfirmation,
      setReopenConfirmation,
      reopenConfirmationError,
      setReopenConfirmationError,
      setPaymentConfirmationTarget,
      paymentPriceWarning,
      paymentPriceBlocker,
    },
    setStockDelivery,
    scope: orderScope,
    isCurrentSelectedOrder,
  }
}
