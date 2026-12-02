import type { OrderPaymentTarget } from "./model"

export type CheckoutPaymentRail = "wallet" | "webln"

/**
 * One explicit execution target for one payment attempt.
 *
 * A discriminated union makes implicit rail fallback unrepresentable. Callers
 * must return to buyer review before changing this target.
 */
export type CheckoutPaymentTarget = OrderPaymentTarget

/** Marks a payment outcome that must be checked in the selected wallet first. */
export const AMBIGUOUS_PAYMENT_WARNING =
  "Check your wallet before trying another payment path."

export function isAmbiguousCheckoutPaymentError(error: unknown): boolean {
  return (
    error instanceof Error && error.message.includes(AMBIGUOUS_PAYMENT_WARNING)
  )
}

/**
 * A wallet's error as a payment's reason: the wallet's own code, then its
 * message. `getUnclearWalletAnswer` reads it back.
 */
export function formatWalletErrorReason(code: string, message: string): string {
  return `${code}: ${message}`
}

/** A reason that starts with a NIP-47 error code (uppercase, as NIP-47 defines them). */
const WALLET_ERROR_REASON = /^([A-Z][A-Z0-9_]{1,63}): ([\s\S]*)$/
const SHOWN_WALLET_MESSAGE_MAX_LENGTH = 120
/** Control characters, or what may be an invoice, a key, a secret or a credential. */
const UNSAFE_WALLET_MESSAGE =
  /\p{Cc}|[A-Za-z0-9+/=_-]{32,}|nostr\+walletconnect|nsec1|lnurl/iu

/** What a wallet answered to an unclear payment. */
export type UnclearWalletAnswer = { code: string; message: string | null }

/**
 * The wallet's own answer to an unclear payment, from its saved error: its
 * code, and its message when short and safe to show. Null when the error
 * carries no wallet code. Shown only (owner decision D3, 2026-12-02); how a
 * code is classified is decided elsewhere and does not change.
 */
export function getUnclearWalletAnswer(
  lastError: string | undefined
): UnclearWalletAnswer | null {
  const reason = lastError?.endsWith(AMBIGUOUS_PAYMENT_WARNING)
    ? lastError.slice(0, -AMBIGUOUS_PAYMENT_WARNING.length).trim()
    : lastError?.trim()
  const match = reason ? WALLET_ERROR_REASON.exec(reason) : null
  if (!match) return null
  const message = match[2]!.trim()
  return {
    code: match[1]!,
    message:
      message &&
      message.length <= SHOWN_WALLET_MESSAGE_MAX_LENGTH &&
      !UNSAFE_WALLET_MESSAGE.test(message)
        ? message
        : null,
  }
}
