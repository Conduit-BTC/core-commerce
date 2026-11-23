import { db } from "./database"

export async function loadCachedSellerPubkeys(
  pubkeys: readonly string[]
): Promise<Set<string>> {
  if (pubkeys.length === 0) return new Set()
  const rows = await db.products
    .where("pubkey")
    .anyOf([...pubkeys])
    .toArray()
  return new Set(rows.map((row) => row.pubkey))
}
