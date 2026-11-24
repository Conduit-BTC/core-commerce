import type { StagedCheckoutIntent } from "../../protocol/checkout/checkout-intent-stage"

const KEY = "conduit:checkout-intent:v1"
const MAX_AGE_MS = 30 * 60_000

// Failed writes/removals must never revive an older persisted purchase.
let preferMemory = false
let fallback: StagedCheckoutIntent | null = null

export function save(stage: StagedCheckoutIntent): void {
  fallback = stage
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(stage))
    preferMemory = false
  } catch {
    preferMemory = true
    /* tab memory remains available */
  }
}

export function clearStagedCheckoutIntent(): void {
  fallback = null
  try {
    window.sessionStorage.removeItem(KEY)
    preferMemory = false
  } catch {
    preferMemory = true
    /* storage unavailable */
  }
}

export function getStagedCheckoutIntent(): StagedCheckoutIntent | null {
  let candidate = fallback
  if (!preferMemory) {
    try {
      const raw = window.sessionStorage.getItem(KEY)
      candidate = raw ? (JSON.parse(raw) as StagedCheckoutIntent) : null
    } catch {
      /* use tab memory */
    }
  }
  if (
    !candidate ||
    typeof candidate.id !== "string" ||
    !Number.isFinite(candidate.createdAt) ||
    Date.now() - candidate.createdAt > MAX_AGE_MS ||
    candidate.createdAt > Date.now() ||
    !candidate.result ||
    !["valid", "invalid"].includes(candidate.result.status)
  ) {
    clearStagedCheckoutIntent()
    return null
  }
  fallback = candidate
  return candidate
}
