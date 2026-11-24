import { normalizePubkey } from "../kernel/pubkey"

export function getMerchantProfileAuthenticatedPubkey(
  merchantPubkey: string | null | undefined,
  viewerPubkey: string | null | undefined
): string | undefined {
  const normalizedMerchant = normalizePubkey(merchantPubkey)
  const normalizedViewer = normalizePubkey(viewerPubkey)
  return normalizedMerchant && normalizedViewer ? normalizedViewer : undefined
}
