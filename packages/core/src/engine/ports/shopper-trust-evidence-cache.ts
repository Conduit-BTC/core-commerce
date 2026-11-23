import type { CachedShopperTrustSnapshot } from "../../protocol/identity"

export interface ShopperTrustEvidenceCache {
  get: (id: string) => Promise<CachedShopperTrustSnapshot | undefined>
  put: (row: CachedShopperTrustSnapshot) => Promise<void>
}
