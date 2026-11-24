import { normalizeRelayHints } from "../../protocol/network/relay-hint-merge"
import type { CommerceProductRecord } from "../../protocol/catalog/product-selection"
import type { CommerceResult } from "../catalog/commerce"

export function getProductSourceRelayHintsByPubkey(
  ...results: Array<CommerceResult<CommerceProductRecord[]> | undefined>
): Record<string, string[]> {
  const byPubkey = new Map<string, string[]>()

  for (const result of results) {
    for (const record of result?.data ?? []) {
      const relayUrls = record.sourceRelayUrls ?? []
      if (relayUrls.length === 0) continue
      const current = byPubkey.get(record.product.pubkey) ?? []
      byPubkey.set(
        record.product.pubkey,
        normalizeRelayHints([...current, ...relayUrls])
      )
    }
  }

  return Object.fromEntries(byPubkey)
}
