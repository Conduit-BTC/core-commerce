import type { CachedProductSocialSummary } from "../../protocol/catalog"
import { db } from "./database"

export async function loadCachedProductSocialSummary(
  key: string
): Promise<CachedProductSocialSummary | undefined> {
  try {
    return await db.productSocialSummaries.get(key)
  } catch {
    return undefined
  }
}

export async function persistProductSocialSummary(
  row: CachedProductSocialSummary
): Promise<void> {
  try {
    await db.productSocialSummaries.put(row)
  } catch {
    // SSR / locked-down browser — soft-fail; cache is best-effort.
  }
}
