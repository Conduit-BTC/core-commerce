import type { MerchantPendingInvoice } from "../../protocol/orders/merchant-invoice-rules"

export interface MerchantPendingInvoiceStore {
  get(
    merchantPubkey: string,
    orderId: string
  ): Promise<MerchantPendingInvoice | null>
  put(invoice: MerchantPendingInvoice): Promise<void>
  delete(merchantPubkey: string, orderId: string): Promise<void>
}
