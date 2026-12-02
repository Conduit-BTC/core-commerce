import { config } from "../../config"
import { parseBrainstormVerification } from "../../protocol/identity/brainstorm-verification"
import { HEX_64 as HEX_PUBKEY } from "../../protocol/kernel/hex"

/** The trust provider core asks (setting `trust.verifyUrl`), or null: none. */
export function getTrustVerifyUrl(): string | null {
  return config.trust.verifyUrl
}

/**
 * Whether the configured trust provider (`trust.verifyUrl`, a Brainstorm
 * trustSignals endpoint) verifies the seller's NIP-05. False without asking
 * when no provider is configured.
 */
export async function fetchBrainstormVerification(
  pubkey: string,
  signal?: AbortSignal
): Promise<boolean> {
  const verifyUrl = getTrustVerifyUrl()
  if (!verifyUrl) return false
  if (!HEX_PUBKEY.test(pubkey)) {
    throw new Error("Brainstorm verification lookup requires a hex pubkey")
  }
  const timeout = AbortSignal.timeout(30_000)
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
  requestSignal.throwIfAborted()
  const response = await fetch(verifyUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pubkeys: [pubkey] }),
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: requestSignal,
  })
  // Unlike ORE-02, trustSignals has no documented pending/retry contract.
  if (response.status !== 200) {
    throw new Error(
      `Brainstorm verification lookup failed (${response.status})`
    )
  }
  return parseBrainstormVerification(await response.json(), pubkey)
}
