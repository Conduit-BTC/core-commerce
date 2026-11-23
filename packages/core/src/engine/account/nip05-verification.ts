import type { CachedNip05Verification } from "../../protocol/identity/model"
import type { Nip05VerificationCache } from "../ports/nip05-verification-cache"
import { dexieNip05VerificationCache as defaultCache } from "../../platform-web/storage-dexie/nip05-verification-repository"
import {
  getNip05VerificationCacheId,
  NIP05_VERIFICATION_INVALID_TTL_MS,
  NIP05_VERIFICATION_UNKNOWN_TTL_MS,
  NIP05_VERIFICATION_VALID_TTL_MS,
  parseNip05Identifier,
  type Nip05VerificationResult,
  type Nip05VerificationStatus,
} from "../../protocol/identity/nip05"

type Nip05VerificationOptions = {
  cache?: Nip05VerificationCache
  fetcher?: typeof fetch
  now?: () => number
}

const HEX_PUBKEY_PATTERN = /^[0-9a-f]{64}$/i

function verificationTtl(status: Nip05VerificationStatus): number {
  switch (status) {
    case "valid":
      return NIP05_VERIFICATION_VALID_TTL_MS
    case "invalid":
      return NIP05_VERIFICATION_INVALID_TTL_MS
    case "unknown":
      return NIP05_VERIFICATION_UNKNOWN_TTL_MS
  }
}

function normalizePubkey(pubkey: string): string | null {
  const normalized = pubkey.trim().toLowerCase()
  return HEX_PUBKEY_PATTERN.test(normalized) ? normalized : null
}

function rowToResult(
  row: CachedNip05Verification,
  source: Nip05VerificationResult["source"]
): Nip05VerificationResult {
  return {
    pubkey: row.pubkey,
    nip05: row.nip05,
    normalizedIdentifier: row.normalizedIdentifier,
    status: row.status,
    reason: row.reason,
    checkedAt: row.checkedAt,
    expiresAt: row.expiresAt,
    source,
  }
}

function makeResult(
  input: {
    pubkey: string
    nip05: string
    normalizedIdentifier: string
    status: Nip05VerificationStatus
    reason?: string
    source: Nip05VerificationResult["source"]
  },
  now: number
): Nip05VerificationResult {
  return {
    ...input,
    checkedAt: now,
    expiresAt: now + verificationTtl(input.status),
  }
}

function makeNetworkUnknownResult(
  input: {
    pubkey: string
    nip05: string
    normalizedIdentifier: string
  },
  now: number
): Nip05VerificationResult {
  return makeResult(
    {
      ...input,
      status: "unknown",
      reason: "network_error",
      source: "network",
    },
    now
  )
}

function resultToRow(result: Nip05VerificationResult): CachedNip05Verification {
  return {
    id: getNip05VerificationCacheId(result.pubkey, result.normalizedIdentifier),
    pubkey: result.pubkey,
    nip05: result.nip05,
    normalizedIdentifier: result.normalizedIdentifier,
    status: result.status,
    reason: result.reason,
    checkedAt: result.checkedAt,
    expiresAt: result.expiresAt,
    cachedAt: result.checkedAt,
  }
}

function readNamesMap(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || !("names" in value)) return null

  const names = (value as { names?: unknown }).names
  if (!names || typeof names !== "object" || Array.isArray(names)) return null

  return names as Record<string, unknown>
}

function getClaimedPubkey(
  names: Record<string, unknown>,
  name: string
): string | null {
  const exact = names[name]
  const lower = names[name.toLowerCase()]
  const claimed = typeof exact === "string" ? exact : lower

  if (typeof claimed !== "string") return null

  const normalized = claimed.trim().toLowerCase()
  return HEX_PUBKEY_PATTERN.test(normalized) ? normalized : null
}

function makeNip05Url(domain: string, name: string): string {
  return `https://${domain}/.well-known/nostr.json?name=${encodeURIComponent(name)}`
}

async function verifyNip05Url(
  input: {
    url: string
    pubkey: string
    nip05: string
    normalizedIdentifier: string
    name: string
  },
  fetcher: typeof fetch,
  checkedAt: number
): Promise<Nip05VerificationResult> {
  const response = await fetcher(input.url, {
    headers: { accept: "application/json" },
    redirect: "error",
  })

  if (!response.ok) {
    return makeResult(
      {
        pubkey: input.pubkey,
        nip05: input.nip05,
        normalizedIdentifier: input.normalizedIdentifier,
        status: "invalid",
        reason: `http_${response.status}`,
        source: "network",
      },
      checkedAt
    )
  }

  const names = readNamesMap(await response.json())
  const claimedPubkey = names ? getClaimedPubkey(names, input.name) : null

  return makeResult(
    {
      pubkey: input.pubkey,
      nip05: input.nip05,
      normalizedIdentifier: input.normalizedIdentifier,
      status: claimedPubkey === input.pubkey ? "valid" : "invalid",
      reason: claimedPubkey === input.pubkey ? undefined : "pubkey_mismatch",
      source: "network",
    },
    checkedAt
  )
}

export async function getNip05Verification(
  input: {
    pubkey: string
    nip05: string
  },
  options: Nip05VerificationOptions = {}
): Promise<Nip05VerificationResult> {
  const checkedAt = options.now?.() ?? Date.now()
  const pubkey = normalizePubkey(input.pubkey)
  const parsed = parseNip05Identifier(input.nip05)

  if (!parsed) {
    return makeResult(
      {
        pubkey: input.pubkey.trim().toLowerCase(),
        nip05: input.nip05.trim(),
        normalizedIdentifier: input.nip05.trim().toLowerCase(),
        status: "invalid",
        reason: "malformed_identifier",
        source: "syntax",
      },
      checkedAt
    )
  }

  if (!pubkey) {
    return makeResult(
      {
        pubkey: input.pubkey.trim().toLowerCase(),
        nip05: input.nip05.trim(),
        normalizedIdentifier: parsed.normalizedIdentifier,
        status: "unknown",
        reason: "malformed_pubkey",
        source: "syntax",
      },
      checkedAt
    )
  }

  const cacheId = getNip05VerificationCacheId(
    pubkey,
    parsed.normalizedIdentifier
  )
  const cache = options.cache ?? defaultCache()
  let cached: CachedNip05Verification | undefined
  try {
    cached = await cache?.get(cacheId)
  } catch {
    cached = undefined
  }

  if (cached && cached.expiresAt > checkedAt) {
    return rowToResult(cached, "cache")
  }

  const fetcher = options.fetcher ?? globalThis.fetch
  if (!fetcher) {
    return makeResult(
      {
        pubkey,
        nip05: input.nip05.trim(),
        normalizedIdentifier: parsed.normalizedIdentifier,
        status: "unknown",
        reason: "fetch_unavailable",
        source: "unavailable",
      },
      checkedAt
    )
  }

  const url = makeNip05Url(parsed.domain, parsed.name)
  let result: Nip05VerificationResult

  try {
    result = await verifyNip05Url(
      {
        url,
        pubkey,
        nip05: input.nip05.trim(),
        normalizedIdentifier: parsed.normalizedIdentifier,
        name: parsed.name,
      },
      fetcher,
      checkedAt
    )
  } catch {
    result = makeNetworkUnknownResult(
      {
        pubkey,
        nip05: input.nip05.trim(),
        normalizedIdentifier: parsed.normalizedIdentifier,
      },
      checkedAt
    )
  }

  try {
    await cache?.put(resultToRow(result))
  } catch {
    // Verification cache is a performance hint, not a source of truth.
  }

  return result
}
