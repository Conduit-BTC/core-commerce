import { receivingWalletBindingSchema } from "../checkout/receiving-wallet-binding"
import { normalizePubkey } from "../kernel/pubkey"
import type { StoredMerchantPendingInvoice } from "../checkout/model"

export type MerchantInvoiceSource = StoredMerchantPendingInvoice["source"]
export type MerchantPendingInvoice = StoredMerchantPendingInvoice

export type MerchantInvoiceActionSource = Exclude<MerchantInvoiceSource, "mock">

export type MerchantInvoiceScope = {
  merchantPubkey: string
  buyerPubkey: string
  orderId: string
}

export type RetryMerchantInvoiceInput = MerchantInvoiceScope & {
  authenticatedPubkey?: string | null
  shouldContinue?: () => boolean
}

export type MerchantInvoiceStatus =
  | { state: "none" }
  | {
      state: "pending" | "sent" | "accepted_unrecorded" | "delivery_unknown"
      /** Unix seconds; from then the saved invoice reads as "none". */
      expiresAt: number
    }

const MERCHANT_INVOICE_SOURCES: readonly MerchantInvoiceSource[] = [
  "wallet",
  "profile_lud16",
  "webln",
  "nwc",
  "manual",
  "mock",
]

export function pendingInvoiceId(
  merchantPubkey: string,
  orderId: string
): string {
  return `${merchantPubkey}:${orderId}`
}

export function parseStoredPendingInvoice(
  value: StoredMerchantPendingInvoice | undefined,
  expectedId: string
): MerchantPendingInvoice | null {
  if (!value) return null
  const merchantPubkey = normalizePubkey(value.merchantPubkey)
  const buyerPubkey = normalizePubkey(value.buyerPubkey)
  const orderId = value.orderId
  if (
    value.id !== expectedId ||
    !merchantPubkey ||
    !buyerPubkey ||
    typeof orderId !== "string" ||
    !orderId.trim() ||
    orderId !== orderId.trim() ||
    value.id !== pendingInvoiceId(merchantPubkey, orderId) ||
    typeof value.invoice !== "string" ||
    !value.invoice ||
    !Number.isSafeInteger(value.amountMsats) ||
    value.amountMsats <= 0 ||
    (value.note !== undefined && typeof value.note !== "string") ||
    (value.delivery !== "buyer_and_self" && value.delivery !== "self_only") ||
    !MERCHANT_INVOICE_SOURCES.includes(value.source) ||
    (value.receivingWallet !== undefined &&
      !receivingWalletBindingSchema.safeParse(value.receivingWallet).success) ||
    !Number.isSafeInteger(value.invoiceExpiresAt) ||
    (value.deliveryState !== "pending" && value.deliveryState !== "sent") ||
    !Number.isSafeInteger(value.updatedAt)
  ) {
    throw new Error("Invalid saved invoice state cannot be replaced.")
  }

  return {
    ...value,
    merchantPubkey,
    buyerPubkey,
    orderId,
  }
}
