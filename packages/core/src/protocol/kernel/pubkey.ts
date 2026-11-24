import { nip19 } from "nostr-tools"
import { HEX_64 } from "./hex"

/**
 * Normalize a hex, npub, or nprofile value into a hex pubkey.
 * Returns null when the value is not a valid public key reference.
 */
export function normalizePubkey(
  value: string | null | undefined
): string | null {
  const trimmed = value?.trim()
  if (!trimmed) return null
  if (/^[0-9a-f]{64}$/i.test(trimmed)) return trimmed.toLowerCase()

  try {
    const decoded = nip19.decode(trimmed)
    if (decoded.type === "npub" && typeof decoded.data === "string") {
      return decoded.data.toLowerCase()
    }
    if (
      decoded.type === "nprofile" &&
      decoded.data &&
      typeof decoded.data === "object" &&
      "pubkey" in decoded.data &&
      typeof decoded.data.pubkey === "string"
    ) {
      return decoded.data.pubkey.toLowerCase()
    }
  } catch {
    return null
  }

  return null
}

/**
 * Trim and lowercase a hex public key.
 * Returns null unless the value is a string of exactly 64 hex characters.
 */
export function normalizeHexPubkey(value: unknown): string | null {
  if (typeof value !== "string") return null
  const normalized = value.trim().toLowerCase()
  return HEX_64.test(normalized) ? normalized : null
}
