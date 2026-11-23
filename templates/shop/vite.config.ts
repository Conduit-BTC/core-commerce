import { defineConfig, loadEnv, type Plugin } from "vite"
import react from "@vitejs/plugin-react-swc"
import { TanStackRouterVite } from "@tanstack/router-plugin/vite"
import { createThemeBootstrapScript } from "./src/ui/theme/definitions.ts"

// The default relay is required: buyers and merchants reach each other
// through it. Read from .env (see .env.example) or the process environment.
function requireDefaultRelay(mode: string): void {
  const relay = loadEnv(mode, process.cwd(), "VITE_").VITE_DEFAULT_RELAY_URL
  if (!relay?.trim().startsWith("wss://")) {
    throw new Error(
      "VITE_DEFAULT_RELAY_URL is not set. Copy .env.example to .env and set it to one relay URL (wss://...)."
    )
  }
}

// Sets the saved colour theme before the page paints, so it does not flash.
function themeBootstrap(): Plugin {
  return {
    name: "shop-theme-bootstrap",
    transformIndexHtml: {
      order: "pre",
      handler: () => [
        {
          tag: "script",
          attrs: { "data-conduit-theme-bootstrap": "true" },
          children: createThemeBootstrapScript(),
          injectTo: "head-prepend",
        },
      ],
    },
  }
}

// The About page lists the contributors of the Conduit repository. A shop
// has no such list, so the page shows its "unavailable" state.
function noContributors(): Plugin {
  const id = "virtual:conduit-repository-contributors"
  return {
    name: "shop-no-contributors",
    resolveId: (source) => (source === id ? `\0${id}` : null),
    load: (source) =>
      source === `\0${id}`
        ? 'export const repositoryContributorSnapshot = { status: "unavailable", methodology: "merged-pr-activity-v1", generatedAt: null, sourceRevision: null, contributors: [] }'
        : null,
  }
}

export default defineConfig(({ mode }) => {
  requireDefaultRelay(mode)
  return {
    plugins: [
      themeBootstrap(),
      TanStackRouterVite({ autoCodeSplitting: true }),
      react(),
      noContributors(),
    ],
    resolve: { dedupe: ["react", "react-dom"] },
    server: { port: 3000, host: true },
  }
})
