import { defineConfig } from "vite"
import react from "@vitejs/plugin-react-swc"
import { TanStackRouterVite } from "@tanstack/router-plugin/vite"
import { resolve } from "path"
import { fileURLToPath } from "node:url"
import { createConduitBuildContract } from "../../scripts/vite/build_info.ts"
import { coreResolveConditions } from "../../scripts/vite/core_conditions.ts"
import { createRepositoryContributorsPlugin } from "../../scripts/vite/repository_contributors.ts"
import { createThemeBootstrapPlugin } from "../../scripts/vite/theme_bootstrap.ts"
import { brand } from "./shop.config.ts"
import { createAboutMetadataPlugin } from "../../scripts/vite/about_metadata.ts"

const appDir = fileURLToPath(new URL(".", import.meta.url))
// The About page's source link names this repository; its contributor list
// credits conduit-mono, where the code was written before core-commerce.
const SOURCE_REPOSITORY = "Conduit-BTC/core-commerce"
const CONTRIBUTORS_REPOSITORY = "Conduit-BTC/conduit-mono"
const buildContract = createConduitBuildContract(appDir, {
  sourceUrl: `https://github.com/${SOURCE_REPOSITORY}`,
})

export default defineConfig(({ command }) => ({
  define: buildContract.define,
  plugins: [
    createThemeBootstrapPlugin(brand.theme),
    TanStackRouterVite({ autoCodeSplitting: true }),
    react(),
    createRepositoryContributorsPlugin(CONTRIBUTORS_REPOSITORY),
    buildContract.deploymentManifestPlugin,
    createAboutMetadataPlugin({
      homeTitle: "Conduit Market",
      homeDescription:
        "Browse decentralized storefronts, send orders over Nostr, and complete Bitcoin-native checkout flows on Conduit Market.",
      origin: "https://shop.conduit.market",
      aboutTitle: "About Conduit Shop | Open Nostr Commerce",
      aboutDescription:
        "Explore the open Nostr standards behind Conduit Shop, its source code, contributors, and current build information.",
    }),
  ],
  resolve: {
    // A build consumes @conduit-markets/core as built (packages/core/dist) and stops
    // when it is missing; the dev server reads its source.
    conditions: coreResolveConditions(command),
    dedupe: ["react", "react-dom"],
    alias: {
      "@": resolve(appDir, "./src"),
      react: resolve(appDir, "../../node_modules/react"),
      "react-dom": resolve(appDir, "../../node_modules/react-dom"),
      "react/jsx-runtime": resolve(
        appDir,
        "../../node_modules/react/jsx-runtime.js"
      ),
      "react/jsx-dev-runtime": resolve(
        appDir,
        "../../node_modules/react/jsx-dev-runtime.js"
      ),
    },
  },
  // This machine only; `vite --host` (`bun run dev --host`) opens it to
  // the network.
  server: {
    port: 3000,
  },
}))
