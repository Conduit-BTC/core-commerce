import { AlertTriangle } from "lucide-react"
import type {
  CheckoutPaymentTarget,
  WalletBalanceState,
  WalletBudgetState,
  WalletPaymentConstraint,
} from "@conduit-markets/core"
import { Button } from "@conduit-markets/ui"
import { formatBalanceFreshness } from "../lib/wallet-readiness"

/** What the buyer can still do when the selected wallet cannot pay. */
export type CheckoutWalletInstead = "manual_invoice" | "order_first" | null

/** The fix for each constraint, as the first half of the sentence. */
const CONSTRAINT_FIX: Record<WalletPaymentConstraint["code"], string> = {
  insufficient_balance: "Top up the wallet",
  budget_exhausted: "Raise this app's budget in the wallet",
  budget_error: "Check this app's budget in the wallet",
  unsupported_pay_invoice: "Reconnect the wallet with payment permission",
}

/**
 * The selected wallet's balance and budget, and, when it cannot pay this
 * order, why and what remains (known issues batch 22: this used to sit on the
 * pay-now surface, which a constrained wallet hides, and promised a fallback
 * that did not happen). Switching to the manual invoice only changes the
 * payment target; nothing is sent.
 */
export function CheckoutWalletReadiness({
  balance,
  budget,
  formatSats,
  constraint = null,
  instead = null,
  onChooseTarget,
}: {
  balance: WalletBalanceState
  budget: WalletBudgetState
  formatSats: (sats: number) => string
  constraint?: WalletPaymentConstraint | null
  instead?: CheckoutWalletInstead
  onChooseTarget?: (target: CheckoutPaymentTarget) => void
}) {
  const balanceValue =
    balance.status === "available" && balance.balanceMsats !== null
      ? formatSats(Math.floor(balance.balanceMsats / 1_000))
      : balance.status === "checking"
        ? "Checking..."
        : balance.status === "error"
          ? "Unable to refresh"
          : balance.status === "unavailable"
            ? "Not advertised"
            : "Not checked yet"
  const balanceFreshness = formatBalanceFreshness(balance.fetchedAt)
  const budgetValue =
    budget.status === "available" && budget.remainingMsats !== null
      ? `${formatSats(Math.floor(budget.remainingMsats / 1_000))} remaining`
      : budget.status === "checking"
        ? "Checking..."
        : budget.status === "error"
          ? "Unable to refresh"
          : budget.status === "unavailable"
            ? null
            : "Not checked yet"
  const manualInvoice = instead === "manual_invoice" && !!onChooseTarget

  return (
    <div className="mt-4 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-elevated)] p-4">
      <div className="grid gap-3 text-xs sm:grid-cols-2">
        <div>
          <div className="font-medium text-[var(--text-muted)]">
            Wallet balance
          </div>
          <div className="mt-1 text-sm font-medium text-[var(--text-primary)]">
            {balanceValue}
          </div>
          {balanceFreshness && (
            <div className="mt-1 text-[var(--text-muted)]">
              {balanceFreshness}
            </div>
          )}
        </div>
        {budgetValue && (
          <div>
            <div className="font-medium text-[var(--text-muted)]">
              App budget
            </div>
            <div className="mt-1 text-sm font-medium text-[var(--text-primary)]">
              {budgetValue}
            </div>
            {budget.fetchedAt && (
              <div className="mt-1 text-[var(--text-muted)]">
                {formatBalanceFreshness(budget.fetchedAt)}
              </div>
            )}
          </div>
        )}
      </div>
      {constraint && (
        <div
          role="status"
          className="mt-4 rounded-[var(--radius-md)] border border-[color-mix(in_srgb,var(--warning)_55%,transparent)] bg-[color-mix(in_srgb,var(--warning)_6%,transparent)] p-3 text-xs leading-5 text-[var(--text-secondary)]"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--warning-text)]" />
            <div>
              <div className="font-medium text-[var(--warning-text)]">
                This wallet can&apos;t pay this order
              </div>
              <div className="mt-1">
                {`${constraint.detail} ${CONSTRAINT_FIX[constraint.code]}${
                  manualInvoice
                    ? ", or pay the invoice from another wallet:"
                    : instead === "order_first"
                      ? " to pay now. Send order is still available."
                      : " to pay now."
                }`}
              </div>
              {manualInvoice && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="mt-2"
                  onClick={() => onChooseTarget({ type: "manual" })}
                >
                  Show invoice for manual payment
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
