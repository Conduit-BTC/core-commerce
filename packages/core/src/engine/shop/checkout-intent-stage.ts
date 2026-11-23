import type { StagedCheckoutIntent } from "../../protocol/checkout/checkout-intent-stage"
import { save } from "../../platform-web/storage/checkout-intent-stage-store"
import { clearCheckoutReferral } from "../../platform-web/storage/checkout-referral-store"
import { parseCheckoutIntentFragment } from "./checkout-intent"

/** Called before the Market provider tree can observe the URL. */
export function captureCheckoutIntentFragment(): void {
  if (window.location.pathname !== "/checkout" || !window.location.hash) return
  clearCheckoutReferral()
  const result = parseCheckoutIntentFragment(
    window.location.hash,
    document.referrer
  )
  const stage: StagedCheckoutIntent = {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    result,
  }
  save(stage)
  window.history.replaceState(
    window.history.state,
    "",
    window.location.pathname
  )
}
