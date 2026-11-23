import {
  MERCHANT_READINESS_STORAGE_EVENT,
  getShippingStorageKey,
  serializeShippingConfig,
} from "../../protocol/checkout/merchant-readiness"
import type { ShippingConfig } from "../../protocol/shipping/merchant-shipping-config"

export function notifyMerchantReadinessStorageChange(): void {
  if (typeof window === "undefined") return
  window.dispatchEvent(new Event(MERCHANT_READINESS_STORAGE_EVENT))
}

export function getStoredShippingConfigRaw(
  pubkey?: string | null | undefined
): string | null {
  try {
    if (typeof localStorage === "undefined") return null
    return localStorage.getItem(getShippingStorageKey(pubkey))
  } catch {
    return null
  }
}

export function saveShippingConfig(
  config: ShippingConfig,
  pubkey?: string | null | undefined
): void {
  if (typeof localStorage === "undefined") return
  localStorage.setItem(
    getShippingStorageKey(pubkey),
    serializeShippingConfig(config)
  )
  notifyMerchantReadinessStorageChange()
}
