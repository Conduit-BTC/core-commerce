import {
  DEFAULT_CHECKOUT_SHIPPING,
  getCheckoutShippingDraftOwnershipAction,
  getShippingFormFromPreset,
} from "../../../protocol/checkout/checkout-session"
import type { ShippingFormState } from "../../../protocol/checkout/checkout-validation"
import type { ShopperShippingPreset } from "../../../protocol/identity/shopper-presets"
import {
  claimGuestCheckoutShippingSession,
  clearCheckoutShippingSession,
  inspectCheckoutShippingDraftOwnership,
  readStoredCheckoutShipping,
} from "../../../platform-web/storage/checkout-session-store"
import {
  getSessionStorage,
  type SessionStorageLike,
} from "../../../platform-web/storage/browser-storage"

export function initializeCheckoutShippingSession(
  preset: ShopperShippingPreset | null,
  identityPubkey: string | null,
  storage: SessionStorageLike | null = getSessionStorage(),
  nowMs = Date.now()
): { value: ShippingFormState; hasActiveDraft: boolean } {
  const action = getCheckoutShippingDraftOwnershipAction({
    identityPubkey,
    isRestorePending: false,
    ownership: inspectCheckoutShippingDraftOwnership(storage, nowMs),
  })

  if (action === "clear") {
    clearCheckoutShippingSession(storage)
  } else if (action === "claim" && identityPubkey) {
    claimGuestCheckoutShippingSession(identityPubkey, storage, nowMs)
  }

  if (action === "restore" || action === "claim") {
    return readCheckoutShippingInitialization(
      preset,
      storage,
      nowMs,
      identityPubkey
    )
  }

  return {
    value: preset
      ? getShippingFormFromPreset(preset)
      : DEFAULT_CHECKOUT_SHIPPING,
    hasActiveDraft: false,
  }
}

export function readCheckoutShippingCapabilityInitialization(
  preset: ShopperShippingPreset | null,
  identityPubkey: string | null,
  storage: SessionStorageLike | null = getSessionStorage(),
  nowMs = Date.now()
): { value: ShippingFormState; hasActiveDraft: boolean } {
  const action = getCheckoutShippingDraftOwnershipAction({
    identityPubkey,
    isRestorePending: false,
    ownership: inspectCheckoutShippingDraftOwnership(storage, nowMs),
  })

  if (action === "restore") {
    return readCheckoutShippingInitialization(
      preset,
      storage,
      nowMs,
      identityPubkey
    )
  }
  if (action === "claim") {
    return readCheckoutShippingInitialization(preset, storage, nowMs, null)
  }

  return {
    value: preset
      ? getShippingFormFromPreset(preset)
      : DEFAULT_CHECKOUT_SHIPPING,
    hasActiveDraft: false,
  }
}

export function readCheckoutShippingInitialization(
  preset: ShopperShippingPreset | null,
  storage: SessionStorageLike | null = getSessionStorage(),
  nowMs = Date.now(),
  ownerPubkey: string | null = null
): { value: ShippingFormState; hasActiveDraft: boolean } {
  const stored = readStoredCheckoutShipping(storage, nowMs, ownerPubkey)
  if (stored) {
    return {
      value: { ...DEFAULT_CHECKOUT_SHIPPING, ...stored.value },
      hasActiveDraft: true,
    }
  }
  return {
    value: preset
      ? getShippingFormFromPreset(preset)
      : DEFAULT_CHECKOUT_SHIPPING,
    hasActiveDraft: false,
  }
}
