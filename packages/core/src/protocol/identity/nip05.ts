// NIP-05 identifier rules: identifier parsing, verification result types, TTLs and cache ids.
import { isPublicNetworkHostname } from "../network"

export type Nip05VerificationStatus = "valid" | "invalid" | "unknown"

export interface ParsedNip05Identifier {
  name: string
  domain: string
  normalizedIdentifier: string
}

export interface Nip05VerificationResult {
  pubkey: string
  nip05: string
  normalizedIdentifier: string
  status: Nip05VerificationStatus
  reason?: string
  checkedAt: number
  expiresAt: number
  source: "cache" | "network" | "syntax" | "unavailable"
}

export const NIP05_VERIFICATION_VALID_TTL_MS = 6 * 60 * 60_000
export const NIP05_VERIFICATION_INVALID_TTL_MS = 30 * 60_000
export const NIP05_VERIFICATION_UNKNOWN_TTL_MS = 5 * 60_000

const NIP05_VERIFICATION_CACHE_VERSION = "v4"

const NIP05_LOCAL_PART_PATTERN = /^[a-z0-9_.-]+$/i

export function parseNip05Identifier(
  nip05: string | null | undefined
): ParsedNip05Identifier | null {
  const trimmed = nip05?.trim()
  if (!trimmed || trimmed.length > 100 || /\s/.test(trimmed)) return null

  const parts = trimmed.includes("@") ? trimmed.split("@") : ["_", trimmed]
  if (parts.length !== 2) return null

  const [rawName, rawDomain] = parts
  const name = rawName.trim()
  const domain = rawDomain.trim().toLowerCase()

  if (!name || !domain || domain.startsWith(".") || domain.endsWith(".")) {
    return null
  }

  // Parse the identifier as an identifier, never as a forgiving URL. WHATWG
  // treats backslashes as path separators and accepts query/fragment
  // delimiters in surprising authority positions, which can redirect the
  // well-known lookup away from the claimed domain.
  if (!domain.includes(".") || /[%\\/:?#@]/.test(domain)) return null
  if (!NIP05_LOCAL_PART_PATTERN.test(name)) return null

  let canonicalDomain: string
  try {
    const parsed = new URL(`https://${domain}/`)
    canonicalDomain = parsed.hostname
    if (
      parsed.protocol !== "https:" ||
      parsed.username ||
      parsed.password ||
      parsed.port ||
      parsed.pathname !== "/" ||
      parsed.search ||
      parsed.hash ||
      parsed.href !== `https://${canonicalDomain}/`
    ) {
      return null
    }
  } catch {
    return null
  }
  if (!isPublicNetworkHostname(canonicalDomain)) return null

  return {
    name,
    domain: canonicalDomain,
    normalizedIdentifier: `${name}@${canonicalDomain}`,
  }
}

export function getNip05VerificationCacheId(
  pubkey: string,
  normalizedIdentifier: string
): string {
  return `${NIP05_VERIFICATION_CACHE_VERSION}:${pubkey.toLowerCase()}:${normalizedIdentifier.toLowerCase()}`
}
