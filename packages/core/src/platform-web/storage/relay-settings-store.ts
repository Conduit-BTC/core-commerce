import {
  createEmptyRelaySettingsState,
  getRelaySettingsStorageKey,
  normalizeUserManagedRelaySettingsState,
  now,
  RELAY_SETTINGS_STORAGE_VERSION,
  type RelaySettingsEntry,
  type RelaySettingsState,
} from "../../protocol/network"
import { isRecord } from "../../protocol/kernel/replaceable-safety"

// Relay settings in localStorage, the scope they are read for, and the
// listeners told when they change.

let activeRelaySettingsScope: string | null = null
const relaySettingsListeners = new Set<(scope: string | null) => void>()
export function getActiveRelaySettingsScope(): string | null {
  return activeRelaySettingsScope
}

export function setActiveRelaySettingsScope(scope?: string | null): void {
  activeRelaySettingsScope = scope?.trim() || null
}

export function subscribeRelaySettingsChanges(
  listener: (scope: string | null) => void
): () => void {
  relaySettingsListeners.add(listener)
  return () => relaySettingsListeners.delete(listener)
}

function notifyRelaySettingsChanged(scope: string | null | undefined): void {
  const normalizedScope = scope?.trim() || null
  relaySettingsListeners.forEach((listener) => listener(normalizedScope))
}

export function loadRelaySettings(scope?: string | null): RelaySettingsState {
  // Only guest/default preferences are local settings. Signed-in membership
  // is reconstructed from validated Nostr evidence, never old scoped bytes.
  const normalizedScope = scope?.trim()
  if (
    normalizedScope &&
    normalizedScope !== "default" &&
    normalizedScope !== "market:guest"
  ) {
    return createEmptyRelaySettingsState()
  }
  if (typeof window === "undefined") return createEmptyRelaySettingsState()

  const key = getRelaySettingsStorageKey(scope)
  const raw = window.localStorage.getItem(key)
  if (!raw) return createEmptyRelaySettingsState()

  try {
    const parsed = JSON.parse(raw)
    if (!isRecord(parsed) || !Array.isArray(parsed.entries)) {
      return createEmptyRelaySettingsState()
    }

    return normalizeUserManagedRelaySettingsState({
      version: Number(parsed.version) || RELAY_SETTINGS_STORAGE_VERSION,
      updatedAt: Number(parsed.updatedAt) || now(),
      entries: parsed.entries.filter(
        isRecord
      ) as unknown as RelaySettingsEntry[],
    })
  } catch {
    return createEmptyRelaySettingsState()
  }
}

export function saveRelaySettings(
  state: RelaySettingsState,
  scope?: string | null
): RelaySettingsState {
  const normalized = normalizeUserManagedRelaySettingsState({
    ...state,
    updatedAt: now(),
  })

  const normalizedScope = scope?.trim()
  if (
    typeof window !== "undefined" &&
    (!normalizedScope ||
      normalizedScope === "default" ||
      normalizedScope === "market:guest")
  ) {
    window.localStorage.setItem(
      getRelaySettingsStorageKey(scope),
      JSON.stringify(normalized)
    )
  }

  notifyRelaySettingsChanged(scope)

  return normalized
}
