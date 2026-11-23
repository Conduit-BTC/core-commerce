import { type ClassValue, clsx } from "clsx"
import { nip19 } from "nostr-tools"
import { twMerge } from "tailwind-merge"
import {
  formatFiatPrice,
  formatSats,
  getComparablePriceValue,
  getProductPriceDisplay,
} from "../protocol/pricing"
import type { Profile } from "../types"

/**
 * Merge Tailwind classes with clsx
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

/**
 * Format price with currency
 */
export function formatPrice(
  amount: number,
  currency = "USD",
  locale = "en-US"
): string {
  return formatFiatPrice(amount, currency, locale)
}

export { formatSats, getComparablePriceValue, getProductPriceDisplay }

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

export { normalizePubkey } from "../protocol/kernel/pubkey"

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

/**
 * Format relative time (e.g., "2 hours ago")
 */
export function formatRelativeTime(timestamp: number): string {
  const now = Date.now()
  const diff = now - timestamp * 1000 // Convert to ms if unix timestamp

  const seconds = Math.floor(diff / 1000)
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)

  if (days > 0) return `${days}d ago`
  if (hours > 0) return `${hours}h ago`
  if (minutes > 0) return `${minutes}m ago`
  return "just now"
}

/**
 * Generate a unique identifier
 */
export function generateId(): string {
  if (typeof crypto.randomUUID === "function") {
    return crypto.randomUUID()
  }

  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"))
  return [
    hex.slice(0, 4).join(""),
    hex.slice(4, 6).join(""),
    hex.slice(6, 8).join(""),
    hex.slice(8, 10).join(""),
    hex.slice(10).join(""),
  ].join("-")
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

/**
 * Debounce function
 */
export function debounce<T extends (...args: unknown[]) => unknown>(
  fn: T,
  ms: number
): (...args: Parameters<T>) => void {
  let timeoutId: ReturnType<typeof setTimeout>
  return (...args: Parameters<T>) => {
    clearTimeout(timeoutId)
    timeoutId = setTimeout(() => fn(...args), ms)
  }
}
