export const THEME_ATTRIBUTE = "data-theme"
export const THEME_COLOR_PROPERTY = "--theme-color"
export const SYSTEM_THEME_QUERY = "(prefers-color-scheme: dark)"

/** Where an app keeps the visitor's theme choice, and what it calls the themes. */
export interface ThemeBrand {
  /** The localStorage key that holds the visitor's choice. */
  storageKey: string
  /**
   * Keys an earlier build of the app kept the choice under. While storageKey
   * holds nothing, the first of these that holds a choice is read, and the
   * choice is saved under storageKey (so it is read from there afterwards).
   */
  previousStorageKeys: readonly string[]
  /** The names shown for the dark and the light theme. */
  darkLabel: string
  lightLabel: string
}

export const DEFAULT_THEME_BRAND: ThemeBrand = {
  storageKey: "theme-preference",
  previousStorageKeys: [],
  darkLabel: "Dark",
  lightLabel: "Light",
}

/** The storage part of a ThemeBrand: what the bootstrap script and the runtime read. */
export type ThemeStorageKeys = Pick<
  ThemeBrand,
  "storageKey" | "previousStorageKeys"
>

// The theme ids are the data-theme values the stylesheets select on and the
// values kept in storage; the brand names the themes, it does not rename them.
export const NAMED_THEMES = [
  {
    id: "night-market",
    colorScheme: "dark",
  },
  {
    id: "day-market",
    colorScheme: "light",
  },
] as const

export type ThemeId = (typeof NAMED_THEMES)[number]["id"]
export type ThemeColorScheme = (typeof NAMED_THEMES)[number]["colorScheme"]
export type ThemePreference = "system" | ThemeId

export const DEFAULT_THEME_TOGGLE_CYCLE = [
  "system",
  "day-market",
  "night-market",
] as const satisfies readonly ThemePreference[]

/** The name a brand gives a theme. */
export function getThemeLabel(
  themeId: ThemeId,
  brand: Pick<ThemeBrand, "darkLabel" | "lightLabel">
): string {
  return themeId === "night-market" ? brand.darkLabel : brand.lightLabel
}

export function createThemeBootstrapScript(
  keys: ThemeStorageKeys = DEFAULT_THEME_BRAND
): string {
  const nightTheme = NAMED_THEMES.find((theme) => theme.id === "night-market")!
  const dayTheme = NAMED_THEMES.find((theme) => theme.id === "day-market")!
  const supportedPreferences = [
    "system",
    ...NAMED_THEMES.map((theme) => theme.id),
  ]
  const themeColorSchemes = Object.fromEntries(
    NAMED_THEMES.map((theme) => [theme.id, theme.colorScheme])
  )
  // The same order the runtime reads them in (readThemePreference): the
  // first key that holds anything decides.
  const storageKeys = [keys.storageKey, ...keys.previousStorageKeys]

  return `(() => {
  const root = document.documentElement;
  let preference = "system";
  try {
    for (const key of ${JSON.stringify(storageKeys)}) {
      const storedPreference = window.localStorage.getItem(key);
      if (storedPreference === null) continue;
      if (${JSON.stringify(supportedPreferences)}.includes(storedPreference)) {
        preference = storedPreference;
      }
      break;
    }
  } catch {}

  let systemPrefersDark = true;
  try {
    systemPrefersDark = window.matchMedia(${JSON.stringify(SYSTEM_THEME_QUERY)}).matches;
  } catch {}

  const theme = preference === "system"
    ? (systemPrefersDark ? ${JSON.stringify(nightTheme.id)} : ${JSON.stringify(dayTheme.id)})
    : preference;
  root.setAttribute(${JSON.stringify(THEME_ATTRIBUTE)}, theme);
  root.style.colorScheme = ${JSON.stringify(themeColorSchemes)}[theme] ?? ${JSON.stringify(nightTheme.colorScheme)};
})();`
}
