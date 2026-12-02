import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  convertCommerceAmountToSats,
  isValidLud16Address,
} from "../protocol/checkout/lightning-invoice"
import { getProfilePaymentAddress } from "../protocol/identity/profile-frontier"
import type { MerchantInvoiceActionSource } from "../protocol/orders/merchant-invoice-rules"
import { normalizeInvoiceCurrencyChoice } from "../protocol/orders/merchant-order-view"
import {
  getInvoiceTotalMismatchWarning,
  suggestOrderInvoiceAmountSats,
} from "../protocol/orders/order-price-binding"
import type { OrderInvoiceSuggestion } from "../protocol/orders/order-price-binding"
import type { OrderSchema } from "../protocol/orders/order-schema"
import { normalizeCurrencyAmount } from "../protocol/pricing/index"
import { getMerchantPriceBindingPolicy } from "../engine/merchant/merchant-order-acceptance"
import { useMerchantPaymentAutomation } from "./useMerchantPaymentAutomation"
import type { MerchantOrders } from "./useMerchantOrders"

/** The selected order the form invoices. */
interface MerchantInvoiceFormOrder {
  /** Changes with each newly selected order; the form resets once per value. */
  selectionId: string | null
  order: OrderSchema | null
  /** The order is accepted on this device: its fiat sats quote stands. */
  accepted: boolean
  /** Confirming payment would accept the order first. */
  paymentAcceptsOrder: boolean
}

/**
 * Whether confirming payment with the warning shown means the seller accepts
 * the buyer's item prices (`buyerQuoteAccepted`). Only a warning about item
 * prices or unloaded prices does; the unpriced-shipping warning is about
 * shipping alone, so the item prices are still checked against the fresh
 * listing at acceptance.
 */
export function isBuyerQuoteConsentWarning(
  status: OrderInvoiceSuggestion["status"] | undefined
): boolean {
  return status === "below_listing" || status === "unverified"
}

/**
 * The selected order's invoice form on the seller Orders screen: what the
 * seller types, the invoice source and whether it can be used, and whether
 * "Create invoice" is ready. A newly selected order empties it and sets the
 * order's currency; the amount is filled in only from the seller's own
 * listings (`invoicePriceWarning` says why not), once per selection and never
 * over the seller's edit. `paymentPriceWarning` and `paymentPriceBlocker` are
 * what confirming payment on an order it would accept must show.
 */
export function useMerchantInvoiceForm(
  {
    btcUsdRate,
    merchantProfileQuery,
    orderProductsQuery,
    weblnAvailable,
  }: Pick<
    MerchantOrders,
    | "btcUsdRate"
    | "merchantProfileQuery"
    | "orderProductsQuery"
    | "weblnAvailable"
  >,
  {
    selectionId,
    order,
    accepted,
    paymentAcceptsOrder,
  }: MerchantInvoiceFormOrder
) {
  const [invoice, setInvoice] = useState("")
  const [invoiceSourceOverride, setInvoiceSourceOverride] =
    useState<MerchantInvoiceActionSource | null>(null)
  const [invoiceAmount, setInvoiceAmount] = useState("")
  const [invoiceCurrency, setInvoiceCurrency] = useState("USD")
  const [invoiceNote, setInvoiceNote] = useState("")
  const resetRef = useRef<string | null>(null)
  const prefillRef = useRef<string | null>(null)
  const editedRef = useRef(false)
  const editInvoiceAmount = useCallback((value: string) => {
    editedRef.current = true
    setInvoiceAmount(value)
  }, [])
  const editInvoiceCurrency = useCallback((value: string) => {
    editedRef.current = true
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

  const invoiceTotalWarning = order
    ? getInvoiceTotalMismatchWarning(order, invoiceAmountSats)
    : null

  const orderProductRecords = orderProductsQuery.data?.data
  const invoiceSuggestion = useMemo(
    () =>
      order
        ? suggestOrderInvoiceAmountSats(
            order,
            (orderProductRecords ?? []).map((record) => record.product),
            btcUsdRate,
            getMerchantPriceBindingPolicy(),
            { fiatQuoteAccepted: accepted }
          )
        : null,
    [accepted, btcUsdRate, order, orderProductRecords]
  )
  const invoicePriceWarning =
    !invoiceSuggestion || invoiceSuggestion.status === "bound"
      ? null
      : invoiceSuggestion.status === "below_listing"
        ? `The buyer's quote does not match your listing: ${invoiceSuggestion.reason} The amount was not filled in.`
        : invoiceSuggestion.status === "shipping_unpriced"
          ? `${invoiceSuggestion.reason} The amount was not filled in: set it with the shipping you agreed with the buyer.`
          : "Your listing prices or exchange rates are not loaded, so the buyer's quoted total was not filled in. Check your listings before you set the invoice amount."
  // Confirming payment on an unaccepted order accepts it; a price now below
  // the listing (e.g. raised after the buyer paid) needs the merchant's consent.
  // Consent is offered only when it is all the order lacks.
  const buyerQuoteSuggestion =
    order && invoiceSuggestion?.status === "below_listing"
      ? suggestOrderInvoiceAmountSats(
          order,
          (orderProductRecords ?? []).map((record) => record.product),
          btcUsdRate,
          getMerchantPriceBindingPolicy(),
          { buyerQuoteAccepted: true }
        )
      : null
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
        : invoiceSuggestion.status === "shipping_unpriced"
          ? `${invoiceSuggestion.reason} Confirming accepts the order at the buyer's shipping.`
          : "Your listing prices or exchange rates are not loaded, so this order's price was not checked against your listing. Confirming accepts the order at the buyer's price."
  /** Confirming with `paymentPriceWarning` accepts the buyer's item prices. */
  const paymentPriceConsent =
    paymentPriceWarning !== null &&
    isBuyerQuoteConsentWarning(invoiceSuggestion?.status)

  // A newly selected order empties the form and sets the order's currency.
  useEffect(() => {
    if (resetRef.current === selectionId) return
    resetRef.current = selectionId
    prefillRef.current = null
    editedRef.current = false
    setInvoice("")
    setInvoiceSourceOverride(null)
    setInvoiceAmount("")
    setInvoiceCurrency(
      order ? normalizeInvoiceCurrencyChoice(order.currency) : "USD"
    )
    setInvoiceNote("")
  }, [order, selectionId])

  // The buyer's subtotal is a quote, not a price: prefill only from the
  // merchant's own listings, once per selection, and never over an edit.
  // Declared after the reset, so it runs after it.
  useEffect(() => {
    if (!selectionId || invoiceSuggestion?.status !== "bound") return
    if (prefillRef.current === selectionId) return
    prefillRef.current = selectionId
    if (editedRef.current) return
    setInvoiceAmount(String(invoiceSuggestion.amountSats))
    setInvoiceCurrency("SATS")
  }, [selectionId, invoiceSuggestion])

  return {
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
    invoicePriceWarning,
    invoiceTotalWarning,
    invoiceReady,
    nwc,
    profileInvoiceAvailable,
    nwcInvoiceAvailable,
    weblnAvailable,
    paymentPriceWarning,
    paymentPriceConsent,
    paymentPriceBlocker,
  }
}
