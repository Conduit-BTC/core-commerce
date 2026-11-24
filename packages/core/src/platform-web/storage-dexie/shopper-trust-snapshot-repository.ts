import type { ShopperTrustEvidenceCache } from "../../engine/ports/shopper-trust-evidence-cache"
import { pruneShopperTrustSnapshots } from "./cache-maintenance"
import { db } from "./database"

export function dexieShopperTrustEvidenceCache(): ShopperTrustEvidenceCache | null {
  if (typeof window === "undefined") return null

  return {
    get: (id) => db.shopperTrustSnapshots.get(id),
    put: async (row) => {
      await db.shopperTrustSnapshots.put(row)
      await pruneShopperTrustSnapshots(row.cachedAt)
    },
  }
}
