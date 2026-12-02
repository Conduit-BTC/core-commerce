// Tip amounts. The amounts, the recipient (Lightning address, Nostr public
// key) and the public note are store settings: `tips` in the app's
// configuration. These are the default amounts.
export const PROJECT_TIP_MIN_SATS = 100
export const PROJECT_TIP_AMOUNTS_SATS = [111, 1_111, 11_111] as const

/**
 * The tip in millisats. `minSats` is the app's `tips.minSats`.
 */
export function validateProjectTipAmount(
  amountSats: number,
  minSats: number = PROJECT_TIP_MIN_SATS
): number {
  if (
    !Number.isSafeInteger(amountSats) ||
    amountSats < minSats ||
    amountSats > Number.MAX_SAFE_INTEGER / 1_000
  ) {
    throw new Error(
      `Enter a whole number of at least ${minSats.toLocaleString("en-US")} sats.`
    )
  }
  return amountSats * 1_000
}
