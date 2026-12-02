// The seller's invoice actions behind the Orders screen: create and send,
// and resend the saved invoice. The screen's own bodies over a
// MerchantOrderScope and the invoice form.
import type { MerchantInvoiceActionSource } from "../../../protocol/orders/merchant-invoice-rules"
import type { MerchantInvoiceSelection } from "../merchant-invoice"
import { runExclusiveOrderAction } from "../merchant-order-action"
import { assertBuyerHasNostrInbox } from "./order-actions"
import type { MerchantOrderScope } from "./scope"

/** The invoice form and the invoice sources this device offers. */
export interface MerchantInvoiceForm {
  invoice: string
  invoiceNote: string
  invoiceAmountSats: number | null
  nwc: {
    receivingWalletId: string | null
    connection:
      Extract<MerchantInvoiceSelection, { type: "nwc" }>["connection"] | null
  }
  profileInvoiceAvailable: boolean
  weblnAvailable: boolean
  nwcInvoiceAvailable: boolean
}

const INVOICE_ACTION_ERROR_MESSAGES: Record<
  MerchantInvoiceActionSource,
  string
> = {
  wallet: "Open the selected receiving wallet in Wallets and try again.",
  profile_lud16:
    "Could not create an invoice from the profile Lightning address. Try again or choose another source.",
  webln:
    "Could not create an invoice with the browser wallet. Try again or choose another source.",
  nwc: "Could not create an invoice with the connected wallet. Check the wallet connection or choose another source.",
  manual:
    "Could not validate and send the pasted invoice. Check it and try again.",
}

/**
 * Refusals this code writes itself, before or instead of asking a provider.
 * They carry no invoice, address or credential, so the merchant sees them
 * as they are; anything else becomes the source's message.
 */
const INVOICE_ACTION_REFUSALS = new Set([
  "Merchant signer is not connected",
  "No conversation selected",
  "This order has no confirmed Nostr reply inbox. Follow up using the contact details on the order.",
  "This order is not eligible for an invoice.",
  "Amount must be greater than 0",
  "Choose a receiving wallet in Wallets.",
  "A valid profile Lightning address is required.",
  "A browser wallet is not available.",
  "The connected wallet must match the profile Lightning address.",
  "Invoice is required.",
  "An invoice was already sent for this order.",
  "A saved invoice still needs delivery. Retry it before creating another.",
  "The saved invoice was already accepted. Do not send it again.",
  "The saved invoice has an unresolved delivery attempt. Check exact delivery recovery before sending again.",
  "Another invoice action is already in progress.",
])

function safeInvoiceActionError(
  source: MerchantInvoiceActionSource,
  error: unknown
): Error {
  return error instanceof Error && INVOICE_ACTION_REFUSALS.has(error.message)
    ? new Error(error.message)
    : new Error(INVOICE_ACTION_ERROR_MESSAGES[source])
}

function resolveInvoiceSelection(
  source: MerchantInvoiceActionSource,
  form: MerchantInvoiceForm
): MerchantInvoiceSelection {
  const {
    invoice,
    nwc,
    profileInvoiceAvailable,
    weblnAvailable,
    nwcInvoiceAvailable,
  } = form
  switch (source) {
    case "wallet":
      if (!nwc.receivingWalletId)
        throw new Error("Choose a receiving wallet in Wallets.")
      return { type: "wallet", walletId: nwc.receivingWalletId }
    case "profile_lud16":
      if (!profileInvoiceAvailable) {
        throw new Error("A valid profile Lightning address is required.")
      }
      return { type: source }
    case "webln":
      if (!weblnAvailable) {
        throw new Error("A browser wallet is not available.")
      }
      return { type: source }
    case "nwc":
      if (!nwc.connection || !nwcInvoiceAvailable) {
        throw new Error(
          "The connected wallet must match the profile Lightning address."
        )
      }
      return {
        type: source,
        connection: nwc.connection,
      }
    case "manual":
      if (!invoice.trim()) throw new Error("Invoice is required.")
      return { type: source, invoice: invoice.trim() }
  }
}

/**
 * Create the invoice from the chosen source, save it, then send it. A
 * refusal this code wrote is shown as it is; every other failure inside the
 * lock becomes the source's message, since provider errors can carry
 * invoices, addresses or credentials. The lock's own refusal is not replaced.
 */
export function createMerchantOrderInvoice(
  scope: MerchantOrderScope,
  source: MerchantInvoiceActionSource,
  form: MerchantInvoiceForm
) {
  const {
    authenticatedPubkey,
    captureFreshOrderAuthority,
    isCurrentOrderAction,
  } = scope
  const {
    selectedInvoiceScope,
    canSendInvoice,
    canCreateInvoice,
    operationalDelivery,
  } = scope.view
  const { invoiceAmountSats, invoiceNote } = form
  return runExclusiveOrderAction(scope.lock, async () => {
    try {
      const authority = captureFreshOrderAuthority()
      if (!selectedInvoiceScope) {
        throw new Error("No conversation selected")
      }
      assertBuyerHasNostrInbox(scope)
      if (!canSendInvoice) {
        throw new Error("This order is not eligible for an invoice.")
      }
      // An invoice the order's history says was sent can still be paid
      // (owner decision D1): the same refusal as this device's saved one.
      if (!canCreateInvoice) {
        throw new Error("An invoice was already sent for this order.")
      }
      const amountSats = invoiceAmountSats ?? 0
      if (amountSats <= 0) {
        throw new Error("Amount must be greater than 0")
      }
      const invoiceScope = selectedInvoiceScope
      const delivery = await scope.stores.invoices.createAndDeliver({
        ...selectedInvoiceScope,
        amountSats,
        note: invoiceNote.trim() || undefined,
        delivery: operationalDelivery,
        source: resolveInvoiceSelection(source, form),
        authenticatedPubkey,
        shouldContinue: () => isCurrentOrderAction(authority),
      })
      return { authority, invoiceScope, delivery }
    } catch (error) {
      // Provider errors can contain invoices, addresses, relay responses,
      // or wallet credentials. React Query retains errors, so only expose
      // an allowlisted content-free message at this boundary.
      throw safeInvoiceActionError(source, error)
    }
  })
}

/** Send the saved invoice again, the same bytes. */
export function resendMerchantOrderInvoice(scope: MerchantOrderScope) {
  const {
    authenticatedPubkey,
    captureFreshOrderAuthority,
    isCurrentOrderAction,
  } = scope
  const { selectedInvoiceScope } = scope.view
  return runExclusiveOrderAction(scope.lock, async () => {
    try {
      const authority = captureFreshOrderAuthority()
      if (!selectedInvoiceScope) {
        throw new Error("No conversation selected")
      }
      const invoiceScope = selectedInvoiceScope
      const delivery = await scope.stores.invoices.retryDelivery({
        ...selectedInvoiceScope,
        authenticatedPubkey,
        shouldContinue: () => isCurrentOrderAction(authority),
      })
      return { authority, invoiceScope, delivery }
    } catch {
      throw new Error(
        "Could not redeliver the saved invoice. Refresh and try again."
      )
    }
  })
}
