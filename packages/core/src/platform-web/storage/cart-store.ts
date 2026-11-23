import {
  LEGACY_CART_CUTOVER_VERSION,
  LEGACY_CART_STORAGE_KEY,
} from "../../protocol/cart/cart-repository-rules"

export function markLegacyCutover(migratedAt: number): void {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(
      LEGACY_CART_STORAGE_KEY,
      JSON.stringify({
        version: LEGACY_CART_CUTOVER_VERSION,
        migratedTo: "indexeddb",
        migratedAt,
      })
    )
  } catch {
    // IndexedDB remains canonical even when the legacy marker cannot be saved.
  }
}
