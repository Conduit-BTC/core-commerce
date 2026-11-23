import type {
  ShopperPresetsValue,
  ShopperPresetsUnlockState,
} from "@conduit/core"

type ShopperPresetsUiState = {
  hasRemotePreset: boolean
  unlockState: ShopperPresetsUnlockState
  preset: ShopperPresetsValue
}

export function isClearedRemoteShopperPreset({
  hasRemotePreset,
  unlockState,
  preset,
}: ShopperPresetsUiState): boolean {
  return hasRemotePreset && unlockState === "unlocked" && !preset.shipping
}
