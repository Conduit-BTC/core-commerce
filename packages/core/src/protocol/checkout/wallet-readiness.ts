export type WalletPaymentConstraintCode =
  | "insufficient_balance"
  | "budget_exhausted"
  | "budget_error"
  | "unsupported_pay_invoice"

export interface WalletPaymentConstraint {
  code: WalletPaymentConstraintCode
  reason: string
  detail: string
}

export type NwcPaymentReadiness =
  { ready: true } | { ready: false; reason: string }
