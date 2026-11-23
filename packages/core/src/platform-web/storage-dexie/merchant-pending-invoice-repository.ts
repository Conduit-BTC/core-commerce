import { db } from "./database"
import { normalizePubkey } from "../../protocol/kernel/pubkey"
import type { StoredMerchantPendingInvoice } from "../../protocol/checkout/model"
import {
  type MerchantPendingInvoice,
  pendingInvoiceId,
  parseStoredPendingInvoice,
} from "../../protocol/orders/merchant-invoice-rules"
import type { MerchantPendingInvoiceStore } from "../../engine/ports/merchant-pending-invoice-store"

type PendingInvoiceTable = {
  get(id: string): Promise<StoredMerchantPendingInvoice | undefined>
  put(invoice: StoredMerchantPendingInvoice): Promise<unknown>
  delete(id: string): Promise<void>
}

export class DexieMerchantPendingInvoiceStore implements MerchantPendingInvoiceStore {
  constructor(
    private readonly table: PendingInvoiceTable = db.merchantPendingInvoices
  ) {}

  async get(
    merchantPubkey: string,
    orderId: string
  ): Promise<MerchantPendingInvoice | null> {
    const merchant = normalizePubkey(merchantPubkey)
    const normalizedOrderId = orderId.trim()
    if (!merchant || !normalizedOrderId) return null
    const id = pendingInvoiceId(merchant, normalizedOrderId)
    return parseStoredPendingInvoice(await this.table.get(id), id)
  }

  async put(invoice: MerchantPendingInvoice): Promise<void> {
    const parsed = parseStoredPendingInvoice(invoice, invoice.id)
    if (!parsed)
      throw new Error("Cannot persist invalid pending invoice state.")
    await this.table.put(parsed)
  }

  async delete(merchantPubkey: string, orderId: string): Promise<void> {
    const merchant = normalizePubkey(merchantPubkey)
    const normalizedOrderId = orderId.trim()
    if (!merchant || !normalizedOrderId) return
    await this.table.delete(pendingInvoiceId(merchant, normalizedOrderId))
  }
}
