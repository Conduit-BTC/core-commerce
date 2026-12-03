import { defineConfig, loadEnv, type Plugin } from "vite"
import react from "@vitejs/plugin-react-swc"
import { TanStackRouterVite } from "@tanstack/router-plugin/vite"
import { createThemeBootstrapScript } from "./src/ui/theme/definitions.ts"
import shopSettings, { brand, network } from "./shop.config.ts"

// The default relay is required: buyers and merchants reach each other
// through it. It is network.defaultRelay in shop.config.ts;
// VITE_DEFAULT_RELAY_URL (.env or the process environment) replaces it.
function requireDefaultRelay(mode: string): void {
  const relay =
    loadEnv(mode, process.cwd(), "VITE_").VITE_DEFAULT_RELAY_URL?.trim() ||
    network.defaultRelay?.trim()
  if (!relay?.startsWith("wss://")) {
    throw new Error(
      "No default relay: set network.defaultRelay in shop.config.ts (or VITE_DEFAULT_RELAY_URL in .env) to one relay URL (wss://...)."
    )
  }
}

// The same loopback rule core applies to VITE_E2E_RELAY_URL: ws:// on
// 127.0.0.1, localhost or [::1], any port or path.
function isLoopbackRelay(relay: string | undefined): boolean {
  try {
    const url = new URL(relay ?? "")
    return (
      url.protocol === "ws:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
    )
  } catch {
    return false
  }
}

// Mock mode is for testing: what it publishes (test listings, orders) must
// stay on a local relay, never reach the public default relay. Mock mode
// changes payments, not relay routing, so it requires VITE_E2E_RELAY_URL
// (the local relay that scripts/local-relay.ts runs) in .env.mock.local.
function requireLocalRelayInMockMode(mode: string): void {
  if (mode !== "mock") return
  const relay = loadEnv(mode, process.cwd(), "VITE_").VITE_E2E_RELAY_URL?.trim()
  if (!isLoopbackRelay(relay)) {
    throw new Error(
      "Mock mode needs a local relay so test data never reaches a public relay: run `bun scripts/local-relay.ts` and set VITE_E2E_RELAY_URL=ws://127.0.0.1:7777 in .env.mock.local."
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
          attrs: { "data-shop-theme-bootstrap": "true" },
          children: createThemeBootstrapScript(brand.theme),
          injectTo: "head-prepend",
        },
      ],
    },
  }
}

// The shop's one-line description in search results and social cards.
const SHOP_DESCRIPTION =
  "A Nostr storefront: signed listings from independent sellers, private orders and Lightning payments."

// The document title, description and social-card tags, from shop.config.ts:
// the store name (app.name) and, when it is set, the shop's public address
// (app.shopUrl) for the canonical URL, og:url and the card image.
function shopHead(): Plugin {
  const name = shopSettings.app?.name?.trim() || "My Shop"
  const shopUrl = shopSettings.app?.shopUrl?.trim().replace(/\/+$/, "") || ""
  const meta = (key: "name" | "property", id: string, content: string) => ({
    tag: "meta",
    attrs: { [key]: id, content },
    injectTo: "head" as const,
  })
  return {
    name: "shop-head",
    transformIndexHtml: () => [
      {
        tag: "title",
        // Vite escapes attribute values, not text.
        children: name
          .replaceAll("&", "&amp;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;"),
        injectTo: "head",
      },
      meta("name", "description", SHOP_DESCRIPTION),
      meta("name", "apple-mobile-web-app-title", name),
      meta("property", "og:type", "website"),
      meta("property", "og:site_name", name),
      meta("property", "og:title", name),
      meta("property", "og:description", SHOP_DESCRIPTION),
      meta("name", "twitter:card", "summary"),
      meta("name", "twitter:title", name),
      meta("name", "twitter:description", SHOP_DESCRIPTION),
      ...(shopUrl
        ? [
            meta("property", "og:url", `${shopUrl}/`),
            meta("property", "og:image", `${shopUrl}/pwa-512x512.png`),
            meta("name", "twitter:image", `${shopUrl}/pwa-512x512.png`),
            {
              tag: "link",
              attrs: { rel: "canonical", href: `${shopUrl}/` },
              injectTo: "head" as const,
            },
          ]
        : []),
    ],
  }
}

// The About page can list a repository's contributors. A shop has no such
// list, so the page shows its "unavailable" state.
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

// Vite restarts itself when a config file changes (shop.config.ts, this file):
// it closes the old server, then starts the new one. Under Bun (`bun --bun
// run dev`), once a browser tab has connected, the old server stops listening
// but never reports that it has closed, so the restart hangs and the shop
// stops answering until dev is restarted. Under Bun, this reports the close
// as soon as the server has stopped listening.
function finishRestartUnderBun(): Plugin {
  return {
    name: "shop-finish-restart-under-bun",
    configureServer(server) {
      const http = server.httpServer
      if (!process.versions.bun || !http || !("closeAllConnections" in http))
        return
      const close = http.close.bind(http)
      http.close = (callback) => {
        close()
        http.closeAllConnections()
        const closed = setInterval(() => {
          if (http.listening) return
          clearInterval(closed)
          callback?.()
        }, 50)
        return http
      }
    },
  }
}

// Under Bun, Vite's file watcher loses a file once something saves it by
// replacing it (writing a new file and renaming it over the old one), as
// many editors, coding assistants and `git switch` or `git stash` do: later
// saves of that file no longer reach the page. Checking the files every
// 100 ms instead does not have that problem. Under Node.js, Vite watches as
// usual.
const watchUnderBun = process.versions.bun
  ? { usePolling: true, interval: 100 }
  : undefined

export default defineConfig(({ mode }) => {
  requireDefaultRelay(mode)
  requireLocalRelayInMockMode(mode)
  return {
    plugins: [
      themeBootstrap(),
      shopHead(),
      TanStackRouterVite({ autoCodeSplitting: true }),
      react(),
      noContributors(),
      finishRestartUnderBun(),
    ],
    resolve: { dedupe: ["react", "react-dom"] },
    // This machine only; `bun run dev --host` opens it to the network.
    server: { port: 3000, watch: watchUnderBun },
  }
})
