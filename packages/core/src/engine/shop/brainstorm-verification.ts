import { parseBrainstormVerification } from "../../protocol/identity/brainstorm-verification"
import { HEX_64 as HEX_PUBKEY } from "../../protocol/kernel/hex"

const BRAINSTORM_TRUST_SIGNALS_URL =
  "https://api.brainstorm.world/user/trustSignals"

export async function fetchBrainstormVerification(
  pubkey: string,
  signal?: AbortSignal
): Promise<boolean> {
  if (!HEX_PUBKEY.test(pubkey)) {
    throw new Error("Brainstorm verification lookup requires a hex pubkey")
  }
  const timeout = AbortSignal.timeout(30_000)
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
  requestSignal.throwIfAborted()
  const response = await fetch(BRAINSTORM_TRUST_SIGNALS_URL, {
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
