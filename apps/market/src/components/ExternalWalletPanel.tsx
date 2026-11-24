import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import {
  config,
  decodeLightningInvoiceMetadata,
  getOrderPublicZapSigner,
  type BtcUsdRateQuote,
  type ShopperPricePreference,
  type OrderViewModel,
} from "@conduit/core"
import { Button } from "@conduit/ui"
import { InvoicePayment } from "./InvoicePayment"

/**
 * External-wallet QR fallback (CND-120): shown when payment is manual_required,
 * or with the unclear attempt's own invoice. `walletPayment` is the connected
 * wallet option for a merchant invoice; without `onMarkPaid` no report is offered.
 * The unclear attempt's invoice is reportable only until it expires.
 */
export function ExternalWalletPanel({
  vm,
  walletPayment,
  onMarkPaid,
  onBeforeInvoiceUse,
  onPrepareMerchantInvoice,
  onRenewExpiredInvoice,
  preparationScope,
  merchantInvoicePrepared,
  boundMerchantInvoiceExpiresAt,
  busy,
  guestSession,
  autoDetectReceipt,
  pricing,
}: {
  vm: OrderViewModel
  walletPayment?: ReactNode
  onMarkPaid?: () => void
  onBeforeInvoiceUse: () => boolean
  onPrepareMerchantInvoice: () => Promise<void>
  onRenewExpiredInvoice?: () => Promise<void>
  preparationScope: string
  merchantInvoicePrepared: boolean
  boundMerchantInvoiceExpiresAt: number | null
  busy: boolean
  guestSession: boolean
  autoDetectReceipt: boolean
  pricing: {
    preference: ShopperPricePreference
    quote: BtcUsdRateQuote | null
  }
}) {
  const prepareRef = useRef(onPrepareMerchantInvoice)
  useLayoutEffect(() => {
    prepareRef.current = onPrepareMerchantInvoice
  }, [onPrepareMerchantInvoice])
  const [preparation, setPreparation] = useState<{
    scope: string
    invoice: string
    error: string | null
  } | null>(null)
  const [retryPreparation, setRetryPreparation] = useState(0)
  const [nowSeconds, setNowSeconds] = useState(() =>
    Math.floor(Date.now() / 1_000)
  )
  const invoice = vm.invoice
  const merchantInvoice = vm.merchantInvoiceAction
  const hasBoundMerchantInvoice =
    vm.checkoutMode === "pay_later" &&
    vm.paymentStatus === "manual_required" &&
    !!invoice &&
    boundMerchantInvoiceExpiresAt !== null
  const isMerchantInvoice = !!merchantInvoice || hasBoundMerchantInvoice
  const invoiceExpiry = invoice
    ? decodeLightningInvoiceMetadata(invoice).expiresAt
    : null
  const publicReceiptInvoice =
    autoDetectReceipt ||
    !!(
      vm.publicZapSigner ??
      (vm.checkoutMode ? getOrderPublicZapSigner(vm.checkoutMode) : null)
    )
  useEffect(() => {
    if (invoiceExpiry === null) return
    const remainingMs = invoiceExpiry * 1_000 - Date.now()
    if (remainingMs <= 0) return
    const timer = window.setTimeout(
      () => setNowSeconds(Math.floor(Date.now() / 1_000)),
      Math.min(remainingMs, 2_147_483_647)
    )
    return () => window.clearTimeout(timer)
  }, [invoiceExpiry, nowSeconds])
  const requiresPreparation =
    merchantInvoice?.status === "payable" && !merchantInvoicePrepared
  const preparationInvoice = merchantInvoice?.invoice ?? ""
  useEffect(() => {
    if (!requiresPreparation) return
    let current = true
    const prepare = prepareRef.current
    setPreparation({
      scope: preparationScope,
      invoice: preparationInvoice,
      error: null,
    })
    void prepare().catch((error: unknown) => {
      if (!current) return
      setPreparation({
        scope: preparationScope,
        invoice: preparationInvoice,
        error:
          error instanceof Error
            ? error.message
            : "The invoice could not be prepared. Try again.",
      })
    })
    return () => {
      current = false
    }
  }, [
    requiresPreparation,
    preparationScope,
    preparationInvoice,
    retryPreparation,
  ])
  const preparationError =
    preparation?.scope === preparationScope &&
    preparation.invoice === preparationInvoice
      ? preparation.error
      : null
  if (!invoice) return null
  if (requiresPreparation) {
    return (
      <section className="rounded-[var(--radius-md)] border border-warning/40 bg-warning/5 p-5">
        <h2 className="text-balance text-lg font-semibold text-[var(--text-primary)]">
          {preparationError ? "Invoice unavailable" : "Preparing your invoice"}
        </h2>
        <p
          role={preparationError ? "alert" : "status"}
          className="mt-1 text-pretty text-sm text-[var(--text-secondary)]"
        >
          {preparationError ??
            "Your payment details will appear automatically."}
        </p>
        {preparationError && (
          <Button
            className="mt-4 h-10 px-4 text-sm"
            disabled={busy}
            onClick={() => setRetryPreparation((attempt) => attempt + 1)}
          >
            Retry invoice
          </Button>
        )}
      </section>
    )
  }
  const invoiceExpired =
    invoiceExpiry !== null &&
    invoiceExpiry <= Math.max(nowSeconds, Math.floor(Date.now() / 1_000))
  const invoiceBlocked =
    merchantInvoice?.status === "blocked" ||
    invoiceExpiry === null ||
    invoiceExpired
  const invoiceCanReport =
    merchantInvoice?.status === "blocked"
      ? merchantInvoice.canReport
      : invoiceExpired
  const invoiceCanRenew = invoiceExpired && !!onRenewExpiredInvoice
  const reportUnavailableInvoice =
    vm.paymentStatus === "ambiguous" ? undefined : onMarkPaid
  const invoiceError =
    merchantInvoice?.status === "blocked"
      ? merchantInvoice.reason
      : invoiceExpiry === null
        ? "This invoice has an invalid expiry and cannot be used for payment."
        : invoiceCanRenew
          ? "Get a new invoice before paying."
          : "This invoice has expired and cannot be paid."
  const receiptNotice = (
    <p className="text-xs leading-5 text-[var(--text-secondary)]">
      {autoDetectReceipt
        ? "Waiting for the matching receipt. If your wallet confirms payment, do not pay this invoice again. You can report it to the merchant while detection continues."
        : "No matching receipt has been observed yet. If your wallet confirms payment, do not pay again. Report it to the merchant for verification."}
    </p>
  )
  if (invoiceBlocked) {
    return (
      <section
        className={`rounded-[var(--radius-md)] border p-5 ${invoiceCanRenew ? "border-[var(--border)] bg-[var(--surface)]" : "border-warning/40 bg-warning/5"}`}
      >
        <h2 className="text-balance text-lg font-semibold text-[var(--text-primary)]">
          {invoiceCanRenew ? "Invoice expired" : "Invoice unavailable"}
        </h2>
        <p className="mt-1 text-pretty text-sm text-[var(--text-secondary)]">
          {invoiceError}
        </p>
        {invoiceCanRenew && (
          <Button
            className="mt-4 h-10 w-full px-4 text-sm"
            disabled={busy}
            onClick={() => void onRenewExpiredInvoice()}
          >
            Get a new invoice
          </Button>
        )}
        {publicReceiptInvoice && reportUnavailableInvoice && (
          <div className="mt-4">{receiptNotice}</div>
        )}
        {invoiceCanReport && reportUnavailableInvoice && (
          <div className="mt-4 space-y-2">
            <Button
              variant="outline"
              className="h-10 px-4 text-sm"
              disabled={busy}
              onClick={reportUnavailableInvoice}
            >
              Report a payment already made
            </Button>
            <p className="text-pretty text-xs text-[var(--text-secondary)]">
              Only report this if your wallet confirms it paid this exact
              invoice before expiry.
            </p>
          </div>
        )}
      </section>
    )
  }
  const canUseInvoice = () => {
    const currentSeconds = Math.floor(Date.now() / 1_000)
    if (invoiceExpiry === null || invoiceExpiry <= currentSeconds) {
      setNowSeconds(currentSeconds)
      return false
    }
    return onBeforeInvoiceUse()
  }
  return (
    <div className="space-y-3">
      <section className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 className="text-balance text-xl font-semibold text-[var(--text-primary)]">
          {isMerchantInvoice
            ? "Pay merchant invoice"
            : "Pay with an external wallet"}
        </h2>
        <p className="mt-1 text-pretty text-sm text-[var(--text-secondary)]">
          {publicReceiptInvoice
            ? `Use one payment option below. ${config.app.name} will keep checking for the matching receipt.`
            : "Choose one option below, then return here after your wallet confirms payment."}
        </p>
        {guestSession && (
          <p className="mt-2 text-xs leading-5 text-[var(--text-secondary)]">
            Return to this tab after paying.
          </p>
        )}
        {walletPayment}
        <InvoicePayment
          key={invoice}
          invoice={invoice}
          expectedAmountSats={vm.totalSats}
          preference={pricing.preference}
          quote={pricing.quote}
          guestSession={guestSession}
          onBeforeInvoiceUse={canUseInvoice}
        />
      </section>
      {onMarkPaid && (
        <section className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-4">
          {publicReceiptInvoice && receiptNotice}
          <Button
            variant="outline"
            className={`${publicReceiptInvoice ? "mt-3" : ""} h-10 w-full px-4 text-sm`}
            disabled={busy}
            onClick={onMarkPaid}
          >
            Report payment to merchant
          </Button>
          <p className="mt-2 text-xs text-[var(--text-secondary)]">
            Report only after your wallet confirms this payment. The merchant
            still verifies settlement.
          </p>
        </section>
      )}
    </div>
  )
}
