import { useQuery } from "@tanstack/react-query"
import { normalizePubkey } from "../protocol/kernel/pubkey"
import {
  fetchBrainstormVerification,
  getTrustVerifyUrl,
} from "../engine/shop/brainstorm-verification"

/**
 * Whether the configured trust provider (`trust.verifyUrl`) verifies the
 * seller's NIP-05. Always false when the app configures none.
 */
export function useBrainstormVerification(
  pubkey: string,
  enabled: boolean
): boolean {
  const hexPubkey = normalizePubkey(pubkey)
  const verifyUrl = getTrustVerifyUrl()
  const query = useQuery({
    queryKey: ["brainstorm-verification", verifyUrl, hexPubkey],
    enabled: enabled && !!verifyUrl && !!hexPubkey,
    queryFn: ({ signal }) => fetchBrainstormVerification(hexPubkey!, signal),
    staleTime: 60 * 60 * 1_000,
    refetchOnWindowFocus: false,
    retry: false,
  })
  return enabled && !!verifyUrl && query.data === true
}
