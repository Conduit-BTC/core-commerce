import { useEffect, useState } from "react"
import { LoaderCircle } from "lucide-react"

import { useBrand } from "../brand"
import { shuffleLoadingMessages } from "../checkout-loading-messages"

/** The line shown when the brand has no loading lines of its own. */
const PLAIN_LOADING_LINE = "Preparing your payment…"

export interface CheckoutPaymentProgressProps {
  pausing: boolean
  statusLabel?: string
}

/** Presentation only: this component cannot advance or confirm a payment. */
export function CheckoutPaymentProgress({
  pausing,
  statusLabel,
}: CheckoutPaymentProgressProps) {
  const { checkoutLoadingLines } = useBrand()
  const [loadingLines] = useState(() =>
    checkoutLoadingLines.length > 0
      ? shuffleLoadingMessages(checkoutLoadingLines)
      : [PLAIN_LOADING_LINE]
  )
  const [line, setLine] = useState(0)

  useEffect(() => {
    if (pausing || loadingLines.length < 2) return
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)")
    let timer: ReturnType<typeof setInterval> | undefined
    const updateRotation = () => {
      clearInterval(timer)
      timer = undefined
      if (!preference.matches) {
        timer = setInterval(
          () => setLine((previous) => (previous + 1) % loadingLines.length),
          5_000
        )
      }
    }
    updateRotation()
    preference.addEventListener("change", updateRotation)
    return () => {
      clearInterval(timer)
      preference.removeEventListener("change", updateRotation)
    }
  }, [loadingLines, pausing])

  const status = pausing
    ? "Pausing safely…"
    : (statusLabel ?? "Completing your payment…")
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4">
      <div
        role="status"
        aria-live="polite"
        className="flex items-center gap-2 text-sm font-medium"
      >
        <LoaderCircle
          className="size-4 shrink-0 animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
        {status}
      </div>
      <div
        role="progressbar"
        aria-label={status}
        className="mt-3 h-1.5 overflow-hidden rounded-full bg-[var(--surface)]"
      >
        <div className="h-full w-full animate-pulse rounded-full bg-[var(--accent)] motion-reduce:animate-none" />
      </div>
      {pausing ? (
        <p className="mt-2 text-xs leading-5 text-[var(--text-secondary)]">
          Waiting for the current operation to finish. Please don&apos;t pay
          again.
        </p>
      ) : (
        <>
          <p
            aria-hidden="true"
            className="mt-2 text-xs leading-5 text-[var(--text-secondary)]"
          >
            {loadingLines[line]}
          </p>
          <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">
            Please keep this page open while we check your payment.
          </p>
        </>
      )}
    </div>
  )
}
