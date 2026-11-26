import {
  getNwcUriFingerprint,
  parseNwcUri,
  type NwcConnection,
} from "../../wallets/nwc/nwc"
import type { InboxDeclarationStatus } from "../../protocol/messaging/inbox-declaration-resolution"
import type { NetworkPreferenceRow } from "../account/network-preferences"
import type { Profile } from "../../protocol/identity/model"
import {
  isProfileComplete,
  type MerchantPaymentCapability,
  isPaymentsComplete,
  parseShippingConfig,
  isShippingComplete,
} from "../../protocol/checkout/merchant-readiness"
import type { ShippingConfig } from "../../protocol/shipping/shipping-option"
import { getStoredShippingConfigRaw } from "../../platform-web/storage/merchant-readiness-store"

export type StoredNwcConnection = NwcConnection & {
  uri: string
}

export interface MerchantSetupReadiness {
  profileComplete: boolean
  profileCheckPending: boolean
  paymentsComplete: boolean
  paymentsCheckPending: boolean
  shippingComplete: boolean
  shippingCheckPending: boolean
  networkComplete: boolean
  privateInboxStatus: InboxDeclarationStatus
  privateInboxStale: boolean
  privateInboxCheckEnabled: boolean
  privateInboxComplete: boolean
  privateInboxCheckPending: boolean
  privateInboxCheckDegraded: boolean
  privateInboxActionRequired: boolean
  setupComplete: boolean
  setupCheckPending: boolean
  operationalReady: boolean
  paymentCapability: MerchantPaymentCapability
  hasNwc: boolean
  missingAreas: Array<"profile" | "payments" | "shipping" | "network">
}

export function parseStoredNwcConnection(
  raw: string | null | undefined
): StoredNwcConnection | null {
  if (!raw?.trim()) return null

  try {
    const uri = raw.trim()
    return {
      ...parseNwcUri(uri),
      uri,
    }
  } catch {
    return null
  }
}

export function hasNwcConfigured(raw?: string | null): boolean {
  return !!parseStoredNwcConnection(raw)
}

export function getNwcConnectionCacheKey(rawUri: string): string {
  const normalizedUri = rawUri.trim()
  return normalizedUri ? getNwcUriFingerprint(normalizedUri) : "none"
}

export function isNetworkComplete(
  rows: readonly Pick<NetworkPreferenceRow, "write">[]
): boolean {
  return rows.some(
    (row) => row.write === "published" || row.write === "pending"
  )
}

export function getMerchantSetupReadiness({
  profile,
  shippingConfig,
  shippingPolicyReady = false,
  networkComplete = false,
  hasNwc = false,
  profileCheckPending = false,
  paymentsCheckPending = false,
  shippingCheckPending = false,
  privateInboxStatus = "loading",
  privateInboxStale = false,
  privateInboxCheckEnabled = false,
}: {
  profile: Profile | null | undefined
  shippingConfig: ShippingConfig
  shippingPolicyReady?: boolean
  networkComplete?: boolean
  hasNwc?: boolean
  profileCheckPending?: boolean
  paymentsCheckPending?: boolean
  shippingCheckPending?: boolean
  privateInboxStatus?: InboxDeclarationStatus
  privateInboxStale?: boolean
  privateInboxCheckEnabled?: boolean
}): MerchantSetupReadiness {
  const profileComplete = isProfileComplete(profile)
  const paymentsComplete = isPaymentsComplete(profile)
  const shippingComplete =
    shippingPolicyReady || isShippingComplete(shippingConfig)
  const privateInboxComplete =
    privateInboxCheckEnabled && privateInboxStatus === "ready"
  const privateInboxCheckPending =
    privateInboxCheckEnabled && privateInboxStatus === "loading"
  const privateInboxEvidenceStale =
    privateInboxCheckEnabled && privateInboxStale
  const privateInboxCheckDegraded =
    privateInboxCheckEnabled &&
    (privateInboxEvidenceStale ||
      privateInboxStatus === "lookup_partial" ||
      privateInboxStatus === "lookup_unavailable")
  const privateInboxActionRequired =
    privateInboxCheckEnabled &&
    !privateInboxComplete &&
    !privateInboxCheckPending &&
    !privateInboxCheckDegraded
  const setupComplete =
    profileComplete && paymentsComplete && shippingComplete && networkComplete
  const operationalReady =
    profileComplete && shippingComplete && networkComplete
  const setupCheckPending =
    profileCheckPending || paymentsCheckPending || shippingCheckPending
  const missingAreas: MerchantSetupReadiness["missingAreas"] = []

  if (!profileComplete && !profileCheckPending) missingAreas.push("profile")
  if (!paymentsComplete && !paymentsCheckPending) missingAreas.push("payments")
  if (!shippingComplete && !shippingCheckPending) missingAreas.push("shipping")
  if (!networkComplete) missingAreas.push("network")

  const paymentCapability: MerchantPaymentCapability = !operationalReady
    ? "not_ready"
    : paymentsComplete
      ? "direct_payment"
      : "invoice_only"

  return {
    profileComplete,
    profileCheckPending,
    paymentsComplete,
    paymentsCheckPending,
    shippingComplete,
    shippingCheckPending,
    networkComplete,
    privateInboxStatus,
    privateInboxStale: privateInboxEvidenceStale,
    privateInboxCheckEnabled,
    privateInboxComplete,
    privateInboxCheckPending,
    privateInboxCheckDegraded,
    privateInboxActionRequired,
    setupComplete,
    setupCheckPending,
    operationalReady,
    paymentCapability,
    hasNwc,
    missingAreas,
  }
}

export function loadShippingConfig(
  pubkey?: string | null | undefined
): ShippingConfig {
  return parseShippingConfig(getStoredShippingConfigRaw(pubkey))
}
