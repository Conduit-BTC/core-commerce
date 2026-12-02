import type { Plugin } from "vite"
import {
  createThemeBootstrapScript,
  type ThemeStorageKeys,
} from "../../packages/ui/src/theme/definitions.ts"

/**
 * Sets the saved theme before the page paints. `keys` is the app's brand
 * theme (`brand.theme` in shop.config.ts / sell.config.ts), the same keys
 * src/main.tsx gives initializeTheme; left out, the kit's neutral key.
 */
export function createThemeBootstrapPlugin(keys?: ThemeStorageKeys): Plugin {
  return {
    name: "conduit-theme-bootstrap",
    transformIndexHtml: {
      order: "pre",
      handler() {
        return [
          {
            tag: "script",
            attrs: { "data-conduit-theme-bootstrap": "true" },
            children: createThemeBootstrapScript(keys),
            injectTo: "head-prepend",
          },
        ]
      },
    },
  }
}
