import { useCallback, useSyncExternalStore } from "react"
import {
  DEFAULT_SHOPPER_PRICE_PREFERENCE,
  type ShopperDisplayCurrency,
  type ShopperPricePreference,
} from "../protocol/pricing"
import {
  readShopperPricePreference,
  subscribeShopperPricePreference,
  updateExistingShopperPriceOverride,
  writeShopperPricePreference,
} from "../platform-web/storage/shopper-price-preference-store"
import { useAuth } from "./AuthContext"
import { useShopperPresets } from "./useShopperPresets"

function resolveShopperPricePreference(
  localPreference: ShopperPricePreference | null,
  unlockedPresetDisplay: ShopperPricePreference | null
): ShopperPricePreference {
  return (
    localPreference ?? unlockedPresetDisplay ?? DEFAULT_SHOPPER_PRICE_PREFERENCE
  )
}

export function useShopperPricePreference() {
  const { accountPubkey } = useAuth()
  const { preset, unlockState } = useShopperPresets()
  const identityPubkey = accountPubkey
  const subscribeToIdentity = useCallback(
    (listener: () => void) =>
      subscribeShopperPricePreference(identityPubkey, listener),
    [identityPubkey]
  )
  const getSnapshot = useCallback(
    () => readShopperPricePreference(identityPubkey),
    [identityPubkey]
  )
  const localPreference = useSyncExternalStore(
    subscribeToIdentity,
    getSnapshot,
    () => null
  )
  const preference = resolveShopperPricePreference(
    localPreference,
    identityPubkey && unlockState === "unlocked" ? preset.display : null
  )
  const setCurrency = useCallback(
    (currency: ShopperDisplayCurrency) => {
      if (!identityPubkey) return
      writeShopperPricePreference(identityPubkey, {
        ...resolveShopperPricePreference(
          readShopperPricePreference(identityPubkey),
          unlockState === "unlocked" ? preset.display : null
        ),
        currency,
      })
    },
    [identityPubkey, preset.display, unlockState]
  )
  const setSatsStandard = useCallback(
    (enabled: boolean) => {
      if (!identityPubkey) return
      writeShopperPricePreference(identityPubkey, {
        ...resolveShopperPricePreference(
          readShopperPricePreference(identityPubkey),
          unlockState === "unlocked" ? preset.display : null
        ),
        bitcoinUnit: enabled ? "sats" : "bitcoin",
      })
    },
    [identityPubkey, preset.display, unlockState]
  )
  const updateExistingDevicePriceOverrideAfterPresetSave = useCallback(
    (display: ShopperPricePreference): boolean =>
      updateExistingShopperPriceOverride(identityPubkey, display),
    [identityPubkey]
  )

  return {
    preference,
    setCurrency,
    setSatsStandard,
    updateExistingDevicePriceOverrideAfterPresetSave,
  }
}
