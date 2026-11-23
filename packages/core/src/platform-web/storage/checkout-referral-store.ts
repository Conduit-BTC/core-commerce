import { resolveCheckoutAttribution } from "../../protocol/checkout/checkout-attribution"
import type { CheckoutReferralClaim } from "../../protocol/checkout/checkout-referral"

const KEY = "conduit:checkout-referral:v1"
const MAX_AGE_MS = 30 * 60_000

type Context = CheckoutReferralClaim & {
  merchantPubkey: string
  purchaseId: string
  lines: { coordinate: string; quantity: number }[]
  sessionScope: string
  createdAt: number
}

// Failed writes/removals must never revive an older persisted purchase.
let preferMemory = false
let fallback: Context | null = null

export function save(value: Context): void {
  fallback = value
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(value))
    preferMemory = false
  } catch {
    preferMemory = true
    /* tab memory remains available */
  }
}

export function clearCheckoutReferral(): void {
  fallback = null
  try {
    window.sessionStorage.removeItem(KEY)
    preferMemory = false
  } catch {
    preferMemory = true
    /* storage unavailable */
  }
}

export function read(): Context | null {
  let value = fallback
  if (!preferMemory) {
    try {
      const raw = window.sessionStorage.getItem(KEY)
      value = raw ? (JSON.parse(raw) as Context) : null
    } catch {
      /* use tab memory */
    }
  }
  if (
    !value ||
    !["buy", "cart"].includes(value.linkMode) ||
    !["claimed", "referrer", "partner"].includes(value.sourceMethod) ||
    !Number.isFinite(value.createdAt) ||
    value.createdAt > Date.now() ||
    Date.now() - value.createdAt > MAX_AGE_MS ||
    !Array.isArray(value.lines) ||
    typeof value.sessionScope !== "string"
  ) {
    clearCheckoutReferral()
    return null
  }
  const attribution = resolveCheckoutAttribution({
    ...(value.sourceDomain
      ? {
          source: {
            domain: value.sourceDomain,
            method: value.sourceMethod as "claimed" | "referrer",
          },
        }
      : {}),
    partner: value.partnerCode,
  })
  if (!attribution) {
    clearCheckoutReferral()
    return null
  }
  value = { ...value, ...attribution, partnerCode: attribution.partnerCode }
  fallback = value
  return value
}
