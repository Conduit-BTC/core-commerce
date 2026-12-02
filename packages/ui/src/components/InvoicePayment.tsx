import { useId, useState } from "react"
import { Copy, ExternalLink, QrCode } from "lucide-react"
import { QRCodeSVG } from "qrcode.react"
import {
  config,
  decodeLightningInvoiceMetadata,
  formatBitcoinBaseUnits,
  getShopperSatsDisplay,
  getCashAppLightningUrl,
  normalizeLightningInvoice,
  useTimeBoundaryNow,
  type BtcUsdRateQuote,
  type ShopperPricePreference,
} from "@conduit-markets/core"
import { useBrand } from "../brand"
import { Button } from "./Button"
import { CashAppIcon } from "./CashAppIcon"
export type ExternalInvoicePaymentAction =
  "cash_app" | "lightning" | "copy" | "qr"
export type ExternalInvoicePaymentActionResult =
  "wallet_ready" | "copied" | "copy_failed" | "qr_ready" | "unavailable"

export function InvoicePayment({
  invoice,
  expectedAmountSats,
  preference,
  quote,
  guestSession,
  onBeforeInvoiceUse,
  onPrepareInvoice,
  preparationDisabled = false,
  cashAppPreparationAvailable = false,
  actionResult,
}: {
  invoice: string | null
  expectedAmountSats: number | null
  preference: ShopperPricePreference
  quote: BtcUsdRateQuote | null
  guestSession: boolean
  onBeforeInvoiceUse: () => boolean
  onPrepareInvoice?: (action: ExternalInvoicePaymentAction) => void
  preparationDisabled?: boolean
  cashAppPreparationAvailable?: boolean
  actionResult?: ExternalInvoicePaymentActionResult
}) {
  const [copyStatus, setCopyStatus] = useState<string | null>(null)
  const actionFeedback =
    actionResult === "copied"
      ? "Invoice copied."
      : actionResult === "copy_failed"
        ? "Could not copy. Select the invoice in Payment details and copy it manually."
        : actionResult === "wallet_ready"
          ? "Invoice ready. Choose a wallet link above to pay."
          : null
  const displayedStatus = copyStatus ?? actionFeedback
  const [qrChoice, setQrChoice] = useState<boolean | null>(null)
  const showQr = qrChoice ?? actionResult === "qr_ready"
  const qrId = useId()
  const bolt11 = invoice ? normalizeLightningInvoice(invoice) : ""
  const metadata = invoice ? decodeLightningInvoiceMetadata(invoice) : null
  const nowMs = useTimeBoundaryNow([
    ...(metadata?.expiresAt == null ? [] : [metadata.expiresAt * 1_000]),
    ...(quote ? [quote.fetchedAt + config.pricing.rateMaxAgeMs + 1] : []),
  ])
  // Cash App is offered only when the brand lists it.
  const cashAppOffered = useBrand().externalWalletLinks.includes("cash-app")
  const cashAppUrl =
    invoice && cashAppOffered
      ? getCashAppLightningUrl(
          invoice,
          expectedAmountSats,
          Math.floor(Math.max(nowMs, Date.now()) / 1_000)
        )
      : null
  const canPrepare = !invoice && !!onPrepareInvoice
  const sats = metadata?.msats == null ? null : metadata.msats / 1_000
  const exactAmount =
    sats === null ? null : formatBitcoinBaseUnits(sats, "sats")
  const display =
    sats === null
      ? null
      : getShopperSatsDisplay(
          sats,
          guestSession ? { currency: "USD", bitcoinUnit: "sats" } : preference,
          quote,
          {
            nowMs: Math.max(nowMs, Date.now()),
            maxRateAgeMs: config.pricing.rateMaxAgeMs,
          }
        )
  const estimated = display?.state === "ready" && display.approximate
  const primaryAmount =
    display?.state === "ready" ? display.primary : exactAmount

  async function copyInvoice() {
    if (canPrepare) {
      onPrepareInvoice?.("copy")
      return
    }
    if (!invoice || !onBeforeInvoiceUse()) return
    try {
      await navigator.clipboard.writeText(bolt11)
      setCopyStatus("Invoice copied.")
    } catch {
      setCopyStatus(
        "Could not copy. Select the invoice in Payment details and copy it manually."
      )
    }
  }

  // One compact row of payment options (known issues batch 22): they used to
  // fill the panel and push the buyer's next step out of sight.
  const cashAppContent = (
    <>
      <CashAppIcon className="h-4 w-4 text-[var(--cash-app-green)]" />
      Pay with Cash App
      <ExternalLink className="h-3.5 w-3.5" />
    </>
  )
  const lightningContent = (
    <>
      <ExternalLink className="h-4 w-4" />
      Open Lightning wallet
    </>
  )

  return (
    <div className="mt-5 min-w-0 space-y-4">
      {primaryAmount && (
        <div>
          <p className="text-sm text-[var(--text-secondary)]">
            {estimated ? "Estimated payment" : "Amount to pay"}
          </p>
          <p className="mt-1 text-3xl font-semibold tabular-nums text-[var(--text-primary)]">
            {primaryAmount}
          </p>
        </div>
      )}
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap gap-2">
          {cashAppUrl ? (
            <Button asChild size="sm" variant="outline" className="min-w-0">
              <a
                href={cashAppUrl}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
                onClick={(event) => {
                  if (
                    !invoice ||
                    !getCashAppLightningUrl(invoice, expectedAmountSats) ||
                    !onBeforeInvoiceUse()
                  )
                    event.preventDefault()
                }}
              >
                {cashAppContent}
              </a>
            </Button>
          ) : (
            canPrepare &&
            cashAppOffered &&
            cashAppPreparationAvailable && (
              <Button
                size="sm"
                variant="outline"
                className="min-w-0"
                disabled={preparationDisabled}
                onClick={() => onPrepareInvoice?.("cash_app")}
              >
                {cashAppContent}
              </Button>
            )
          )}
          {invoice ? (
            <Button asChild size="sm" variant="outline" className="min-w-0">
              <a
                href={`lightning:${bolt11}`}
                onClick={(event) => {
                  if (!onBeforeInvoiceUse()) event.preventDefault()
                }}
              >
                {lightningContent}
              </a>
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              className="min-w-0"
              disabled={preparationDisabled || !canPrepare}
              onClick={() => onPrepareInvoice?.("lightning")}
            >
              {lightningContent}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            className="min-w-0"
            disabled={!invoice && (preparationDisabled || !canPrepare)}
            onClick={() => void copyInvoice()}
          >
            <Copy className="h-4 w-4" />
            Copy invoice
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="min-w-0"
            aria-expanded={showQr}
            aria-controls={qrId}
            disabled={!invoice && (preparationDisabled || !canPrepare)}
            onClick={() => {
              if (canPrepare) onPrepareInvoice?.("qr")
              else if (showQr || onBeforeInvoiceUse()) setQrChoice(!showQr)
            }}
          >
            <QrCode className="h-4 w-4" />
            {showQr ? "Hide QR code" : "Show QR code"}
          </Button>
        </div>
        {cashAppUrl && (
          <details className="text-xs leading-5 text-[var(--text-secondary)]">
            <summary className="cursor-pointer py-1">
              Cash App didn’t open?
            </summary>
            <p>
              Try Open Lightning wallet or copy the invoice. Cash App must be
              installed and Lightning payments available for your account.
            </p>
          </details>
        )}
        {displayedStatus && (
          <p
            role="status"
            className="text-pretty text-sm text-[var(--text-secondary)]"
          >
            {displayedStatus}
          </p>
        )}
        {invoice && showQr && (
          <div
            id={qrId}
            className="mx-auto w-fit rounded-[var(--radius-md)] bg-white p-3"
          >
            <QRCodeSVG
              value={bolt11}
              size={156}
              className="!size-[156px]"
              level="M"
              title="Lightning invoice"
            />
          </div>
        )}
      </div>
      {invoice && (
        <details className="border-t border-[var(--border)] pt-2 text-sm text-[var(--text-secondary)]">
          <summary className="cursor-pointer py-2">Payment details</summary>
          {exactAmount && <p className="py-2">Invoice amount: {exactAmount}</p>}
          <p className="mb-2 text-xs">Payment network: Lightning</p>
          <p className="select-all break-all rounded-[var(--radius-md)] bg-[var(--surface)] p-3 font-mono text-xs leading-5">
            {bolt11}
          </p>
        </details>
      )}
    </div>
  )
}
