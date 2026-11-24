export const PROJECT_TIP_RECIPIENT_PUBKEY =
  "9d92077c5e35af76f7b1cd84738000b7bafb43d20b0a26c18fe29fa838d27146"
export const PROJECT_TIP_LIGHTNING_ADDRESS = "receiver@conduit.cash"
export const PROJECT_TIP_MIN_SATS = 100
export const PROJECT_TIP_AMOUNTS_SATS = [111, 1_111, 11_111] as const
export const PROJECT_TIP_MESSAGE = "Supporting Conduit's open market mission."
export const PROJECT_TIP_PAY_REQUEST_URL =
  "https://conduit.cash/.well-known/lnurlp/receiver"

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
