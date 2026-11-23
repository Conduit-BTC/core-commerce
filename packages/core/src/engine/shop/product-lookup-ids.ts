// Product lookup ids: decodes a product reference (with relay hints) into its address.
import { decodeProductReference } from "../../legacy/product-reference"

export function parseAddress(
  productId: string
): { kind: number; pubkey: string; d: string; relayHints: string[] } | null {
  const reference = decodeProductReference(productId)
  if (!reference) return null
  return {
    kind: reference.kind,
    pubkey: reference.authorPubkey,
    d: reference.dTag,
    relayHints: reference.relayHints ?? [],
  }
}

export function getProductLookupIds(productId: string): {
  decodedId: string
  addressId: string | null
  address: {
    kind: number
    pubkey: string
    d: string
    relayHints: string[]
  } | null
} {
  let decodedId = productId
  try {
    decodedId = decodeURIComponent(productId)
  } catch {
    // Keep malformed percent encoding as an invalid product reference.
  }
  const address = parseAddress(productId)
  const addressId = address
    ? `${address.kind}:${address.pubkey}:${address.d}`
    : null
  return { decodedId, addressId, address }
}
