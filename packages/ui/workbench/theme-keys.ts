// The workbench's theme storage: the neutral key, reading the key it used
// before the brand settings once, so a saved choice survives the upgrade.
// Plain data, so the Vite config can import it too.
export const WORKBENCH_THEME_KEYS = {
  storageKey: "theme-preference",
  previousStorageKeys: ["conduit:theme-preference"],
} as const
