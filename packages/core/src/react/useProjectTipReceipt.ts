import { useEffect, useState } from "react"
import { config } from "../config"
import type { PreparedProjectTip } from "../engine/shop/project-tip"
import { waitForZapReceipt } from "../engine/wallet/lightning-network"

/** Observe only the exact prepared tip while its invoice is available. */
export function useProjectTipReceipt(
  tip: PreparedProjectTip | null
): string | null {
  const [confirmedRequestId, setConfirmedRequestId] = useState<string | null>(
    null
  )

  useEffect(() => {
    if (
      !tip?.zapRequestId ||
      !tip.lnurlNostrPubkey ||
      confirmedRequestId === tip.zapRequestId
    )
      return
    // The key the zap request named: the app's tip recipient.
    const recipientPubkey = config.tips.recipientPubkey
    if (!recipientPubkey) return
    const zapRequestId = tip.zapRequestId
    const lnurlNostrPubkey = tip.lnurlNostrPubkey
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const expiresAt = Date.now() + 5 * 60_000
    const check = async () => {
      try {
        const receipt = await waitForZapReceipt({
          zapRequestId,
          requestCreatedAt: tip.requestCreatedAt,
          recipientPubkey,
          expectedAmountMsats: tip.amountMsats,
          expectedLnurl: tip.lnurl,
          expectedInvoice: tip.invoice,
          lnurlNostrPubkey,
          relayUrls: tip.relayUrls,
          timeoutMs: 5_000,
        })
        if (active && receipt) {
          setConfirmedRequestId(tip.zapRequestId)
          return
        }
      } catch {
        // A relay read is partial evidence; keep the invoice available.
      }
      if (active && Date.now() < expiresAt) timer = setTimeout(check, 8_000)
    }
    void check()
    return () => {
      active = false
      if (timer) clearTimeout(timer)
    }
  }, [tip, confirmedRequestId])

  return tip?.zapRequestId === confirmedRequestId ? confirmedRequestId : null
}
