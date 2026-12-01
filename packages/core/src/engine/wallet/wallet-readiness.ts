import type {
  NwcSessionBalanceState,
  NwcSessionBudgetState,
} from "../../wallets/nwc/buyer-nwc-session"
import type { WalletPaymentConstraint } from "../../protocol/checkout/wallet-readiness"
import { formatSats } from "../../protocol/pricing"

export function getKnownWalletPaymentConstraint({
  amountMsats,
  balance,
  budget,
  methods,
  formatSatsAmount = formatSats,
}: {
  amountMsats: number | null
  balance: NwcSessionBalanceState
  budget: NwcSessionBudgetState
  methods: readonly string[] | null | undefined
  formatSatsAmount?: (sats: number) => string
}): WalletPaymentConstraint | null {
  if (methods && !methods.includes("pay_invoice")) {
    return {
      code: "unsupported_pay_invoice",
      reason: "Connected wallet cannot pay invoices through NWC.",
      detail:
        "This app connection does not advertise outgoing payment support.",
    }
  }

  if (amountMsats === null) return null

  // Only a read sets the amounts. A read again ("checking"), or one that
  // failed, keeps those last read: a block they set holds until a read
  // shows enough.
  if (balance.balanceMsats !== null && balance.balanceMsats < amountMsats) {
    return {
      code: "insufficient_balance",
      reason: "Connected wallet balance is below this invoice total.",
      detail: `${formatSatsAmount(
        Math.floor(balance.balanceMsats / 1_000)
      )} available for a ${formatSatsAmount(
        Math.floor(amountMsats / 1_000)
      )} order.`,
    }
  }

  if (budget.remainingMsats !== null && budget.remainingMsats < amountMsats) {
    return {
      code: "budget_exhausted",
      reason: "Connected wallet budget is below this invoice total.",
      detail: `${formatSatsAmount(
        Math.floor(budget.remainingMsats / 1_000)
      )} remain for a ${formatSatsAmount(
        Math.floor(amountMsats / 1_000)
      )} order.`,
    }
  }

  const budgetError = budget.error ?? balance.error
  if (budgetError && isKnownSpendLimitError(budgetError)) {
    return {
      code: "budget_error",
      reason: "Connected wallet reported a spend-limit constraint.",
      detail:
        "The wallet app connection appears to be constrained by budget, allowance, permission, or balance.",
    }
  }

  return null
}

function isKnownSpendLimitError(error: string): boolean {
  const normalized = error.toLowerCase()
  return (
    normalized.includes("budget") ||
    normalized.includes("allowance") ||
    normalized.includes("spend limit") ||
    normalized.includes("spend-limit") ||
    normalized.includes("quota") ||
    normalized.includes("restricted") ||
    normalized.includes("unauthorized") ||
    normalized.includes("permission") ||
    normalized.includes("insufficient")
  )
}
