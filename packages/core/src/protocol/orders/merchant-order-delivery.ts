// Merchant order delivery: the request to publish a merchant order message and the recipients its delivery mode names.
export type MerchantOrderDelivery = "buyer_and_self" | "self_only"

export interface PublishMerchantOrderMessageInput {
  merchantPubkey: string
  buyerPubkey: string
  orderId: string
  type:
    | "payment_request"
    | "status_update"
    | "shipping_update"
    | "receipt"
    | "message"
  payload: Record<string, unknown>
  tags?: string[][]
  delivery: MerchantOrderDelivery
  /** Active authenticated account; never inferred from merchantPubkey. */
  authenticatedPubkey?: string | null
  /** Live account session authority for declaration reads and relay writes. */
  shouldContinue?: () => boolean
  /** Durable caller fence before immutable recipient staging or recovery. */
  onRecipientDeliveryStarting?: () => void | Promise<void>
  /** Background automation skips foreground-only interactive coordination. */
  signerInteraction?: "external" | "background_external"
  /** Local replay binding after independent exact invoice settlement verification. */
  paidInvoiceConfirmation?: { invoice: string; amountMsats: number }
  /** The durable inventory decision fixes the accepted notification's identity. */
  inventoryAcceptanceAt?: number
}

export function getMerchantOrderDeliveryRecipients(
  input: Pick<
    PublishMerchantOrderMessageInput,
    "merchantPubkey" | "buyerPubkey" | "delivery"
  >
): string[] {
  return input.delivery === "self_only"
    ? [input.merchantPubkey]
    : [input.buyerPubkey, input.merchantPubkey]
}
