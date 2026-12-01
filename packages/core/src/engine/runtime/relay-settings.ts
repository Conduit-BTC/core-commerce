import "../../platform-web/signers/nip07-window"
import { config } from "../../config"
import {
  createEmptyRelaySettingsState,
  deriveRelayScanResult as deriveRelayScanResultFor,
  isAccountRelaySettingsScope,
  normalizeSecureRelayUrls,
  normalizeUntrustedRelayHintsForContext,
  sortByCommercePriority,
  tryNormalizeRelayUrl,
  uniqueRelayUrls,
  type RelayInfoDocument,
  type RelayPlanOptions,
  type RelayScanResult,
  type RelaySettingsEntry,
  type RelaySettingsPlanningSnapshot,
  type RelaySettingsState,
} from "../../protocol/network"
import {
  fetchRelaySettingsEntry,
  type RelayScanOptions,
} from "../../platform-web/relay/relay-info-scan"
import {
  getActiveRelaySettingsScope,
  loadRelaySettings,
} from "../../platform-web/storage/relay-settings-store"

// What is left of the old relay-settings module: the functions that read the
// app configuration or the stored settings to decide which relays to use.
// The pure parts are in protocol/network (relay-url, relay-list-codec,
// relay-settings-model), storage in platform-web/storage/relay-settings-store
// and the relay information scan in platform-web/relay/relay-info-scan. They
// are re-exported here so existing importers keep working.

function withRelayFallback(
  urls: readonly string[],
  fallbackRelayUrls?: readonly string[]
): string[] {
  if (urls.length > 0) return uniqueRelayUrls(urls)
  return uniqueRelayUrls(fallbackRelayUrls ?? config.defaultRelays)
}

function getPlanningSnapshot(
  options: RelayPlanOptions
): RelaySettingsPlanningSnapshot {
  if (options.settings) {
    return {
      settings: options.settings,
      signedRelayListAuthoritative:
        options.signedRelayListAuthoritative === true,
    }
  }
  const scope =
    options.scope ?? options.storageKey ?? getActiveRelaySettingsScope()
  // An unsigned account draft must never govern active reads or writes. Empty
  // settings let each planner apply its explicit app fallback policy. Signed
  // account membership is bound explicitly from durable owner evidence at the
  // account-aware planning call sites; account draft storage is deliberately
  // unable to affect routing.
  if (isAccountRelaySettingsScope(scope)) {
    return {
      settings: createEmptyRelaySettingsState(),
      signedRelayListAuthoritative: false,
    }
  }
  return {
    settings: loadRelaySettings(scope),
    signedRelayListAuthoritative: false,
  }
}

function getSettingsForPlan(options: RelayPlanOptions): RelaySettingsState {
  return getPlanningSnapshot(options).settings
}

function hasFreshOrSeededRead(entry: RelaySettingsEntry): boolean {
  return entry.readEnabled && !entry.warnings.unreachable
}

function hasUserEnabledWrite(entry: RelaySettingsEntry): boolean {
  return entry.writeEnabled
}

function sortCommerceRelayUrls(
  entries: readonly RelaySettingsEntry[],
  predicate: (entry: RelaySettingsEntry) => boolean
): string[] {
  return sortByCommercePriority(
    entries.filter((entry) => entry.section === "commerce").filter(predicate)
  ).map((entry) => entry.url)
}

export function getConfiguredIsolatedE2eRelayUrl(): string | null {
  if (!config.e2eRelayIsolationEnabled) return null
  const normalized = tryNormalizeRelayUrl(config.relayUrl)
  if (!normalized.ok || !normalized.url.startsWith("ws://")) return null
  const hostname = new URL(normalized.url).hostname
  return ["127.0.0.1", "localhost", "[::1]"].includes(hostname)
    ? normalized.url
    : null
}

/**
 * Normalize relays that the authenticated account explicitly selected in
 * Network settings. Unlike remote relay hints, this authority may include an
 * unencrypted ws:// transport. Mock E2E mode remains hermetically isolated.
 */
export function normalizeOwnerSelectedRelayUrls(
  relayUrls: readonly string[]
): string[] {
  if (config.e2eRelayIsolationEnabled) {
    const isolatedRelayUrl = getConfiguredIsolatedE2eRelayUrl()
    if (!isolatedRelayUrl) return []
    return relayUrls.some((relayUrl) => {
      const normalized = tryNormalizeRelayUrl(relayUrl)
      return normalized.ok && normalized.url === isolatedRelayUrl
    })
      ? [isolatedRelayUrl]
      : []
  }

  return uniqueRelayUrls(relayUrls)
}

/**
 * Preserve the hermetic loopback relay only in the explicit mock E2E mode.
 * Production and ordinary development retain the secure-wss-only invariant.
 */
export function normalizeSecureOrIsolatedE2eRelayUrls(
  relayUrls: readonly string[]
): string[] {
  if (config.e2eRelayIsolationEnabled) {
    const isolatedRelayUrl = getConfiguredIsolatedE2eRelayUrl()
    if (!isolatedRelayUrl) return []
    return relayUrls.some((relayUrl) => {
      const normalized = tryNormalizeRelayUrl(relayUrl)
      return normalized.ok && normalized.url === isolatedRelayUrl
    })
      ? [isolatedRelayUrl]
      : []
  }

  return normalizeSecureRelayUrls(relayUrls)
}

/**
 * The relays among `relayUrls` a read or a publish may use: secure ones (or
 * the isolated E2E relay) and any the account owner selected, normalized,
 * each once, in order. Anything but a list is no relays, and an entry that
 * is not a string is skipped.
 */
export function applyOwnerRelayTransportAuthority(
  relayUrls: readonly string[],
  ownerSelectedRelayUrls: readonly string[]
): string[] {
  if (!Array.isArray(relayUrls)) return []
  const ownerSelected = new Set(
    normalizeOwnerSelectedRelayUrls(ownerSelectedRelayUrls)
  )
  const remotelyEligible = new Set(
    normalizeSecureOrIsolatedE2eRelayUrls(relayUrls)
  )
  const accepted: string[] = []
  const seen = new Set<string>()
  for (const rawRelayUrl of relayUrls) {
    if (typeof rawRelayUrl !== "string") continue
    const normalized = tryNormalizeRelayUrl(rawRelayUrl)
    if (!normalized.ok || seen.has(normalized.url)) continue
    if (
      !remotelyEligible.has(normalized.url) &&
      !ownerSelected.has(normalized.url)
    ) {
      continue
    }
    seen.add(normalized.url)
    accepted.push(normalized.url)
  }
  return accepted
}

/** The relays the owner turned on for reading and for writing in Network settings. */
export function getOwnerSelectedReadWriteRelayUrls(
  settings: { entries: readonly RelaySettingsEntry[] } | undefined
): { readRelayUrls: string[]; writeRelayUrls: string[] } {
  const entries = settings?.entries ?? []
  return {
    readRelayUrls: normalizeOwnerSelectedRelayUrls(
      entries.flatMap((entry) => (entry.readEnabled ? [entry.url] : []))
    ),
    writeRelayUrls: normalizeOwnerSelectedRelayUrls(
      entries.flatMap((entry) => (entry.writeEnabled ? [entry.url] : []))
    ),
  }
}

/** Preserve only the exact configured loopback in explicit mock E2E mode. */
export function normalizePublicOrIsolatedE2eRelayHints(
  relayUrls: readonly string[]
): string[] {
  const isolatedRelayUrl = getConfiguredIsolatedE2eRelayUrl()
  if (config.e2eRelayIsolationEnabled) {
    if (!isolatedRelayUrl) return []
    return relayUrls.some((relayUrl) => {
      const normalized = tryNormalizeRelayUrl(relayUrl)
      return normalized.ok && normalized.url === isolatedRelayUrl
    })
      ? [isolatedRelayUrl]
      : []
  }
  return normalizeUntrustedRelayHintsForContext({
    relayUrls,
    approvedRelayUrls: [],
    allowApprovedPrivate: false,
  })
}

/** `deriveRelayScanResult` with the configured commerce relays as the default. */
export function deriveRelayScanResult(
  relayUrl: string,
  info: RelayInfoDocument | null,
  options: Pick<RelayScanOptions, "now" | "commerceRelayUrls"> = {}
): RelayScanResult {
  return deriveRelayScanResultFor(relayUrl, info, {
    now: options.now,
    commerceRelayUrls: options.commerceRelayUrls ?? config.commerceRelayUrls,
  })
}

/** Scan a relay, with the configured commerce relays as the default. */
export async function scanRelaySettingsEntry(
  relayUrl: string,
  options: RelayScanOptions = {},
  existing?: RelaySettingsEntry
): Promise<RelaySettingsEntry> {
  return fetchRelaySettingsEntry(
    relayUrl,
    {
      ...options,
      commerceRelayUrls: options.commerceRelayUrls ?? config.commerceRelayUrls,
    },
    existing
  )
}

/** Preserve signed empty-vs-missing semantics when binding a planner snapshot. */
export function loadRelaySettingsPlanningSnapshot(
  scope?: string | null
): RelaySettingsPlanningSnapshot {
  const snapshot = getPlanningSnapshot({ scope })
  return {
    settings: structuredClone(snapshot.settings),
    signedRelayListAuthoritative: snapshot.signedRelayListAuthoritative,
  }
}

export function getGeneralReadRelayUrls(
  options: RelayPlanOptions = {}
): string[] {
  const snapshot = getPlanningSnapshot(options)
  const relayUrls: string[] = []
  for (const entry of snapshot.settings.entries) {
    if (hasFreshOrSeededRead(entry)) relayUrls.push(entry.url)
  }
  if (snapshot.signedRelayListAuthoritative) {
    return uniqueRelayUrls(relayUrls)
  }
  return withRelayFallback(relayUrls, options.fallbackRelayUrls)
}

export function getGeneralWriteRelayUrls(
  options: RelayPlanOptions = {}
): string[] {
  const settings = getSettingsForPlan(options)
  return uniqueRelayUrls(
    settings.entries
      .filter((entry) => hasUserEnabledWrite(entry))
      .map((entry) => entry.url)
  )
}

export function getCommerceReadRelayUrls(
  options: RelayPlanOptions = {}
): string[] {
  const snapshot = getPlanningSnapshot(options)
  const commerceUrls = sortCommerceRelayUrls(
    snapshot.settings.entries,
    (entry) => hasFreshOrSeededRead(entry)
  )

  const publicUrls: string[] = []
  if (options.includePublicFallback !== false) {
    for (const entry of snapshot.settings.entries) {
      if (entry.section === "public" && hasFreshOrSeededRead(entry)) {
        publicUrls.push(entry.url)
      }
    }
  }

  if (snapshot.signedRelayListAuthoritative) {
    return uniqueRelayUrls([...commerceUrls, ...publicUrls])
  }
  return withRelayFallback(
    [...commerceUrls, ...publicUrls],
    options.fallbackRelayUrls
  )
}

export function getCommerceWriteRelayUrls(
  options: RelayPlanOptions = {}
): string[] {
  const settings = getSettingsForPlan(options)
  const commerceUrls = sortCommerceRelayUrls(settings.entries, (entry) =>
    hasUserEnabledWrite(entry)
  )

  const publicUrls =
    options.includePublicFallback === false
      ? []
      : settings.entries
          .filter(
            (entry) => entry.section === "public" && hasUserEnabledWrite(entry)
          )
          .map((entry) => entry.url)

  return uniqueRelayUrls([...commerceUrls, ...publicUrls])
}
