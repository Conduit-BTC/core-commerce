// Display formatting: prices, pubkeys as npub, profile labels, relative time and safe web links.
import { nip19 } from "nostr-tools"
import type { Profile } from "../identity/model"

/**
 * Convert a hex pubkey to npub (bech32). Returns the input unchanged if
 * it is already an npub or encoding fails.
 */
export function pubkeyToNpub(hex: string): string {
  if (hex.startsWith("npub1")) return hex
  try {
    return nip19.npubEncode(hex)
  } catch {
    return hex
  }
}

/**
 * Truncate a hex pubkey for display. Prefer `formatNpub` for user-facing
 * surfaces; this helper is kept for non-pubkey identifiers (order IDs, etc.).
 */
export function formatPubkey(pubkey: string, chars = 8): string {
  if (pubkey.length <= chars * 2) return pubkey
  return `${pubkey.slice(0, chars)}...${pubkey.slice(-chars)}`
}

/**
 * Display a pubkey as a shortened npub (e.g. `npub1abc…wxyz`).
 * Falls back to shortened hex if encoding fails.
 */
export function formatNpub(pubkey: string, chars = 8): string {
  const npub = pubkeyToNpub(pubkey)
  if (npub.length <= chars * 2 + 5) return npub
  return `${npub.slice(0, 5 + chars)}...${npub.slice(-chars)}`
}

export function getProfileName(profile: Profile | undefined): string | null {
  return profile?.displayName?.trim() || profile?.name?.trim() || null
}

export function getProfileDisplayLabel(
  profile: Profile | undefined,
  pubkey: string,
  options: {
    lookupSettled?: boolean
    pendingLabel?: string
    emptyPrefix?: string
    chars?: number
  } = {}
): string {
  const name = getProfileName(profile)
  if (name) return name

  if (!options.lookupSettled) {
    return options.pendingLabel ?? "Loading profile"
  }

  const fallback = formatNpub(pubkey, options.chars ?? 8)
  return options.emptyPrefix ? `${options.emptyPrefix} ${fallback}` : fallback
}

/** A source repository's web address: no ".git" or trailing slash. */
export function normalizeRepositoryUrl(sourceUrl: string): string {
  return sourceUrl.replace(/\.git$/, "").replace(/\/$/, "")
}

/** Normalize an untrusted link for rendering, allowing web URLs only. */
export function normalizeSafeHttpUrl(
  value: string | null | undefined
): string | null {
  if (!value) return null
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null
    }
    return parsed.toString()
  } catch {
    return null
  }
}

/** A label from an identifier: "in_progress" becomes "In Progress". */
export function titleCase(value: string): string {
  return value
    .replace(/[_-]+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase())
}
