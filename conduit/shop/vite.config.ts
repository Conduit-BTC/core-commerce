import { defaultClientConditions, defineConfig } from "vite"
import react from "@vitejs/plugin-react-swc"
import { TanStackRouterVite } from "@tanstack/router-plugin/vite"
import { resolve } from "path"
import { fileURLToPath } from "node:url"
import { createConduitBuildContract } from "../../scripts/vite/build_info.ts"
import { createRepositoryContributorsPlugin } from "../../scripts/vite/repository_contributors.ts"
import { createThemeBootstrapPlugin } from "../../scripts/vite/theme_bootstrap.ts"
import { createAboutMetadataPlugin } from "../../scripts/vite/about_metadata.ts"

const appDir = fileURLToPath(new URL(".", import.meta.url))
const buildContract = createConduitBuildContract(appDir)

export default defineConfig(({ command }) => ({
  define: buildContract.define,
  plugins: [
    createThemeBootstrapPlugin(),
    TanStackRouterVite({ autoCodeSplitting: true }),
    react(),
    createRepositoryContributorsPlugin(),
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
    // A build consumes @conduit/core as the built package (packages/core/dist,
    // through the "conduit-built" condition in its exports map), the way an
    // app outside this repository would. The dev server reads its source.
    conditions:
      command === "build"
        ? ["conduit-built", ...defaultClientConditions]
        : [...defaultClientConditions],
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
