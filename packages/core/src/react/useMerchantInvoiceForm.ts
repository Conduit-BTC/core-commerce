import { useCallback, useMemo, useState } from "react"
import {
  convertCommerceAmountToSats,
  isValidLud16Address,
} from "../protocol/checkout/lightning-invoice"
import { getProfilePaymentAddress } from "../protocol/identity/profile-frontier"
import type { MerchantInvoiceActionSource } from "../protocol/orders/merchant-invoice-rules"
import { normalizeInvoiceCurrencyChoice } from "../protocol/orders/merchant-order-view"
import type { OrderSchema } from "../protocol/orders/order-schema"
import { normalizeCurrencyAmount } from "../protocol/pricing/index"
import { useMerchantPaymentAutomation } from "./useMerchantPaymentAutomation"
import type { MerchantOrders } from "./useMerchantOrders"

/**
 * The selected order's invoice form on the seller Orders screen: what the
 * seller types, the invoice source and whether it can be used, and whether
 * "Create invoice" is ready. `resetInvoiceForm` empties it for a newly
 * selected order and fills the amount and currency from that order.
 */
export function useMerchantInvoiceForm({
  btcUsdRate,
  merchantProfileQuery,
  weblnAvailable,
}: Pick<
  MerchantOrders,
  "btcUsdRate" | "merchantProfileQuery" | "weblnAvailable"
>) {
  const [invoice, setInvoice] = useState("")
  const [invoiceSourceOverride, setInvoiceSourceOverride] =
    useState<MerchantInvoiceActionSource | null>(null)
  const [invoiceAmount, setInvoiceAmount] = useState("")
  const [invoiceCurrency, setInvoiceCurrency] = useState("USD")
  const [invoiceNote, setInvoiceNote] = useState("")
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

  const resetInvoiceForm = useCallback((order: OrderSchema | null) => {
    setInvoice("")
    setInvoiceSourceOverride(null)
    setInvoiceAmount("")
    setInvoiceCurrency("USD")
    setInvoiceNote("")
    if (!order) return
    setInvoiceAmount(String(order.subtotal))
    setInvoiceCurrency(normalizeInvoiceCurrencyChoice(order.currency))
  }, [])

  return {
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
    invoiceReady,
    nwc,
    profileInvoiceAvailable,
    nwcInvoiceAvailable,
    weblnAvailable,
    resetInvoiceForm,
  }
}
