import {
  createRelaySettingsEntryFromScan,
  createUnreachableRelaySettingsEntry,
  deriveRelayScanResult,
  getRelayInfoDocumentUrl,
  isRelayInfoDocument,
  normalizeRelayUrl,
  RELAY_SCAN_TIMEOUT_MS,
  type RelaySettingsEntry,
} from "../../protocol/network"

// Fetches a relay's information document (NIP-11) and turns it into a relay
// settings entry.

export interface RelayScanOptions {
  timeoutMs?: number
  now?: () => number
  fetchImpl?: typeof fetch
  commerceRelayUrls?: readonly string[]
}

/** `RelayScanOptions` with the known commerce relays resolved by the caller. */
export type RelayInfoScanOptions = RelayScanOptions & {
  commerceRelayUrls: readonly string[]
}

export async function fetchRelaySettingsEntry(
  relayUrl: string,
  options: RelayInfoScanOptions,
  existing?: RelaySettingsEntry
): Promise<RelaySettingsEntry> {
  const normalizedUrl = normalizeRelayUrl(relayUrl)
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? RELAY_SCAN_TIMEOUT_MS
  const scannedAt = options.now?.() ?? Date.now()

  if (!fetchImpl) {
    return createUnreachableRelaySettingsEntry(
      normalizedUrl,
      existing?.source ?? "manual",
      scannedAt,
      existing
    )
  }

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const response = await fetchImpl(getRelayInfoDocumentUrl(normalizedUrl), {
      headers: { Accept: "application/nostr+json" },
      signal: controller.signal,
    })

    if (!response.ok) {
      return createUnreachableRelaySettingsEntry(
        normalizedUrl,
        existing?.source ?? "manual",
        scannedAt,
        existing
      )
    }

    const json = await response.json()
    if (!isRelayInfoDocument(json)) {
      return createUnreachableRelaySettingsEntry(
        normalizedUrl,
        existing?.source ?? "manual",
        scannedAt,
        existing
      )
    }

    const info = json
    const scan = deriveRelayScanResult(normalizedUrl, info, {
      now: () => scannedAt,
      commerceRelayUrls: options.commerceRelayUrls,
    })
    return createRelaySettingsEntryFromScan(scan, existing)
  } catch {
    return createUnreachableRelaySettingsEntry(
      normalizedUrl,
      existing?.source ?? "manual",
      scannedAt,
      existing
    )
  } finally {
    clearTimeout(timeoutId)
  }
}
