import "../../platform-web/signers/nip07-window"
import {
  config,
  isRetiredDefaultRelayUrl,
  type ConduitConfig,
} from "../../config"
import {
  createDefaultRelaySettingsEntry,
  createEmptyRelaySettingsState,
  deriveRelayScanResult as deriveRelayScanResultFor,
  isAccountRelaySettingsScope,
  normalizeRelaySettingsState,
  normalizeSecureRelayUrls,
  normalizeUntrustedRelayHintsForContext,
  RELAY_SETTINGS_STORAGE_VERSION,
  sortByCommercePriority,
  tryNormalizeRelayUrl,
  uniqueRelayUrls,
  type InboxRelayCandidate,
  type InboxRelayInfoProbeStatus,
  type InboxRelayProtectedMessageCapabilityEvidence,
  type InboxRelayProtectedMessageRuntimeEvidence,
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

export {
  normalizeRelayUrl,
  tryNormalizeRelayUrl,
  normalizeSecureRelayUrls,
  normalizeUntrustedRelayHintsForContext,
  normalizePublicRelayHints,
  getRelayInfoDocumentUrl,
} from "../../protocol/network/relay-url"
export {
  parseNip65RelayTags,
  serializeNip65RelayTags,
  countActiveNip65RelayTags,
  countActiveNip65RelayTagsFromTags,
  countWriteNip65Relays,
  countWriteNip65RelayTags,
  assertSafeNip65RelayList,
  assertSafeNip65RelayTags,
  mergeNip65RelayUrls,
  type Nip65RelayUrls,
  type RelayPreference,
} from "../../protocol/network/relay-list-codec"
export {
  RELAY_SETTINGS_STORAGE_VERSION,
  RELAY_SETTINGS_STORAGE_KEY,
  RELAY_SCAN_STALE_MS,
  RELAY_SCAN_TIMEOUT_MS,
  RELAY_COMMERCE_PROFILE_VERSION,
  createRelaySettingsEntryFromScan,
  createUnreachableRelaySettingsEntry,
  createRelaySettingsFromPreferences,
  getRelaySettingsStorageKey,
  isAccountRelaySettingsScope,
  normalizeRelaySettingsState,
  upsertRelaySettingsEntry,
  removeRelaySettingsEntry,
  updateRelaySettingsEntry,
  reorderCommerceRelay,
  getPublishableRelaySettingsEntries,
  includeDefaultRelaySettingsEntries,
  mergeRelayPreferencesIntoSettings,
  type RelaySettingsSection,
  type RelaySettingsSource,
  type RelayCapabilityKey,
  type RelayWarningKey,
  type RelayCapabilityObservationStatus,
  type RelayCapabilityConfidence,
  type RelayCapabilityEvidence,
  type RelayCapabilities,
  type RelayCapabilityObservation,
  type RelayCapabilityObservations,
  type RelayWarnings,
  type RelaySettingsEntry,
  type RelaySettingsState,
  type RelayInfoDocument,
  type RelayScanResult,
  type RelayPlanOptions,
  type RelaySettingsPlanningSnapshot,
  type InboxRelayInfoProbeStatus,
  type InboxRelayProtectedMessageCapabilityEvidence,
  type InboxRelayProtectedMessageRuntimeEvidence,
  type InboxRelayCandidate,
} from "../../protocol/network/relay-settings-model"
export {
  getActiveRelaySettingsScope,
  setActiveRelaySettingsScope,
  subscribeRelaySettingsChanges,
  loadRelaySettings,
  saveRelaySettings,
} from "../../platform-web/storage/relay-settings-store"
export { type RelayScanOptions } from "../../platform-web/relay/relay-info-scan"
export { readNip07RelayPreferences } from "../../platform-web/signers/nip07-relay-preferences"

function now(): number {
  return Date.now()
}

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

export function createDefaultRelaySettings(
  cfg: ConduitConfig = config
): RelaySettingsState {
  const entries: RelaySettingsEntry[] = uniqueRelayUrls(
    cfg.defaultRelays.filter((url) => !isRetiredDefaultRelayUrl(url))
  ).map(createDefaultRelaySettingsEntry)

  return normalizeRelaySettingsState({
    version: RELAY_SETTINGS_STORAGE_VERSION,
    entries,
    updatedAt: now(),
  })
}

/**
 * Legacy non-account planning Adapter. Account scopes intentionally return an
 * empty, non-authoritative snapshot; account-aware callers bind durable signed
 * evidence directly.
 */
export function loadRelaySettingsForPlan(
  scope?: string | null
): RelaySettingsState {
  return getSettingsForPlan({ scope })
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

function getInboxRelayInfoProbeStatus(
  entry: RelaySettingsEntry | undefined
): InboxRelayInfoProbeStatus {
  if (!entry) return "unknown"
  if (entry.warnings.unreachable) return "failed"
  if (entry.scannedAt !== undefined && entry.capabilities.nip11) {
    return "succeeded"
  }
  return "unknown"
}

function getInboxProtectedMessageCapabilityEvidence(
  entry: RelaySettingsEntry | undefined
): InboxRelayProtectedMessageCapabilityEvidence {
  if (!entry) return "unknown"

  const observation = entry.observations?.protectedMessages
  const hasSupport =
    entry.capabilities.protectedMessages === true ||
    observation?.supported === true
  if (hasSupport && observation?.evidence.includes("nip11")) {
    return "advertised"
  }
  if (
    hasSupport &&
    observation?.evidence.includes("conduit-commerce-profile")
  ) {
    return "known"
  }
  if (
    entry.capabilities.protectedMessages === true &&
    entry.commerceProfileVersion !== undefined
  ) {
    return "known"
  }
  return "unknown"
}

function getInboxProtectedMessageRuntimeEvidence(
  entry: RelaySettingsEntry | undefined
): InboxRelayProtectedMessageRuntimeEvidence {
  const observation = entry?.observations?.protectedMessages
  if (!observation?.evidence.includes("active-probe")) return "unknown"
  if (observation.status === "failed") return "probe_failed"
  if (
    observation.supported === true &&
    observation.status === "observed" &&
    observation.confidence === "observed"
  ) {
    return "probe_passed"
  }
  return "unknown"
}

/**
 * Build the authenticated owner's inbox relay presentation model from local
 * settings and their current signed declaration. Owner-selected ws:// relays
 * remain visible/selectable; this presentation helper grants no network I/O.
 */
export function getInboxRelayCandidates(
  entries: readonly RelaySettingsEntry[],
  declaredRelayUrls: readonly string[] = [],
  retainedRelayUrls: readonly string[] = []
): InboxRelayCandidate[] {
  const byUrl = new Map<
    string,
    { entry?: RelaySettingsEntry; declared: boolean; retained: boolean }
  >()

  for (const relayUrl of declaredRelayUrls) {
    const normalized = normalizeOwnerSelectedRelayUrls([relayUrl])[0]
    if (!normalized) continue
    byUrl.set(normalized, { declared: true, retained: false })
  }

  for (const relayUrl of retainedRelayUrls) {
    const normalized = normalizeOwnerSelectedRelayUrls([relayUrl])[0]
    if (!normalized) continue
    const existing = byUrl.get(normalized)
    byUrl.set(normalized, {
      ...existing,
      declared: existing?.declared ?? false,
      retained: true,
    })
  }

  for (const entry of entries) {
    const normalized = normalizeOwnerSelectedRelayUrls([entry.url])[0]
    if (!normalized) continue
    const existing = byUrl.get(normalized)
    byUrl.set(normalized, {
      entry,
      declared: existing?.declared ?? false,
      retained: existing?.retained ?? false,
    })
  }

  return Array.from(byUrl.entries()).map(([url, value]) => {
    const configured = value.entry !== undefined
    const enabled = value.entry?.readEnabled === true
    const relayInfoProbe = getInboxRelayInfoProbeStatus(value.entry)
    return {
      url,
      configured,
      enabled,
      declared: value.declared,
      retained: value.retained,
      selectable:
        value.declared ||
        value.retained ||
        (configured && enabled && relayInfoProbe !== "failed"),
      relayInfoProbe,
      protectedMessageCapabilityEvidence:
        getInboxProtectedMessageCapabilityEvidence(value.entry),
      protectedMessageRuntimeEvidence: getInboxProtectedMessageRuntimeEvidence(
        value.entry
      ),
    }
  })
}

/**
 * Compatibility projection for callers that only need eligible relay URLs.
 */
export function getInboxCandidateRelayUrls(
  entries: readonly RelaySettingsEntry[]
): string[] {
  return getInboxRelayCandidates(entries)
    .filter((candidate) => candidate.selectable)
    .map((candidate) => candidate.url)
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

export function isRelaySetupIncomplete(
  settings: RelaySettingsState = loadRelaySettings()
): boolean {
  return (
    getCommerceReadRelayUrls({ settings, fallbackRelayUrls: [] }).length ===
      0 &&
    getGeneralReadRelayUrls({ settings, fallbackRelayUrls: [] }).length === 0
  )
}
