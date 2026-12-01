import type { NwcConnection } from "./nwc"

type NwcDiagnosticCode =
  | "invalid_uri"
  | "private_relay"
  | "non_wss_relay"
  | "relay_unreachable"
  | "unsupported_pay_invoice"
  | "permission_or_budget"
  | "invoice_amount_mismatch"
  | "network_mismatch"
  | "ambiguous_timeout"
  | "unknown"

type NwcDiagnosticSeverity = "info" | "warning" | "error"

interface NwcDiagnostic {
  code: NwcDiagnosticCode
  severity: NwcDiagnosticSeverity
  title: string
  detail: string
  action: string
  relayHosts?: string[]
  safeManualFallback: boolean
}

function sanitizeNwcRelayHosts(
  relays: readonly string[] | undefined
): string[] {
  return Array.from(
    new Set(
      (relays ?? [])
        .map((relay) => {
          try {
            return new URL(relay).host
          } catch {
            return null
          }
        })
        .filter(Boolean) as string[]
    )
  )
}

/**
 * NIP-47 error codes whose documented meaning is that the wallet service
 * refused the request instead of attempting the payment.
 *
 * This trusts the shopper's own wallet to report the code correctly; NIP-47
 * does not guarantee the refusal precedes an attempt. `PAYMENT_FAILED`,
 * `INTERNAL` and `OTHER` are excluded because NIP-47 documents
 * `PAYMENT_FAILED` as also covering a timeout, so the payment may still be in
 * flight. Any other or missing code is treated the same way.
 */
const NWC_WALLET_REFUSAL_ERROR_CODES = [
  "INSUFFICIENT_BALANCE",
  "NOT_IMPLEMENTED",
  "QUOTA_EXCEEDED",
  "RATE_LIMITED",
  "RESTRICTED",
  "UNAUTHORIZED",
  "UNSUPPORTED_ENCRYPTION",
] as const

type NwcWalletRefusalErrorCode = (typeof NWC_WALLET_REFUSAL_ERROR_CODES)[number]

/**
 * Diagnostic codes that only occur before the app asks the wallet to pay, so
 * the invoice is provably untouched and another rail may take it.
 */
const NWC_PRE_PUBLISH_DIAGNOSTIC_CODES: readonly NwcDiagnosticCode[] = [
  "invalid_uri",
  "private_relay",
  "non_wss_relay",
  "relay_unreachable",
  "unsupported_pay_invoice",
  "invoice_amount_mismatch",
  "network_mismatch",
]

export function isNwcPrePublishDiagnosticCode(
  code: NwcDiagnosticCode
): boolean {
  return NWC_PRE_PUBLISH_DIAGNOSTIC_CODES.includes(code)
}

/**
 * True only for a NIP-47 error code reported as a refusal. Matching is exact:
 * NIP-47 defines these as uppercase literals, and a wallet that does not follow
 * the spec must not earn the permissive branch.
 */
export function isNwcWalletRefusalErrorCode(
  code: string | null | undefined
): code is NwcWalletRefusalErrorCode {
  if (!code) return false
  return (NWC_WALLET_REFUSAL_ERROR_CODES as readonly string[]).includes(code)
}

/** Read a NIP-47 error code off a thrown wallet error, if it carries one. */
export function getNwcErrorCode(error: unknown): string | null {
  if (!error || typeof error !== "object") return null
  const code = (error as { code?: unknown }).code
  return typeof code === "string" ? code : null
}

export function classifyNwcPaymentError(
  error: unknown,
  connection?: NwcConnection | null
): NwcDiagnostic {
  const message = error instanceof Error ? error.message : String(error)
  const normalized = message.toLowerCase()
  const relayHosts = sanitizeNwcRelayHosts(connection?.relays)

  if (normalized.includes("amount in invoice does not match")) {
    return {
      code: "invoice_amount_mismatch",
      severity: "error",
      title: "Invoice amount mismatch",
      detail:
        "The Lightning invoice amount did not match the checkout quote, so the app did not ask the wallet to pay it.",
      action: "Refresh checkout and request a new invoice before paying.",
      safeManualFallback: true,
    }
  }

  if (
    normalized.includes("does not support outgoing payments") ||
    (normalized.includes("pay_invoice") && normalized.includes("support"))
  ) {
    return {
      code: "unsupported_pay_invoice",
      severity: "warning",
      title: "Wallet cannot pay invoices through NWC",
      detail:
        "This app connection does not advertise pay_invoice support, so fast checkout cannot use it for outgoing payments.",
      action:
        "Create a wallet app connection with outgoing payment permission enabled.",
      relayHosts,
      safeManualFallback: true,
    }
  }

  if (
    normalized.includes("permission") ||
    normalized.includes("budget") ||
    normalized.includes("quota") ||
    normalized.includes("restricted") ||
    normalized.includes("allowance") ||
    normalized.includes("spend limit") ||
    normalized.includes("spend-limit") ||
    normalized.includes("unauthorized") ||
    normalized.includes("not authorized") ||
    normalized.includes("forbidden") ||
    normalized.includes("insufficient")
  ) {
    return {
      code: "permission_or_budget",
      severity: "warning",
      title: "Wallet app connection rejected payment",
      detail:
        "The wallet or app connection appears to be missing payment permission, budget, or balance for this invoice.",
      action:
        "Update the wallet app connection permissions or budget, then retry or pay the invoice manually.",
      relayHosts,
      safeManualFallback: true,
    }
  }

  if (normalized.includes("network") && normalized.includes("mismatch")) {
    return {
      code: "network_mismatch",
      severity: "error",
      title: "Wallet network mismatch",
      detail:
        "The wallet appears to be on a different Lightning or Bitcoin network than this checkout.",
      action: "Switch to a wallet on the correct network before paying.",
      relayHosts,
      safeManualFallback: true,
    }
  }

  if (
    normalized.includes("failed to connect to nwc relay") ||
    normalized.includes("couldn't reach this wallet's relay") ||
    (normalized.includes("relay") && normalized.includes("unreachable"))
  ) {
    return {
      code: "relay_unreachable",
      severity: "warning",
      title: "NWC relay unreachable",
      detail: "This app could not reach the wallet relay before payment moved.",
      action:
        "Retry after the wallet relay is online, replace the wallet connection, or pay the invoice manually.",
      relayHosts,
      safeManualFallback: true,
    }
  }

  if (normalized.includes("timed out") || normalized.includes("timeout")) {
    return {
      code: "ambiguous_timeout",
      severity: "warning",
      title: "Wallet payment timed out",
      detail:
        "The wallet request timed out after the app asked the wallet to pay. The payment may still have moved.",
      action:
        "Check your wallet before retrying or paying another invoice to avoid duplicate payment.",
      relayHosts,
      safeManualFallback: false,
    }
  }

  return {
    code: "unknown",
    severity: "warning",
    title: "Wallet payment failed",
    detail: "The connected wallet could not complete this payment.",
    action:
      "Check your wallet, then retry or use the manual invoice fallback if no payment moved.",
    relayHosts,
    safeManualFallback: false,
  }
}
