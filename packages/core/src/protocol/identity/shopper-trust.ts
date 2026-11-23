// Shopper trust evidence model: NIP-56 report types, signal and coverage shapes, and cache freshness windows.

export const SHOPPER_TRUST_CACHE_FRESH_MS = 5 * 60_000
export const SHOPPER_TRUST_DEGRADED_CACHE_RETRY_MS = 30_000

export const NIP56_REPORT_TYPES = [
  "nudity",
  "malware",
  "profanity",
  "illegal",
  "spam",
  "impersonation",
  "other",
] as const

export type Nip56ReportType = (typeof NIP56_REPORT_TYPES)[number]
export type ShopperTrustSignalState =
  "available" | "partial" | "stale" | "unavailable"
export type ShopperTrustSignalSource = "cache" | "network" | "none"

export interface ShopperTrustCoverage {
  attemptedRelays: number
  responsiveRelays: number
  transportComplete: boolean
  completeForPlan: boolean
  truncated: boolean
}

export interface ShopperTrustSignal<T> {
  state: ShopperTrustSignalState
  value: T | null
  source: ShopperTrustSignalSource
  observedAt?: number
  coverage: ShopperTrustCoverage
}

export interface ShopperTrustEvidence {
  merchantPubkey: string
  shopperPubkey: string
  oldestEvent: ShopperTrustSignal<{ timestamp: number | null }>
  followersObserved: ShopperTrustSignal<{ count: number }>
  followsInCommon: ShopperTrustSignal<{ count: number }>
  zapsSent: ShopperTrustSignal<{ count: number }>
  zapsReceived: ShopperTrustSignal<{ count: number }>
  reportsFromNetwork: ShopperTrustSignal<{
    count: number
    reporterCount: number
    byType: Partial<Record<Nip56ReportType, number>>
  }>
  source: "cache" | "network" | "mixed" | "none"
  degraded: boolean
  refreshedAt?: number
}
