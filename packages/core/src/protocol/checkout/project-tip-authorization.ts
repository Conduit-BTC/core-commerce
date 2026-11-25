// Tip amounts. The recipient (Lightning address, Nostr public key) and the
// public note are store settings: `tips` in the app's configuration.
export const PROJECT_TIP_MIN_SATS = 100
export const PROJECT_TIP_AMOUNTS_SATS = [111, 1_111, 11_111] as const

export function validateProjectTipAmount(amountSats: number): number {
  if (
    !Number.isSafeInteger(amountSats) ||
    amountSats < PROJECT_TIP_MIN_SATS ||
    amountSats > Number.MAX_SAFE_INTEGER / 1_000
  ) {
    throw new Error("Enter a whole number of at least 100 sats.")
  }
  return amountSats * 1_000
}
