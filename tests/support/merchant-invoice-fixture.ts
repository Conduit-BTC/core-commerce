/**
 * Shared fixture for tests of the merchant's invoice module: the real module
 * runs against an in-memory pending-invoice store, a simulated invoice source
 * and a recorded publish call. No browser.
 */
import {
  createMerchantInvoiceModule,
  type MerchantInvoiceDependencies,
  type MerchantPendingInvoice,
  type MerchantPendingInvoiceStore,
  type PublishMerchantOrderMessageInput,
  type PublishMerchantOrderMessageResult,
} from "../../packages/core/src/internal"

export const NOW = 1_800_000_000_000

export class MemoryStore implements MerchantPendingInvoiceStore {
  rows = new Map<string, MerchantPendingInvoice>()
  history: MerchantPendingInvoice[] = []
  failNextPut = false
  async get(merchantPubkey: string, orderId: string) {
    return this.rows.get(`${merchantPubkey}:${orderId}`) ?? null
  }
  async put(invoice: MerchantPendingInvoice) {
    if (this.failNextPut) {
      this.failNextPut = false
      throw new Error("IndexedDB write failed")
    }
    this.rows.set(invoice.id, { ...invoice })
    this.history.push({ ...invoice })
  }
  async delete(merchantPubkey: string, orderId: string) {
    this.rows.delete(`${merchantPubkey}:${orderId}`)
  }
}

export const accepted = {
  deliveryRoute: "declared_inbox",
} as unknown as PublishMerchantOrderMessageResult

export function harness(overrides: Partial<MerchantInvoiceDependencies> = {}) {
  const store = new MemoryStore()
  const published: PublishMerchantOrderMessageInput[] = []
  const clock = { now: NOW }
  const unexpected = (name: string) => async () => {
    throw new Error(`Unexpected ${name}`)
  }
  const dependencies: MerchantInvoiceDependencies = {
    store,
    getProfileLud16: async () => "merchant@wallet.example",
    fetchLnurlPayMetadata: unexpected("fetchLnurlPayMetadata") as never,
    fetchLnurlInvoice: unexpected("fetchLnurlInvoice") as never,
    makeWeblnInvoice: unexpected("makeWeblnInvoice") as never,
    getNwcInfo: unexpected("getNwcInfo") as never,
    makeNwcInvoice: unexpected("makeNwcInvoice") as never,
    makeMockInvoice: () => {
      throw new Error("Unexpected makeMockInvoice")
    },
    isMockPayments: () => false,
    publish: async (input) => {
      published.push(input)
      await input.onRecipientDeliveryStarting?.()
      return accepted
    },
    now: () => clock.now,
    lockManager: null,
    ...overrides,
  }
  return {
    store,
    published,
    clock,
    module: createMerchantInvoiceModule(dependencies),
  }
}
