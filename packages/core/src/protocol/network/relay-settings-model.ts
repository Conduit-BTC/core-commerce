import { normalizePublicMediaUrl } from "./network-target-safety"
import type { RelayPreference } from "./relay-list-codec"
import {
  normalizeRelayUrl,
  tryNormalizeRelayUrl,
  uniqueRelayUrls,
} from "./relay-url"

// The relay settings record and the pure rules over it: what a relay
// information document says about a relay, and how a settings list is
// normalised and edited. No storage and no network; see
// platform-web/storage/relay-settings-store.ts and
// platform-web/relay/relay-info-scan.ts for those.

export type RelaySettingsSection = "commerce" | "public"
export type RelaySettingsSource = "default" | "manual" | "signer" | "published"
export type RelayCapabilityKey =
  | "nip11"
  | "search"
  | "dm"
  | "auth"
  | "commerce"
  | "protectedMessages"
  | "listings"
  | "cleanup"
export type RelayWarningKey =
  "dmWithoutAuth" | "staleRelayInfo" | "unreachable" | "commercePartialSupport"
export type RelayCapabilityObservationStatus =
  "unknown" | "advertised" | "known" | "observed" | "failed"
export type RelayCapabilityConfidence =
  "none" | "advertised" | "known" | "observed"
export type RelayCapabilityEvidence =
  "nip11" | "relay-limitation" | "conduit-commerce-profile" | "active-probe"

export interface RelayCapabilities {
  nip11: boolean
  search: boolean
  /**
   * Legacy alias for protectedMessages. Keep populated while callers migrate.
   */
  dm: boolean
  auth: boolean
  commerce: boolean
  protectedMessages?: boolean
  listings?: boolean
  cleanup?: boolean
}

export interface RelayCapabilityObservation {
  supported: boolean
  status: RelayCapabilityObservationStatus
  confidence: RelayCapabilityConfidence
  evidence: RelayCapabilityEvidence[]
  checkedAt?: number
  latencyMs?: number
  failureMode?: string
}

export interface RelayCapabilityObservations {
  search: RelayCapabilityObservation
  auth: RelayCapabilityObservation
  protectedMessages: RelayCapabilityObservation
  listings: RelayCapabilityObservation
  cleanup: RelayCapabilityObservation
}

export interface RelayWarnings {
  dmWithoutAuth: boolean
  staleRelayInfo: boolean
  unreachable: boolean
  commercePartialSupport: boolean
}

export interface RelaySettingsEntry {
  url: string
  readEnabled: boolean
  writeEnabled: boolean
  section: RelaySettingsSection
  commercePriority?: number
  capabilities: RelayCapabilities
  warnings: RelayWarnings
  observations?: RelayCapabilityObservations
  commerceProfileVersion?: number
  source?: RelaySettingsSource
  scannedAt?: number
  relayName?: string
  relayIconUrl?: string
}

export interface RelaySettingsState {
  version: number
  entries: RelaySettingsEntry[]
  updatedAt: number
}

export interface RelayInfoDocument {
  name?: unknown
  icon?: unknown
  supported_nips?: unknown
  limitation?: {
    auth_required?: unknown
    [key: string]: unknown
  }
  [key: string]: unknown
}

export interface RelayScanResult {
  url: string
  reachable: boolean
  relayName?: string
  relayIconUrl?: string
  capabilities: RelayCapabilities
  warnings: RelayWarnings
  observations: RelayCapabilityObservations
  commerceProfileVersion?: number
  scannedAt: number
}

/** Inputs to `deriveRelayScanResult` besides the document itself. */
export interface RelayScanDerivationOptions {
  now?: () => number
  /** Relays known to carry the commerce profile whatever they advertise. */
  commerceRelayUrls: readonly string[]
}

export interface RelayPlanOptions {
  settings?: RelaySettingsState
  scope?: string | null
  storageKey?: string
  fallbackRelayUrls?: readonly string[]
  includePublicFallback?: boolean
  /** Exact signed kind-10002 evidence makes an empty Read set authoritative. */
  signedRelayListAuthoritative?: boolean
}

export interface RelaySettingsPlanningSnapshot {
  settings: RelaySettingsState
  signedRelayListAuthoritative: boolean
}

export type InboxRelayInfoProbeStatus = "succeeded" | "failed" | "unknown"
export type InboxRelayProtectedMessageCapabilityEvidence =
  "advertised" | "known" | "unknown"
export type InboxRelayProtectedMessageRuntimeEvidence =
  "probe_passed" | "probe_failed" | "unknown"

/**
 * Evidence presented when choosing relays for a signed kind-10050 inbox list.
 *
 * These fields intentionally stay independent. A successful relay-info fetch,
 * advertised NIP-59 support, and a protected-message observation are useful
 * evidence, but none proves that a recipient picked up a message.
 */
export interface InboxRelayCandidate {
  url: string
  /** The relay exists in the local relay-settings list. */
  configured: boolean
  /** The local IN preference is enabled, independent of reachability. */
  enabled: boolean
  /** The relay is present in the currently resolved signed declaration. */
  declared: boolean
  /** The relay comes only from the retained last-usable declaration. */
  retained: boolean
  /** The checkbox may be selected for the next declaration publish. */
  selectable: boolean
  relayInfoProbe: InboxRelayInfoProbeStatus
  protectedMessageCapabilityEvidence: InboxRelayProtectedMessageCapabilityEvidence
  protectedMessageRuntimeEvidence: InboxRelayProtectedMessageRuntimeEvidence
}

export const RELAY_SETTINGS_STORAGE_VERSION = 1
export const RELAY_SETTINGS_STORAGE_KEY = "conduit:relay-settings:v1"
export const RELAY_SCAN_STALE_MS = 7 * 24 * 60 * 60 * 1_000
export const RELAY_SCAN_TIMEOUT_MS = 4_000
export const RELAY_COMMERCE_PROFILE_VERSION = 1

export const EMPTY_CAPABILITIES: RelayCapabilities = {
  nip11: false,
  search: false,
  dm: false,
  auth: false,
  commerce: false,
  protectedMessages: false,
  listings: false,
  cleanup: false,
}

export const EMPTY_WARNINGS: RelayWarnings = {
  dmWithoutAuth: false,
  staleRelayInfo: false,
  unreachable: false,
  commercePartialSupport: false,
}

function now(): number {
  return Date.now()
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function createUnknownObservation(): RelayCapabilityObservation {
  return {
    supported: false,
    status: "unknown",
    confidence: "none",
    evidence: [],
  }
}

function createCapabilityObservation(input: {
  supported: boolean
  status: RelayCapabilityObservationStatus
  confidence: RelayCapabilityConfidence
  evidence: RelayCapabilityEvidence[]
  checkedAt: number
}): RelayCapabilityObservation {
  if (!input.supported) return createUnknownObservation()

  return {
    supported: true,
    status: input.status,
    confidence: input.confidence,
    evidence: input.evidence,
    checkedAt: input.checkedAt,
  }
}

function normalizeRelayCapabilityObservation(
  value: unknown
): RelayCapabilityObservation {
  if (!isRecord(value)) return createUnknownObservation()

  const statuses: RelayCapabilityObservationStatus[] = [
    "unknown",
    "advertised",
    "known",
    "observed",
    "failed",
  ]
  const confidences: RelayCapabilityConfidence[] = [
    "none",
    "advertised",
    "known",
    "observed",
  ]
  const evidenceKinds: RelayCapabilityEvidence[] = [
    "nip11",
    "relay-limitation",
    "conduit-commerce-profile",
    "active-probe",
  ]
  const status = statuses.includes(
    value.status as RelayCapabilityObservationStatus
  )
    ? (value.status as RelayCapabilityObservationStatus)
    : "unknown"
  const confidence = confidences.includes(
    value.confidence as RelayCapabilityConfidence
  )
    ? (value.confidence as RelayCapabilityConfidence)
    : "none"
  const evidence = Array.isArray(value.evidence)
    ? value.evidence.filter((item): item is RelayCapabilityEvidence =>
        evidenceKinds.includes(item as RelayCapabilityEvidence)
      )
    : []

  return {
    supported: value.supported === true,
    status,
    confidence,
    evidence,
    checkedAt:
      typeof value.checkedAt === "number" && Number.isFinite(value.checkedAt)
        ? value.checkedAt
        : undefined,
    latencyMs:
      typeof value.latencyMs === "number" && Number.isFinite(value.latencyMs)
        ? value.latencyMs
        : undefined,
    failureMode:
      typeof value.failureMode === "string" && value.failureMode.trim()
        ? value.failureMode.trim()
        : undefined,
  }
}

export function normalizeRelayCapabilityObservations(
  value: unknown
): RelayCapabilityObservations {
  const observations = isRecord(value) ? value : {}

  return {
    search: normalizeRelayCapabilityObservation(observations.search),
    auth: normalizeRelayCapabilityObservation(observations.auth),
    protectedMessages: normalizeRelayCapabilityObservation(
      observations.protectedMessages
    ),
    listings: normalizeRelayCapabilityObservation(observations.listings),
    cleanup: normalizeRelayCapabilityObservation(observations.cleanup),
  }
}

export function normalizeRelayCapabilities(value: unknown): RelayCapabilities {
  const capabilities = isRecord(value) ? value : {}
  const protectedMessages =
    capabilities.protectedMessages === true || capabilities.dm === true
  const listings = capabilities.listings === true
  const cleanup = capabilities.cleanup === true
  const auth = capabilities.auth === true
  const commerce =
    capabilities.commerce === true &&
    listings &&
    protectedMessages &&
    cleanup &&
    auth

  return {
    nip11: capabilities.nip11 === true,
    search: capabilities.search === true,
    dm: protectedMessages,
    auth,
    commerce,
    protectedMessages,
    listings,
    cleanup,
  }
}

export function normalizeRelayWarnings(value: unknown): RelayWarnings {
  const warnings = isRecord(value) ? value : {}

  return {
    dmWithoutAuth: warnings.dmWithoutAuth === true,
    staleRelayInfo: warnings.staleRelayInfo === true,
    unreachable: warnings.unreachable === true,
    commercePartialSupport: warnings.commercePartialSupport === true,
  }
}

export function isRelayInfoDocument(
  value: unknown
): value is RelayInfoDocument {
  return (
    isRecord(value) &&
    (!("supported_nips" in value) || Array.isArray(value.supported_nips))
  )
}

function getSupportedNips(info: RelayInfoDocument | null): number[] {
  const raw = info?.supported_nips
  if (!Array.isArray(raw)) return []

  return raw
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value >= 0)
}

function hasKnownCommerceProfileEvidence(
  relayUrl: string,
  commerceRelayUrls: readonly string[]
): boolean {
  const normalizedUrl = normalizeRelayUrl(relayUrl)
  return uniqueRelayUrls(commerceRelayUrls).includes(normalizedUrl)
}

function hasPartialCommerceEvidence(input: {
  listings: boolean
  protectedMessages: boolean
  cleanup: boolean
}): boolean {
  return input.listings || input.protectedMessages || input.cleanup
}

function getRelayName(info: RelayInfoDocument | null): string | undefined {
  return typeof info?.name === "string" && info.name.trim()
    ? info.name.trim()
    : undefined
}

function getRelayIconUrl(info: RelayInfoDocument | null): string | undefined {
  return normalizePublicMediaUrl(info?.icon) ?? undefined
}

function getAuthRequired(info: RelayInfoDocument | null): boolean {
  return info?.limitation?.auth_required === true
}

export function createDefaultRelaySettingsEntry(
  url: string
): RelaySettingsEntry {
  return {
    url,
    readEnabled: true,
    writeEnabled: true,
    section: "public",
    capabilities: EMPTY_CAPABILITIES,
    warnings: {
      ...EMPTY_WARNINGS,
      staleRelayInfo: true,
    },
    source: "default",
  }
}

export function createEmptyRelaySettingsState(): RelaySettingsState {
  return {
    version: RELAY_SETTINGS_STORAGE_VERSION,
    entries: [],
    updatedAt: now(),
  }
}

function filterUserManagedRelaySettingsEntries(
  entries: readonly RelaySettingsEntry[]
): RelaySettingsEntry[] {
  return entries.filter((entry) => entry.source !== "default")
}

export function normalizeUserManagedRelaySettingsState(
  state: RelaySettingsState
): RelaySettingsState {
  return normalizeRelaySettingsState({
    ...state,
    entries: filterUserManagedRelaySettingsEntries(state.entries),
  })
}

export function sortByCommercePriority(
  entries: readonly RelaySettingsEntry[]
): RelaySettingsEntry[] {
  return [...entries].sort((a, b) => {
    const aPriority = a.commercePriority ?? Number.MAX_SAFE_INTEGER
    const bPriority = b.commercePriority ?? Number.MAX_SAFE_INTEGER
    if (aPriority !== bPriority) return aPriority - bPriority
    return a.url.localeCompare(b.url)
  })
}

export function deriveRelayScanResult(
  relayUrl: string,
  info: RelayInfoDocument | null,
  options: RelayScanDerivationOptions
): RelayScanResult {
  const normalizedUrl = normalizeRelayUrl(relayUrl)
  const supportedNips = getSupportedNips(info)
  const hasSupportedNips = Array.isArray(info?.supported_nips)
  const scannedAt = options.now?.() ?? now()
  const hasKnownCommerceProfile = hasKnownCommerceProfileEvidence(
    normalizedUrl,
    options.commerceRelayUrls
  )
  const supportsSearch = supportedNips.includes(50)
  const advertisesProtectedMessages = supportedNips.includes(59)
  const supportsProtectedMessages =
    advertisesProtectedMessages || hasKnownCommerceProfile
  const advertisesCleanup =
    supportedNips.includes(9) || supportedNips.includes(62)
  const supportsCleanup = advertisesCleanup || hasKnownCommerceProfile
  const supportsAuth = supportedNips.includes(42) || getAuthRequired(info)
  const supportsListings = hasKnownCommerceProfile
  const hasNip11 = !!info
  const commerce =
    hasNip11 &&
    supportsListings &&
    supportsProtectedMessages &&
    supportsCleanup &&
    supportsAuth

  const capabilities: RelayCapabilities = {
    nip11: hasNip11,
    search: supportsSearch,
    dm: supportsProtectedMessages,
    auth: supportsAuth,
    commerce,
    protectedMessages: supportsProtectedMessages,
    listings: supportsListings,
    cleanup: supportsCleanup,
  }

  const observations: RelayCapabilityObservations = {
    search: createCapabilityObservation({
      supported: supportsSearch,
      status: "advertised",
      confidence: "advertised",
      evidence: ["nip11"],
      checkedAt: scannedAt,
    }),
    auth: createCapabilityObservation({
      supported: supportsAuth,
      status: "advertised",
      confidence: "advertised",
      evidence: getAuthRequired(info) ? ["relay-limitation"] : ["nip11"],
      checkedAt: scannedAt,
    }),
    protectedMessages: createCapabilityObservation({
      supported: supportsProtectedMessages,
      status: advertisesProtectedMessages ? "advertised" : "known",
      confidence: advertisesProtectedMessages ? "advertised" : "known",
      evidence: advertisesProtectedMessages
        ? ["nip11"]
        : ["conduit-commerce-profile"],
      checkedAt: scannedAt,
    }),
    listings: createCapabilityObservation({
      supported: supportsListings,
      status: "known",
      confidence: "known",
      evidence: ["conduit-commerce-profile"],
      checkedAt: scannedAt,
    }),
    cleanup: createCapabilityObservation({
      supported: supportsCleanup,
      status: advertisesCleanup ? "advertised" : "known",
      confidence: advertisesCleanup ? "advertised" : "known",
      evidence: advertisesCleanup ? ["nip11"] : ["conduit-commerce-profile"],
      checkedAt: scannedAt,
    }),
  }

  const warnings: RelayWarnings = {
    ...EMPTY_WARNINGS,
    dmWithoutAuth: supportsProtectedMessages && !supportsAuth,
    staleRelayInfo: hasNip11 && !hasSupportedNips,
    commercePartialSupport:
      hasNip11 &&
      !commerce &&
      hasPartialCommerceEvidence({
        listings: supportsListings,
        protectedMessages: supportsProtectedMessages,
        cleanup: supportsCleanup,
      }),
  }

  return {
    url: normalizedUrl,
    reachable: hasNip11,
    relayName: getRelayName(info),
    relayIconUrl: getRelayIconUrl(info),
    capabilities,
    warnings,
    observations,
    commerceProfileVersion: hasKnownCommerceProfile
      ? RELAY_COMMERCE_PROFILE_VERSION
      : undefined,
    scannedAt,
  }
}

export function createRelaySettingsEntryFromScan(
  scan: RelayScanResult,
  existing?: RelaySettingsEntry,
  source: RelaySettingsSource = existing?.source ?? "manual"
): RelaySettingsEntry {
  const section: RelaySettingsSection = scan.capabilities.commerce
    ? "commerce"
    : "public"
  const usesCanonicalDefaults = source === "default"
  const readEnabled = usesCanonicalDefaults
    ? true
    : (existing?.readEnabled ?? scan.reachable)
  const writeEnabled = usesCanonicalDefaults
    ? true
    : (existing?.writeEnabled ??
      (scan.reachable &&
        scan.capabilities.commerce &&
        !scan.warnings.unreachable))

  return {
    url: scan.url,
    readEnabled,
    writeEnabled,
    section,
    commercePriority:
      section === "commerce" ? existing?.commercePriority : undefined,
    capabilities: scan.capabilities,
    warnings: scan.warnings,
    observations: scan.observations,
    commerceProfileVersion: scan.commerceProfileVersion,
    source,
    scannedAt: scan.scannedAt,
    relayName: scan.relayName,
    relayIconUrl: scan.relayIconUrl,
  }
}

export function createUnreachableRelaySettingsEntry(
  relayUrl: string,
  source: RelaySettingsSource = "manual",
  scannedAt = now(),
  existing?: RelaySettingsEntry
): RelaySettingsEntry {
  const preservePreference = !!existing && existing.source !== "default"
  const usesCanonicalDefaults = source === "default"
  const baseCapabilities = preservePreference
    ? normalizeRelayCapabilities(existing?.capabilities)
    : {
        ...EMPTY_CAPABILITIES,
      }
  return {
    url: normalizeRelayUrl(relayUrl),
    readEnabled: usesCanonicalDefaults
      ? true
      : preservePreference
        ? (existing?.readEnabled ?? false)
        : false,
    writeEnabled: usesCanonicalDefaults
      ? true
      : preservePreference
        ? (existing?.writeEnabled ?? false)
        : false,
    section: "public",
    commercePriority: preservePreference
      ? existing?.commercePriority
      : undefined,
    capabilities: {
      ...baseCapabilities,
      commerce: false,
      listings: false,
    },
    warnings: {
      ...EMPTY_WARNINGS,
      staleRelayInfo: true,
      unreachable: true,
    },
    observations: preservePreference
      ? normalizeRelayCapabilityObservations(existing?.observations)
      : undefined,
    commerceProfileVersion: undefined,
    source,
    scannedAt,
    relayName: existing?.relayName,
    relayIconUrl: existing?.relayIconUrl,
  }
}

export function createRelaySettingsFromPreferences(
  preferences: readonly RelayPreference[],
  source: RelaySettingsSource = "published"
): RelaySettingsState {
  return mergeRelayPreferencesIntoSettings(
    {
      version: RELAY_SETTINGS_STORAGE_VERSION,
      entries: [],
      updatedAt: now(),
    },
    preferences,
    source
  )
}

export function getRelaySettingsStorageKey(scope?: string | null): string {
  const normalizedScope = scope?.trim()
  return normalizedScope
    ? `${RELAY_SETTINGS_STORAGE_KEY}:${normalizedScope}`
    : `${RELAY_SETTINGS_STORAGE_KEY}:default`
}

export function isAccountRelaySettingsScope(scope?: string | null): boolean {
  return scope?.trim().startsWith("account:") === true
}

export function normalizeRelaySettingsState(
  state: RelaySettingsState
): RelaySettingsState {
  const entriesByUrl = new Map<string, RelaySettingsEntry>()

  for (const entry of state.entries) {
    const result = tryNormalizeRelayUrl(entry.url)
    if (!result.ok) continue
    const capabilities = normalizeRelayCapabilities(entry.capabilities)
    const warnings = normalizeRelayWarnings(entry.warnings)
    const observations = normalizeRelayCapabilityObservations(
      entry.observations
    )
    const section: RelaySettingsSection =
      capabilities.commerce && !warnings.unreachable ? "commerce" : "public"

    const normalizedEntry: RelaySettingsEntry = {
      ...entry,
      url: result.url,
      readEnabled: entry.source === "default" ? true : entry.readEnabled,
      writeEnabled: entry.source === "default" ? true : entry.writeEnabled,
      capabilities,
      warnings,
      observations,
      commerceProfileVersion: capabilities.commerce
        ? (entry.commerceProfileVersion ?? RELAY_COMMERCE_PROFILE_VERSION)
        : undefined,
      relayName:
        typeof entry.relayName === "string" && entry.relayName.trim()
          ? entry.relayName.trim()
          : undefined,
      relayIconUrl: normalizePublicMediaUrl(entry.relayIconUrl) ?? undefined,
      section,
    }
    entriesByUrl.set(result.url, normalizedEntry)
  }

  const entries = Array.from(entriesByUrl.values())
  const commerceEntries = sortByCommercePriority(
    entries.filter((entry) => entry.section === "commerce")
  )
  const priorityByUrl = new Map(
    commerceEntries.map((entry, index) => [entry.url, index])
  )

  return {
    version: RELAY_SETTINGS_STORAGE_VERSION,
    updatedAt: state.updatedAt || now(),
    entries: entries.map((entry) =>
      entry.section === "commerce"
        ? { ...entry, commercePriority: priorityByUrl.get(entry.url) ?? 0 }
        : {
            ...entry,
            commercePriority: entry.warnings.unreachable
              ? entry.commercePriority
              : undefined,
          }
    ),
  }
}

export function upsertRelaySettingsEntry(
  state: RelaySettingsState,
  entry: RelaySettingsEntry
): RelaySettingsState {
  const existing = state.entries.find((item) => item.url === entry.url)
  const nextEntry =
    entry.section === "commerce" && existing?.commercePriority !== undefined
      ? { ...entry, commercePriority: existing.commercePriority }
      : entry

  return normalizeRelaySettingsState({
    ...state,
    entries: [
      ...state.entries.filter((item) => item.url !== nextEntry.url),
      nextEntry,
    ],
  })
}

export function removeRelaySettingsEntry(
  state: RelaySettingsState,
  relayUrl: string
): RelaySettingsState {
  const normalizedUrl = normalizeRelayUrl(relayUrl)
  return normalizeRelaySettingsState({
    ...state,
    entries: state.entries.filter((entry) => entry.url !== normalizedUrl),
  })
}

export function updateRelaySettingsEntry(
  state: RelaySettingsState,
  relayUrl: string,
  updates: Partial<
    Pick<RelaySettingsEntry, "readEnabled" | "writeEnabled" | "source">
  >
): RelaySettingsState {
  const normalizedUrl = normalizeRelayUrl(relayUrl)
  return normalizeRelaySettingsState({
    ...state,
    entries: state.entries.map((entry) =>
      entry.url === normalizedUrl ? { ...entry, ...updates } : entry
    ),
  })
}

export function reorderCommerceRelay(
  state: RelaySettingsState,
  sourceUrl: string,
  targetUrl: string
): RelaySettingsState {
  const normalizedSource = normalizeRelayUrl(sourceUrl)
  const normalizedTarget = normalizeRelayUrl(targetUrl)
  if (normalizedSource === normalizedTarget) return state

  const commerceEntries = sortByCommercePriority(
    state.entries.filter((entry) => entry.section === "commerce")
  )
  const sourceIndex = commerceEntries.findIndex(
    (entry) => entry.url === normalizedSource
  )
  const targetIndex = commerceEntries.findIndex(
    (entry) => entry.url === normalizedTarget
  )
  if (sourceIndex < 0 || targetIndex < 0) return state

  const [moved] = commerceEntries.splice(sourceIndex, 1)
  if (!moved) return state
  commerceEntries.splice(targetIndex, 0, moved)

  const priorityByUrl = new Map(
    commerceEntries.map((entry, index) => [entry.url, index])
  )

  return normalizeRelaySettingsState({
    ...state,
    entries: state.entries.map((entry) =>
      entry.section === "commerce"
        ? {
            ...entry,
            commercePriority: priorityByUrl.get(entry.url) ?? 0,
            source: "manual" as const,
          }
        : entry
    ),
  })
}

export function getPublishableRelaySettingsEntries(
  entries: readonly RelaySettingsEntry[]
): RelaySettingsEntry[] {
  return entries.filter(
    (entry) =>
      entry.source !== "default" && (entry.readEnabled || entry.writeEnabled)
  )
}

export function includeDefaultRelaySettingsEntries(
  state: RelaySettingsState
): RelaySettingsState {
  return normalizeUserManagedRelaySettingsState(state)
}

export function mergeRelayPreferencesIntoSettings(
  state: RelaySettingsState,
  preferences: readonly RelayPreference[],
  source: RelaySettingsSource = "signer"
): RelaySettingsState {
  let next = state

  for (const preference of preferences) {
    const normalizedUrl = normalizeRelayUrl(preference.url)
    const existing = next.entries.find((entry) => entry.url === normalizedUrl)
    const capabilities = existing?.capabilities
      ? normalizeRelayCapabilities(existing.capabilities)
      : {
          ...EMPTY_CAPABILITIES,
        }
    const warnings = existing?.warnings
      ? normalizeRelayWarnings(existing.warnings)
      : {
          ...EMPTY_WARNINGS,
          staleRelayInfo: true,
        }
    const section: RelaySettingsSection = capabilities.commerce
      ? "commerce"
      : "public"
    const preserveLocalControls = existing?.source === "manual"
    const preferPublishedControls =
      source === "published" && !preserveLocalControls
    const entry: RelaySettingsEntry = {
      url: normalizedUrl,
      readEnabled: preferPublishedControls
        ? preference.readEnabled
        : (existing?.readEnabled ?? preference.readEnabled),
      writeEnabled: preferPublishedControls
        ? preference.writeEnabled
        : (existing?.writeEnabled ?? preference.writeEnabled),
      section,
      commercePriority:
        section === "commerce" && existing?.commercePriority !== undefined
          ? existing.commercePriority
          : undefined,
      capabilities,
      warnings,
      observations: existing?.observations
        ? normalizeRelayCapabilityObservations(existing.observations)
        : undefined,
      commerceProfileVersion:
        capabilities.commerce && existing?.commerceProfileVersion
          ? existing.commerceProfileVersion
          : undefined,
      source: preserveLocalControls ? existing.source : source,
      scannedAt: existing?.scannedAt,
      relayName: existing?.relayName,
      relayIconUrl: existing?.relayIconUrl,
    }
    next = upsertRelaySettingsEntry(next, entry)
  }

  return next
}
