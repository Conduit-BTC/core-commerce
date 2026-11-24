import { normalizePublicWebSocketUrl } from "./network-target-safety"

// Relay URL normalisation. Pure: the only state is a bounded memo of results
// already computed, which never changes an answer.

const MAX_NORMALIZE_RELAY_URL_CACHE = 2000
const normalizeRelayUrlCache = new Map<string, string>()

export function normalizeRelayUrl(input: string): string {
  const cached = normalizeRelayUrlCache.get(input)
  if (cached !== undefined) return cached

  const trimmed = input.trim()
  if (!trimmed) {
    throw new Error("Relay URL is required")
  }

  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `wss://${trimmed}`
  const parsed = new URL(withScheme)

  if (parsed.protocol === "http:") parsed.protocol = "ws:"
  if (parsed.protocol === "https:") parsed.protocol = "wss:"
  if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
    throw new Error("Relay URL must use ws:// or wss://")
  }
  if (!parsed.hostname) {
    throw new Error("Relay URL must include a host")
  }
  if (parsed.username || parsed.password) {
    throw new Error("Relay URL must not include credentials")
  }

  parsed.hash = ""
  parsed.search = ""

  const pathname =
    parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, "")
  const result = `${parsed.protocol}//${parsed.host.toLowerCase()}${pathname}`

  if (normalizeRelayUrlCache.size >= MAX_NORMALIZE_RELAY_URL_CACHE) {
    normalizeRelayUrlCache.clear()
  }
  normalizeRelayUrlCache.set(input, result)
  return result
}

export function tryNormalizeRelayUrl(
  input: string
): { ok: true; url: string } | { ok: false; error: string } {
  try {
    return { ok: true, url: normalizeRelayUrl(input) }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Invalid relay URL",
    }
  }
}

/** Normalize, deduplicate, and retain only secure wss:// relay URLs. */
export function normalizeSecureRelayUrls(
  relayUrls: readonly string[]
): string[] {
  const seen = new Set<string>()
  const normalizedUrls: string[] = []

  for (const relayUrl of relayUrls) {
    const normalized = tryNormalizeRelayUrl(relayUrl)
    if (!normalized.ok || !normalized.url.startsWith("wss://")) continue
    if (seen.has(normalized.url)) continue

    seen.add(normalized.url)
    normalizedUrls.push(normalized.url)
  }

  return normalizedUrls
}

/** Normalised relay URLs in first-seen order, without duplicates or invalid entries. */
export function uniqueRelayUrls(urls: readonly string[]): string[] {
  const seen = new Set<string>()
  const normalized: string[] = []

  for (const url of urls) {
    const result = tryNormalizeRelayUrl(url)
    if (!result.ok || seen.has(result.url)) continue
    seen.add(result.url)
    normalized.push(result.url)
  }

  return normalized
}

/**
 * Normalize relay URLs learned from untrusted provenance or protocol hints.
 * Public WSS destinations are accepted directly. A private/local WSS
 * destination is accepted only when the current authenticated planner already
 * selected the same canonical relay URL. An unencrypted ws:// hint is never
 * accepted here, even when its URL matches an owner-selected relay: remote
 * evidence must not be able to cause insecure fanout.
 */
export function normalizeUntrustedRelayHintsForContext(input: {
  relayUrls: readonly string[]
  approvedRelayUrls: readonly string[]
  allowApprovedPrivate: boolean
}): string[] {
  const approvedRelayUrls = input.allowApprovedPrivate
    ? new Set(
        input.approvedRelayUrls.flatMap((url) => {
          const normalized = tryNormalizeRelayUrl(url)
          return normalized.ok ? [normalized.url] : []
        })
      )
    : new Set<string>()
  const accepted = new Set<string>()

  for (const rawRelayUrl of input.relayUrls) {
    const normalized = tryNormalizeRelayUrl(rawRelayUrl)
    if (!normalized.ok) continue
    if (normalized.url.startsWith("ws://")) continue
    if (
      !normalizePublicWebSocketUrl(normalized.url) &&
      !approvedRelayUrls.has(normalized.url)
    ) {
      continue
    }
    accepted.add(normalized.url)
  }

  return Array.from(accepted)
}

/** Normalize untrusted relay hints without granting any owner-local exception. */
export function normalizePublicRelayHints(
  relayUrls: readonly string[]
): string[] {
  return normalizeUntrustedRelayHintsForContext({
    relayUrls,
    approvedRelayUrls: [],
    allowApprovedPrivate: false,
  })
}

export function getRelayInfoDocumentUrl(relayUrl: string): string {
  const parsed = new URL(normalizeRelayUrl(relayUrl))
  parsed.protocol = parsed.protocol === "ws:" ? "http:" : "https:"
  return `${parsed.protocol}//${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`
}
