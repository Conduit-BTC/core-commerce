/**
 * Known issues batch 13 (item 5): `configureConduitApp` printed the relay map
 * to the browser console in every build, production included. It now prints
 * only when the app asks (`printRelayMap`); the templates pass
 * `import.meta.env.DEV`, so the dev server prints it and a built app does not.
 */
import { afterEach, expect, spyOn, test } from "bun:test"
import {
  config,
  configureConduitApp,
  type ConduitAppEnv,
} from "../packages/core/src/config"

const originalConfig = { ...config }
const env: ConduitAppEnv = {
  mode: "",
  e2eRelayUrl: "",
  e2ePublicZapReceiptHints: "",
  relayUrl: "",
  defaultRelayUrl: "wss://relay.shop.example",
  secondInboxRelayUrl: "",
  defaultRelays: "",
  appWriteRelayUrls: "",
  publicRelayUrls: "",
  commerceRelayUrls: "",
  cacheApiUrl: "",
  lightningNetwork: "",
  deploymentProfile: "",
  dmCompatibilityOrderRouting: "",
  nip89RelayHint: "",
  nip89MarketPubkey: "",
  nip89MerchantPubkey: "",
  nip89MarketDTag: "",
  nip89MerchantDTag: "",
  checkoutPricingPolicy: "",
  runtimeHostname: null,
}
const browser = globalThis as { window?: unknown }

afterEach(() => {
  Object.assign(config, originalConfig)
  delete browser.window
})

test.each([
  ["a built app", false, 0],
  ["an app that does not say", undefined, 0],
  ["the dev server", true, 1],
] as const)("the relay map printed by %s", (_name, printRelayMap, printed) => {
  browser.window = {}
  const log = spyOn(console, "log").mockImplementation(() => {})
  try {
    configureConduitApp({ ...env, printRelayMap })
    expect(
      log.mock.calls.filter(([text]) => String(text).startsWith("RELAY MAP"))
    ).toHaveLength(printed)
  } finally {
    log.mockRestore()
  }
})
