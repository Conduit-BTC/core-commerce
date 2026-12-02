import {
  DEFAULT_THEME_BRAND,
  DEFAULT_THEME_TOGGLE_CYCLE,
  NAMED_THEMES,
  SYSTEM_THEME_QUERY,
  THEME_ATTRIBUTE,
  THEME_COLOR_PROPERTY,
  type ThemeId,
  type ThemePreference,
  type ThemeStorageKeys,
} from "./definitions"

export {
  DEFAULT_THEME_BRAND,
  DEFAULT_THEME_TOGGLE_CYCLE,
  NAMED_THEMES,
  SYSTEM_THEME_QUERY,
  THEME_ATTRIBUTE,
  THEME_COLOR_PROPERTY,
  getThemeLabel,
} from "./definitions"
export type {
  ThemeBrand,
  ThemeColorScheme,
  ThemeId,
  ThemePreference,
  ThemeStorageKeys,
} from "./definitions"

export type ThemeSnapshot = Readonly<{
  preference: ThemePreference
  resolvedTheme: ThemeId
}>

export interface ThemeStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

const SERVER_THEME_SNAPSHOT: ThemeSnapshot = {
  preference: "system",
  resolvedTheme: "night-market",
}

function isThemeId(value: unknown): value is ThemeId {
  return NAMED_THEMES.some((theme) => theme.id === value)
}

function getThemeDefinition(themeId: ThemeId) {
  return NAMED_THEMES.find((theme) => theme.id === themeId)!
}

export function parseThemePreference(value: unknown): ThemePreference {
  if (value === "system" || isThemeId(value)) return value
  return "system"
}

export function resolveThemePreference(
  preference: ThemePreference,
  systemPrefersDark: boolean
): ThemeId {
  if (preference !== "system") return preference
  return systemPrefersDark ? "night-market" : "day-market"
}

export function getNextThemePreferenceInCycle(
  currentPreference: ThemePreference,
  cycle: readonly ThemePreference[] = DEFAULT_THEME_TOGGLE_CYCLE
): ThemePreference {
  if (cycle.length === 0) return currentPreference

  const currentIndex = cycle.indexOf(currentPreference)
  const nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % cycle.length
  return cycle[nextIndex]!
}

/**
 * The saved choice: under keys.storageKey, or else under the first of
 * keys.previousStorageKeys that holds anything (an earlier build's key). A
 * choice found under a previous key is saved under keys.storageKey, so it is
 * read from there afterwards.
 */
export function readThemePreference(
  storage: ThemeStorage | null | undefined,
  keys: ThemeStorageKeys = DEFAULT_THEME_BRAND
): ThemePreference {
  if (!storage) return "system"

  try {
    const current = storage.getItem(keys.storageKey)
    if (current !== null) return parseThemePreference(current)
    for (const previousKey of keys.previousStorageKeys) {
      const previous = storage.getItem(previousKey)
      if (previous === null) continue
      const preference = parseThemePreference(previous)
      if (preference === previous)
        persistThemePreference(storage, preference, keys)
      return preference
    }
    return "system"
  } catch {
    return "system"
  }
}

export function persistThemePreference(
  storage: ThemeStorage | null | undefined,
  preference: ThemePreference,
  keys: Pick<ThemeStorageKeys, "storageKey"> = DEFAULT_THEME_BRAND
): boolean {
  if (!storage) return false

  try {
    storage.setItem(keys.storageKey, preference)
    return true
  } catch {
    return false
  }
}

export function applyThemeToDocument(
  targetDocument: Document,
  themeId: ThemeId,
  readComputedStyle: (element: Element) => CSSStyleDeclaration
): void {
  const theme = getThemeDefinition(themeId)
  const root = targetDocument.documentElement

  root.setAttribute(THEME_ATTRIBUTE, theme.id)
  root.style.colorScheme = theme.colorScheme

  const themeColor = readComputedStyle(root)
    .getPropertyValue(THEME_COLOR_PROPERTY)
    .trim()
  if (!themeColor) return

  let themeColorMeta = targetDocument.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"]'
  )
  if (!themeColorMeta) {
    themeColorMeta = targetDocument.createElement("meta")
    themeColorMeta.setAttribute("name", "theme-color")
    targetDocument.head.appendChild(themeColorMeta)
  }
  themeColorMeta.setAttribute("content", themeColor)
}

type ThemeListener = () => void

const themeListeners = new Set<ThemeListener>()
let browserThemeSnapshot = SERVER_THEME_SNAPSHOT
let browserThemeInitialized = false
let browserStorage: Storage | null = null
let browserSystemPreference: MediaQueryList | null = null
let browserStorageKeys: ThemeStorageKeys = DEFAULT_THEME_BRAND

function getBrowserStorage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function getSystemPrefersDark(): boolean {
  return browserSystemPreference?.matches ?? true
}

function notifyThemeListeners(): void {
  themeListeners.forEach((listener) => listener())
}

function applyBrowserTheme(themeId: ThemeId): void {
  applyThemeToDocument(document, themeId, window.getComputedStyle.bind(window))
}

function updateBrowserPreference(preference: ThemePreference): void {
  const nextSnapshot: ThemeSnapshot = {
    preference,
    resolvedTheme: resolveThemePreference(preference, getSystemPrefersDark()),
  }
  const changed =
    nextSnapshot.preference !== browserThemeSnapshot.preference ||
    nextSnapshot.resolvedTheme !== browserThemeSnapshot.resolvedTheme

  browserThemeSnapshot = nextSnapshot
  applyBrowserTheme(nextSnapshot.resolvedTheme)
  if (changed) notifyThemeListeners()
}

function handleSystemPreferenceChange(): void {
  if (browserThemeSnapshot.preference === "system") {
    updateBrowserPreference("system")
  }
}

function handleStorageChange(event: StorageEvent): void {
  if (event.storageArea && event.storageArea !== browserStorage) return
  if (event.key !== browserStorageKeys.storageKey && event.key !== null) return
  updateBrowserPreference(parseThemePreference(event.newValue))
}

function createSystemPreferenceQuery(): MediaQueryList | null {
  try {
    return window.matchMedia(SYSTEM_THEME_QUERY)
  } catch {
    return null
  }
}

/**
 * Starts following the saved choice and the device setting. `keys` is the
 * app's brand theme (its storage key and earlier keys); the first call
 * decides them.
 */
export function initializeTheme(
  keys: ThemeStorageKeys = DEFAULT_THEME_BRAND
): void {
  if (
    browserThemeInitialized ||
    typeof window === "undefined" ||
    typeof document === "undefined"
  ) {
    return
  }

  browserThemeInitialized = true
  browserStorageKeys = {
    storageKey: keys.storageKey,
    previousStorageKeys: [...keys.previousStorageKeys],
  }
  browserStorage = getBrowserStorage()
  browserSystemPreference = createSystemPreferenceQuery()
  updateBrowserPreference(
    readThemePreference(browserStorage, browserStorageKeys)
  )
  browserSystemPreference?.addEventListener(
    "change",
    handleSystemPreferenceChange
  )
  window.addEventListener("storage", handleStorageChange)
}

export function setThemePreference(preference: ThemePreference): void {
  initializeTheme()
  if (!browserThemeInitialized) return

  const parsedPreference = parseThemePreference(preference)
  persistThemePreference(browserStorage, parsedPreference, browserStorageKeys)
  updateBrowserPreference(parsedPreference)
}

export function getThemeSnapshot(): ThemeSnapshot {
  return browserThemeSnapshot
}

export function subscribeToTheme(listener: () => void): () => void {
  initializeTheme()
  if (!browserThemeInitialized) return () => undefined

  themeListeners.add(listener)
  return () => themeListeners.delete(listener)
}

export function getServerThemeSnapshot(): ThemeSnapshot {
  return SERVER_THEME_SNAPSHOT
}
