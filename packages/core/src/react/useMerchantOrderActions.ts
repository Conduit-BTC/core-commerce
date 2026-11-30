// The seller's order actions for the selected order: invoice create and
// resend, payment confirmed by hand, acceptance retry, status changes,
// reopen, shipping and message, each a mutation over the fulfilment workflow
// with its screen update; the busy flags; the reset of every action when the
// signer authority changes; and the dialog confirmations.
//
// The Orders screen calls this hook last: its authority reset also resets the
// stock mutation from useMerchantOrderStock.
import { useLayoutEffect, useRef } from "react"
import { useMutation } from "@tanstack/react-query"
import {
  advanceMerchantOrderStatus,
  confirmMerchantOrderPayment,
  createMerchantOrderInvoice,
  reopenMerchantOrder,
  resendMerchantOrderInvoice,
  retryMerchantAcceptancePublication,
  sendMerchantOrderNote,
  sendMerchantShippingUpdate,
} from "../engine/merchant/fulfilment/index"
import type { MerchantInvoiceActionSource } from "../protocol/orders/merchant-invoice-rules"
import {
  captureMerchantPaymentConfirmationTarget,
  isMerchantOrderActionSurfacePending,
} from "../protocol/orders/merchant-order-action-view"
import {
  isReopenConfirmationCurrent,
  type MerchantReopenInput,
} from "../protocol/orders/merchant-order-view"
import type { MerchantConversationSummary } from "../protocol/orders/order-conversation-summary"
import type { KnownOrderStatus } from "../protocol/orders/order-schema"
import type { MerchantOrderAction } from "../protocol/orders/order-status"
import type { MerchantPaymentConfirmationInput } from "../protocol/orders/order-payment-release"
import type { MerchantOrder } from "./useMerchantOrder"
import type { MerchantOrderStock } from "./useMerchantOrderStock"
import {
  merchantOrderQueryKeys,
  type MerchantOrders,
} from "./useMerchantOrders"

export function useMerchantOrderActions(
  orders: MerchantOrders,
  order: MerchantOrder,
  stock: MerchantOrderStock
) {
  const {
    pubkey,
    hasAccount,
    signerConnected,
    authGeneration,
    signerReadiness,
    isCurrentOrderAction,
    queryClient,
    weblnAvailable,
    invalidateOrderQueries,
  } = orders
  const {
    selected,
    selectedOrder,
    isCurrentSelectedOrder,
    setAcceptedOrderNotice,
    flash,
  } = order
  const orderScope = order.scope
  const {
    invoice,
    setInvoice,
    invoiceNote,
    setInvoiceNote,
    invoiceAmountSats,
    nwc,
    profileInvoiceAvailable,
    nwcInvoiceAvailable,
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
  const { setReplyNote } = order.reply
  const {
    pendingDestructiveAction,
    setPendingDestructiveAction,
    reopenConfirmation,
    setReopenConfirmation,
    setReopenConfirmationError,
    setPaymentConfirmationTarget,
    paymentPriceWarning,
  } = order.dialogs
  const {
    buyerInboxKnown,
    operationalDelivery,
    currentReopenInput,
    paymentConfirmationSelection,
  } = order.view
  const { stockUpdateMutation } = stock

  const createInvoiceMutation = useMutation({
    mutationFn: (source: MerchantInvoiceActionSource) =>
      createMerchantOrderInvoice(orderScope, source, {
        invoice,
        invoiceNote,
        invoiceAmountSats,
        nwc,
        profileInvoiceAvailable,
        weblnAvailable,
        nwcInvoiceAvailable,
      }),
    onSuccess: ({ authority, invoiceScope, delivery }) => {
      if (delivery)
        setAcceptedOrderNotice({
          merchantPubkey: invoiceScope.merchantPubkey,
          buyerPubkey: invoiceScope.buyerPubkey,
          orderId: invoiceScope.orderId,
          label: "Invoice",
          delivery,
        })
      if (
        !isCurrentOrderAction(authority) ||
        !isCurrentSelectedOrder(
          invoiceScope.merchantPubkey,
          invoiceScope.buyerPubkey,
          invoiceScope.orderId
        )
      )
        return
      setInvoice("")
      setInvoiceNote("")
      flash("Invoice generated and sent to the buyer's relay")
      void invalidateOrderQueries().catch(() =>
        console.warn("Could not refresh accepted invoice history")
      )
    },
    onSettled: async () => {
      try {
        await queryClient.invalidateQueries({
          queryKey: merchantOrderQueryKeys.pendingInvoices(),
        })
      } catch {
        console.warn("Could not refresh saved invoice status")
      }
    },
  })

  const retryInvoiceMutation = useMutation({
    mutationFn: () => resendMerchantOrderInvoice(orderScope),
    onSuccess: ({ authority, invoiceScope, delivery }) => {
      if (delivery)
        setAcceptedOrderNotice({
          merchantPubkey: invoiceScope.merchantPubkey,
          buyerPubkey: invoiceScope.buyerPubkey,
          orderId: invoiceScope.orderId,
          label: "Invoice",
          delivery,
        })
      if (
        !isCurrentOrderAction(authority) ||
        !isCurrentSelectedOrder(
          invoiceScope.merchantPubkey,
          invoiceScope.buyerPubkey,
          invoiceScope.orderId
        )
      )
        return
      flash("Saved invoice sent to the buyer's relay")
      void invalidateOrderQueries().catch(() =>
        console.warn("Could not refresh accepted invoice history")
      )
    },
    onSettled: async () => {
      try {
        await queryClient.invalidateQueries({
          queryKey: merchantOrderQueryKeys.pendingInvoices(),
        })
      } catch {
        console.warn("Could not refresh saved invoice status")
      }
    },
  })

  const confirmPaymentMutation = useMutation({
    mutationFn: ({
      buyerQuoteAccepted,
      ...input
    }: MerchantPaymentConfirmationInput & { buyerQuoteAccepted: boolean }) =>
      confirmMerchantOrderPayment(orderScope, input, { buyerQuoteAccepted }),
    onSuccess: ({ authority, result }, input) => {
      if (result.delivery)
        setAcceptedOrderNotice({
          merchantPubkey: input.merchantPubkey,
          buyerPubkey: input.buyerPubkey,
          orderId: input.orderId,
          label: "Payment confirmation",
          delivery: result.delivery,
        })
      if (
        !isCurrentOrderAction(authority) ||
        !isCurrentSelectedOrder(
          input.merchantPubkey,
          input.buyerPubkey,
          input.orderId
        )
      )
        return

      if (selected?.orderId === input.orderId) flash("Payment confirmed.")
      void invalidateOrderQueries().catch(() =>
        console.warn("Could not refresh accepted payment confirmation")
      )
    },
  })

  const retryInventoryMutation = useMutation({
    mutationFn: () => retryMerchantAcceptancePublication(orderScope),
  })

  const advanceStatusMutation = useMutation({
    mutationFn: (input: {
      nextStatus: KnownOrderStatus
      conversation?: MerchantConversationSummary
    }) => advanceMerchantOrderStatus(orderScope, input),
    onSuccess: ({ authority, actionConversation, delivery }) => {
      if (delivery)
        setAcceptedOrderNotice({
          merchantPubkey: authority.accountPubkey,
          buyerPubkey: actionConversation.buyerPubkey,
          orderId: actionConversation.orderId,
          label: "Status update",
          delivery,
        })
      if (
        !isCurrentOrderAction(authority) ||
        !isCurrentSelectedOrder(
          authority.accountPubkey,
          actionConversation.buyerPubkey,
          actionConversation.orderId
        )
      )
        return
      flash(
        delivery && buyerInboxKnown
          ? "Status update sent to buyer"
          : "Status recorded"
      )
      void invalidateOrderQueries().catch(() =>
        console.warn("Could not refresh accepted status update")
      )
    },
  })

  const reopenOrderMutation = useMutation({
    mutationFn: (input: MerchantReopenInput) =>
      reopenMerchantOrder(orderScope, input),
    onSuccess: ({ authority, delivery }, input) => {
      setAcceptedOrderNotice({
        merchantPubkey: input.merchantPubkey,
        buyerPubkey: input.buyerPubkey,
        orderId: input.orderId,
        label: "Reopen update",
        delivery,
      })
      if (
        !isCurrentOrderAction(authority) ||
        !isCurrentSelectedOrder(
          input.merchantPubkey,
          input.buyerPubkey,
          input.orderId
        )
      )
        return
      setReopenConfirmation(null)
      setReopenConfirmationError(null)
      flash(
        input.delivery === "buyer_and_self"
          ? "Reopen update submitted for buyer delivery"
          : "Reopen update recorded in your encrypted order history"
      )
      void invalidateOrderQueries().catch(() =>
        console.warn("Could not refresh accepted reopen update")
      )
    },
  })

  const shippingMutation = useMutation({
    mutationFn: () =>
      sendMerchantShippingUpdate(orderScope, {
        trackingNumber,
        carrier,
        trackingUrl,
        shippingNote,
      }),
    onSuccess: ({
      authority,
      actionConversation,
      delivery,
      buyerInboxKnown,
      draft,
    }) => {
      if (delivery)
        setAcceptedOrderNotice({
          merchantPubkey: authority.accountPubkey,
          buyerPubkey: actionConversation.buyerPubkey,
          orderId: actionConversation.orderId,
          label: "Shipping update",
          delivery,
        })
      if (
        !isCurrentOrderAction(authority) ||
        !isCurrentSelectedOrder(
          authority.accountPubkey,
          actionConversation.buyerPubkey,
          actionConversation.orderId
        )
      )
        return
      setCarrier((current) => (current === draft.carrier ? "" : current))
      setTrackingNumber((current) =>
        current === draft.trackingNumber ? "" : current
      )
      setTrackingUrl((current) =>
        current === draft.trackingUrl ? "" : current
      )
      setShippingNote((current) =>
        current === draft.shippingNote ? "" : current
      )
      flash(
        buyerInboxKnown
          ? "Shipping update sent to buyer"
          : "Shipping update recorded"
      )
      void invalidateOrderQueries().catch(() =>
        console.warn("Could not refresh accepted shipping update")
      )
    },
  })

  const noteMutation = useMutation({
    mutationFn: (content: string) => sendMerchantOrderNote(orderScope, content),
    onSuccess: ({ authority, actionConversation, content, delivery }) => {
      if (delivery)
        setAcceptedOrderNotice({
          merchantPubkey: authority.accountPubkey,
          buyerPubkey: actionConversation.buyerPubkey,
          orderId: actionConversation.orderId,
          label: "Message",
          delivery,
        })
      if (
        !isCurrentOrderAction(authority) ||
        !isCurrentSelectedOrder(
          authority.accountPubkey,
          actionConversation.buyerPubkey,
          actionConversation.orderId
        )
      )
        return
      setReplyNote((current) => (current === content ? "" : current))
      flash("Message sent to buyer")
      void invalidateOrderQueries().catch(() =>
        console.warn("Could not refresh accepted reply history")
      )
    },
  })

  const orderDeliveryPending =
    !hasAccount ||
    stockUpdateMutation.isPending ||
    confirmPaymentMutation.isPending ||
    reopenOrderMutation.isPending ||
    isMerchantOrderActionSurfacePending({
      generateInvoice: createInvoiceMutation.isPending,
      sendInvoice: retryInvoiceMutation.isPending,
      advanceStatus: advanceStatusMutation.isPending,
      recordShipping: shippingMutation.isPending,
    })
  const orderActionPending = !signerConnected || orderDeliveryPending

  const previousOrderAuthorityKeyRef = useRef(
    `${authGeneration}:${signerReadiness}`
  )
  useLayoutEffect(() => {
    const authorityKey = `${authGeneration}:${signerReadiness}`
    if (previousOrderAuthorityKeyRef.current === authorityKey) return
    previousOrderAuthorityKeyRef.current = authorityKey
    if (stockUpdateMutation.variables?.action === "update") {
      stockUpdateMutation.reset()
    }
    createInvoiceMutation.reset()
    retryInvoiceMutation.reset()
    confirmPaymentMutation.reset()
    advanceStatusMutation.reset()
    reopenOrderMutation.reset()
    shippingMutation.reset()
    noteMutation.reset()
  }, [
    advanceStatusMutation,
    authGeneration,
    confirmPaymentMutation,
    createInvoiceMutation,
    noteMutation,
    reopenOrderMutation,
    retryInvoiceMutation,
    shippingMutation,
    signerReadiness,
    stockUpdateMutation,
  ])

  /** A primary action button: confirm payment and reopen open their dialog first. */
  const runPrimaryAction = (action: MerchantOrderAction) => {
    if (action.action === "confirm_payment") {
      if (!selected) return
      confirmPaymentMutation.reset()
      setPaymentConfirmationTarget(
        captureMerchantPaymentConfirmationTarget(selected)
      )
      return
    }
    if (action.action === "reopen") {
      reopenOrderMutation.reset()
      setReopenConfirmationError(null)
      setReopenConfirmation(currentReopenInput)
      return
    }
    if (action.status) {
      advanceStatusMutation.mutate({
        nextStatus: action.status,
      })
    }
  }

  const confirmDestructive = () => {
    if (!pendingDestructiveAction?.status) return
    advanceStatusMutation.mutate({
      nextStatus: pendingDestructiveAction.status,
    })
    setPendingDestructiveAction(null)
  }

  /** Reopens the order the dialog was opened for, if it is still the current cancellation. */
  const confirmReopen = () => {
    if (reopenConfirmation) {
      if (
        !isReopenConfirmationCurrent(reopenConfirmation, currentReopenInput)
      ) {
        setReopenConfirmationError(
          "This order changed while the confirmation was open. Close this dialog and refresh Orders, then review the current cancellation before trying again."
        )
        return
      }
      setReopenConfirmationError(null)
      reopenOrderMutation.mutate(reopenConfirmation)
    }
  }

  /** Confirms payment for the order the dialog was opened for, as frozen then. */
  const confirmPayment = () => {
    if (!paymentConfirmationSelection || !pubkey) {
      setPaymentConfirmationTarget(null)
      return
    }
    confirmPaymentMutation.mutate({
      merchantPubkey: pubkey,
      buyerPubkey: paymentConfirmationSelection.buyerPubkey,
      orderId: paymentConfirmationSelection.orderId,
      delivery: operationalDelivery,
      order: selectedOrder,
      // Only with the warning the dialog showed when the merchant confirmed.
      buyerQuoteAccepted: paymentPriceWarning !== null,
    })
    setPaymentConfirmationTarget(null)
  }

  return {
    createInvoiceMutation,
    retryInvoiceMutation,
    confirmPaymentMutation,
    retryInventoryMutation,
    advanceStatusMutation,
    reopenOrderMutation,
    shippingMutation,
    noteMutation,
    orderDeliveryPending,
    orderActionPending,
    runPrimaryAction,
    confirmDestructive,
    confirmReopen,
    confirmPayment,
  }
}
