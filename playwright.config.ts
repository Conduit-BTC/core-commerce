import { defineConfig } from "@playwright/test"
export default defineConfig({
  testDir: "./tests/browser",
  testMatch: "**/*.pw.ts",
  workers: 1,
  retries: 0,
  use: {
    baseURL: "http://127.0.0.1:4318",
    browserName: "chromium",
    headless: true,
    serviceWorkers: "block",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: {
    command:
      "bun node_modules/vite/bin/vite.js --config tests/browser/vite.config.ts",
    url: "http://127.0.0.1:4318/public-feeds.html",
    reuseExistingServer: false,
    // Starts in well under a second locally; CI runners have twice taken over
    // the default 60 s. The output is kept so a slow start shows its cause.
    timeout: 180_000,
    stdout: "pipe",
    stderr: "pipe",
  },
  outputDir: "test-results/browser",
})
