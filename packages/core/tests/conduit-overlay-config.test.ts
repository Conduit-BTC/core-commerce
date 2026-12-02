/**
 * Config phase C2: core names no relay, host, endpoint or key of Conduit's.
 * Conduit's relay registry, zap and pairing relays, the relays its earlier
 * deployments used, its media server, trust provider and NIP-89 handler
 * d-tags are in its overlay (conduit/shop/shop.config.ts,
 * conduit/sell/sell.config.ts). Resolved through them, Conduit's apps get
 * exactly the values core used to hold (the CANONICAL_* constants,
 * CLAVE_PUSH_RELAY, HISTORICAL_COMPATIBILITY_ORDER_RELAYS,
 * RETIRED_CONDUIT_RELAY_URL and the literals below, as of main 38131e52).
 * Core with only a default relay names none of them.
 */
import { afterEach, describe, expect, mock, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import {
  conduitAppConfigInput,
  config,
  defineConduitConfig,
  type AppRelayDefinition,
  type ConduitAppEnv,
  type ConduitConfig,
} from "../src/config"
import { isValidPersistedCompatibilityPlan } from "../src/engine/runtime/order-relay-delivery"
import { isApprovedCompatibilityOrderRelayPlan } from "../src/engine/messaging/private-message-routing"
import { buildBugReportUrl } from "../src/bug-report"
import { fetchCommonPricingRateQuote } from "../src/platform-web/rates/common-rate-provider"
import { fetchTrustedPricingRateQuote } from "../src/platform-web/rates/trusted-rate-provider"
import sellSettings, {
  network as sellNetwork,
  sellerApp,
} from "../../../conduit/sell/sell.config"
import conduitCuratedSellers from "../../../conduit/shop/src/data/market-merchants.json"

// conduit/shop/shop.config.ts imports the curated list through a module only
// the made app has (scripts/conduit/make_apps.ts).
mock.module("../../../conduit/shop/src/lib/marketMerchants", () => ({
  MARKET_MERCHANT_PUBKEYS: conduitCuratedSellers,
}))
const { default: shopSettings, network: shopNetwork } =
  await import("../../../conduit/shop/shop.config")

const repo = join(import.meta.dir, "../../..")
const original = { ...config }
afterEach(() => {
  Object.assign(config, original)
})

const emptyEnv: ConduitAppEnv = {
  mode: "",
  e2eRelayUrl: "",
  e2ePublicZapReceiptHints: "",
  relayUrl: "",
  defaultRelayUrl: "",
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

// The values core held before C2.
const CONDUIT = "wss://relay.conduit.market"
const BRAINSTORM_SEARCH = "wss://search.brainstorm.world"
const DITTO = "wss://relay.ditto.pub"
const CLAVE_PUSH = "wss://relay.powr.build"
const RETIRED = "wss://conduit-congee.fly.dev"
const CANONICAL_APP_RELAY_DEFINITIONS: AppRelayDefinition[] = [
  {
    url: CONDUIT,
    fallbackName: "Marketplace Relay",
    fallbackIconUrl: "/images/logo/logo-icon.svg",
    read: true,
    write: true,
    commerce: true,
    privateInbox: true,
    operator: "conduit",
    nip65Preset: "read_write",
    nip17Preset: true,
  },
  {
    url: BRAINSTORM_SEARCH,
    fallbackName: "Brainstorm Search",
    operator: "brainstorm",
    read: false,
    write: false,
    commerce: false,
    privateInbox: false,
    nip65Preset: null,
    nip17Preset: false,
    qualificationNote:
      "Search requires an observer or authentication. Automatic routing is pending qualification.",
  },
  {
    url: DITTO,
    fallbackName: "Ditto Relay",
    operator: "ditto",
    read: true,
    write: true,
    commerce: true,
    privateInbox: true,
    nip65Preset: "read_write",
    nip17Preset: true,
  },
]
const CANONICAL_ZAP_PUBLIC_RELAYS = [
  "wss://nos.lol",
  DITTO,
  "wss://relay.primal.net",
  "wss://relay.plebeian.market",
]
const NOSTR_CONNECT_RELAYS = [CLAVE_PUSH, CONDUIT, DITTO]
const HISTORICAL_COMPATIBILITY_ORDER_RELAYS = [CONDUIT, DITTO, RETIRED]
const MEDIA_FALLBACK_SERVER = "https://blossom.nostr.build"
const TRUST_SIGNALS_URL = "https://api.brainstorm.world/user/trustSignals"

const shopApp = (env: Partial<ConduitAppEnv> = {}) =>
  defineConduitConfig(
    conduitAppConfigInput({
      ...emptyEnv,
      settings: shopSettings,
      network: shopNetwork,
      ...env,
    })
  )
const sellApp = (env: Partial<ConduitAppEnv> = {}) =>
  defineConduitConfig(
    conduitAppConfigInput({
      ...emptyEnv,
      nip89MerchantDTag: sellerApp.nip89HandlerDTag ?? "",
      settings: sellSettings,
      network: sellNetwork,
      ...env,
    })
  )

describe("Conduit's apps resolve as before C2", () => {
  test("both apps' config files write the same relays", () => {
    expect(shopNetwork).toEqual(sellNetwork)
    expect(shopSettings.media).toEqual(sellSettings.media)
    expect(shopSettings.trust).toEqual(sellSettings.trust)
  })

  for (const [name, resolve] of [
    ["shop", shopApp],
    ["seller app", sellApp],
  ] as const) {
    test(`the ${name}: relay roles, zap and pairing relays`, () => {
      const resolved = resolve()
      const app = [CONDUIT, DITTO]
      // The registry, with the secondary relay now marked in it rather than
      // picked out by operator name in the relay settings panel.
      expect(resolved.appRelayDefinitions).toEqual(
        CANONICAL_APP_RELAY_DEFINITIONS.map((relay) =>
          relay.operator === "ditto" ? { ...relay, secondary: true } : relay
        )
      )
      expect(resolved.relayUrl).toBe(CONDUIT)
      expect(resolved.defaultRelays).toEqual(app)
      expect(resolved.appReadRelayUrls).toEqual(app)
      expect(resolved.appWriteRelayUrls).toEqual(app)
      expect(resolved.appCommerceRelayUrls).toEqual(app)
      expect(resolved.commerceRelayUrls).toEqual(app)
      expect(resolved.appBackplaneRelayUrls).toEqual([CONDUIT])
      expect(resolved.publicRelayUrls).toEqual(app)
      expect(resolved.corePublicFallbackRelayUrls).toEqual(app)
      expect(resolved.commerceDiscoveryRelayUrls).toEqual(app)
      expect(resolved.searchIndexRelayUrls).toEqual(app)
      expect(resolved.dmDeclarationDiscoveryRelayUrls).toEqual(app)
      expect(resolved.commerceDmFallbackRelayUrls).toEqual(app)
      expect(resolved.dmCompatibilityOrderRelayUrls).toEqual(app)
      expect(resolved.dmInboxDefaultRelayUrls).toEqual([CONDUIT])
      expect(resolved.zapRelayUrls).toEqual(CANONICAL_ZAP_PUBLIC_RELAYS)
      expect(resolved.pairingRelayUrls).toEqual(NOSTR_CONNECT_RELAYS)
      expect(resolved.historicalOrderRelayUrls).toEqual(
        HISTORICAL_COMPATIBILITY_ORDER_RELAYS
      )
      expect(resolved.retiredRelayUrls).toEqual([RETIRED])
      expect(resolved.nip89RelayHint).toBe(CONDUIT)
    })

    test(`the ${name}: media server, trust provider, NIP-89 tags, bug reports`, () => {
      const resolved = resolve()
      expect(resolved.media.fallbackServer).toBe(MEDIA_FALLBACK_SERVER)
      expect(resolved.trust.verifyUrl).toBe(TRUST_SIGNALS_URL)
      expect(resolved.nip89MarketDTag).toBe("conduit-market")
      expect(resolved.app.bugReportUrl).toBe(
        "https://github.com/Conduit-BTC/core-commerce/issues/new"
      )
      expect(resolved.pricing.rateSources).toEqual([
        "mempool",
        "coinbase",
        "kraken",
        "frankfurter",
        "exchange-rate-api",
        "floatrates",
        "ecb",
      ])
    })

    test(`the ${name}: the environment adds to Conduit's relays as before`, () => {
      // VITE_DEFAULT_RELAY_URL: a new default relay and one more read relay.
      const custom = resolve({ defaultRelayUrl: "relay.example.com/" })
      expect(custom.dmInboxDefaultRelayUrls).toEqual([
        "wss://relay.example.com",
      ])
      expect(custom.corePublicFallbackRelayUrls).toEqual([
        CONDUIT,
        DITTO,
        "wss://relay.example.com",
      ])
      expect(custom.appRelayDefinitions).toEqual(resolve().appRelayDefinitions)
      expect(custom.pairingRelayUrls).toEqual(NOSTR_CONNECT_RELAYS)
      // The retired relay is dropped wherever it is named.
      expect(resolve({ defaultRelayUrl: RETIRED })).toEqual(resolve())
      expect(
        resolve({ defaultRelays: `${RETIRED},wss://relay.example.com` })
          .defaultRelays
      ).toEqual([CONDUIT, DITTO, "wss://relay.example.com"])
      // E2E isolation: everything, pairing included, on the local relay; the
      // public zap rehearsal names Conduit's zap relays.
      const isolated = resolve({
        mode: "mock",
        e2eRelayUrl: "ws://127.0.0.1:7791",
      })
      expect(isolated.pairingRelayUrls).toEqual(["ws://127.0.0.1:7791"])
      expect(isolated.zapRelayUrls).toEqual(["ws://127.0.0.1:7791"])
      expect(
        resolve({
          mode: "mock",
          e2eRelayUrl: "ws://127.0.0.1:7791",
          e2ePublicZapReceiptHints: "true",
        }).zapRelayUrls
      ).toEqual(CANONICAL_ZAP_PUBLIC_RELAYS)
    })
  }

  test("the seller app's NIP-89 handler keeps its d-tag", () => {
    expect(sellApp().nip89MerchantDTag).toBe("conduit-merchant")
  })

  test("staged compatibility wraps on earlier relays still validate", () => {
    Object.assign(config, shopApp())
    // The current registry.
    expect(isValidPersistedCompatibilityPlan([CONDUIT, DITTO])).toBe(true)
    // An earlier deployment's: every relay historical, one of them Conduit's
    // own (current backplane or retired).
    expect(isApprovedCompatibilityOrderRelayPlan([RETIRED])).toBe(false)
    expect(isValidPersistedCompatibilityPlan([RETIRED])).toBe(true)
    expect(isValidPersistedCompatibilityPlan([DITTO, RETIRED])).toBe(true)
    expect(isValidPersistedCompatibilityPlan([CONDUIT, DITTO, RETIRED])).toBe(
      true
    )
    // Not historical, repeated, or too many.
    expect(
      isValidPersistedCompatibilityPlan([RETIRED, "wss://relay.example.com"])
    ).toBe(false)
    expect(isValidPersistedCompatibilityPlan([RETIRED, RETIRED])).toBe(false)
    expect(isValidPersistedCompatibilityPlan([])).toBe(false)
    // Without Conduit's history the retired relay is nobody's.
    const neutral = defineConduitConfig({
      network: { defaultRelay: "wss://relay.shop.example" },
    })
    Object.assign(config, neutral)
    expect(isValidPersistedCompatibilityPlan([RETIRED])).toBe(false)
    expect(isValidPersistedCompatibilityPlan([CONDUIT, DITTO, RETIRED])).toBe(
      false
    )
  })
})

// Conduit's relays, hosts, endpoints and keys.
const CONDUIT_VALUES = [
  /conduit\.market/i,
  /conduit\.cash/i,
  /conduit-congee/i,
  /relay\.ditto\.pub/,
  /brainstorm\.world/,
  /relay\.powr\.build/,
  /nos\.lol/,
  /relay\.primal\.net/,
  /relay\.plebeian\.market/,
  /blossom\.nostr\.build/,
  /Conduit-BTC/,
  /conduit-mono/,
  /conduit-merchant\b(?!-)/,
  /9d92077c5e35af76f7b1cd84738000b7bafb43d20b0a26c18fe29fa838d27146/,
]

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? sourceFiles(join(dir, entry.name))
      : /\.(ts|tsx)$/.test(entry.name)
        ? [join(dir, entry.name)]
        : []
  )
}

describe("core with only a default relay", () => {
  test("names no Conduit relay, host or key anywhere in the resolved config", () => {
    const resolved: ConduitConfig = defineConduitConfig({
      network: { defaultRelay: "wss://relay.shop.example" },
    })
    const text = JSON.stringify(resolved)
    for (const value of CONDUIT_VALUES) expect(text).not.toMatch(value)
    expect(text).not.toMatch(/conduit/i)
    // Every relay role is the default relay; no service is configured.
    expect(resolved.pairingRelayUrls).toEqual(["wss://relay.shop.example"])
    expect(resolved.zapRelayUrls).toEqual(["wss://relay.shop.example"])
    expect(resolved.historicalOrderRelayUrls).toEqual([])
    expect(resolved.retiredRelayUrls).toEqual([])
    expect(resolved.media.fallbackServer).toBeNull()
    expect(resolved.trust.verifyUrl).toBeNull()
    expect(resolved.app.bugReportUrl).toBeNull()
    expect(resolved.appRelayDefinitions.map((relay) => relay.url)).toEqual([
      "wss://relay.shop.example",
    ])
  })

  test("core and the component kit write none of them down", () => {
    const hits: string[] = []
    for (const root of ["packages/core/src", "packages/ui/src"])
      for (const file of sourceFiles(join(repo, root))) {
        const lines = readFileSync(file, "utf8").split("\n")
        lines.forEach((line, index) => {
          if (CONDUIT_VALUES.some((value) => value.test(line)))
            hits.push(`${relative(repo, file)}:${index + 1}: ${line.trim()}`)
        })
      }
    expect(hits).toEqual([])
  })

  test("pairing and the relay panel read the configured registry", () => {
    // Remote-signer pairing used Clave's push relay and the first two
    // canonical read relays whatever the app configured (also under E2E
    // isolation); the relay panel picked its "Secondary relay" by the
    // operator name "ditto" out of the canonical list.
    const auth = readFileSync(
      join(repo, "packages/core/src/react/AuthContext.tsx"),
      "utf8"
    )
    expect(auth).toContain("config.pairingRelayUrls")
    expect(auth).not.toMatch(/CLAVE_PUSH_RELAY|CANONICAL_/)
    const panel = readFileSync(
      join(repo, "packages/ui/src/components/RelaySettingsPanel.tsx"),
      "utf8"
    )
    expect(panel).toContain("config.appRelayDefinitions")
    expect(panel).toContain("definition?.secondary")
    expect(panel).not.toMatch(/"ditto"|CANONICAL_/)
  })

  test("bug reports open the configured page, else the source repository's", () => {
    const build = (sourceUrl: string): ConduitConfig["build"] => ({
      ...defineConduitConfig({
        network: { defaultRelay: "wss://relay.shop.example" },
      }).build,
      sourceUrl,
    })
    const report = (bugReportUrl: string | null, sourceUrl: string) => {
      Object.assign(
        config,
        defineConduitConfig({
          network: { defaultRelay: "wss://relay.shop.example" },
          app: { bugReportUrl },
        })
      )
      return buildBugReportUrl({
        app: "market",
        route: "/",
        buildInfo: build(sourceUrl),
      })
    }
    expect(report(null, "")).toBe("")
    expect(report(null, "https://github.com/you/shop")).toStartWith(
      "https://github.com/you/shop/issues/new?template=bug_report.yml"
    )
    expect(
      report("https://tracker.example/new", "https://github.com/you/shop")
    ).toStartWith("https://tracker.example/new?template=bug_report.yml")
  })

  test("the rate feeds ask only the configured sources", async () => {
    const asked: string[] = []
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input)
      asked.push(new URL(url).hostname)
      const body = url.includes("coinbase")
        ? { data: { amount: "100000.00", base: "BTC", currency: "USD" } }
        : url.includes("kraken")
          ? { error: [], result: { XXBTZUSD: { c: ["100000.0", "1"] } } }
          : {}
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    }) as typeof fetch
    const trusted = await fetchTrustedPricingRateQuote({
      fetchImpl,
      sources: ["coinbase"],
    })
    expect(trusted.source).toBe("coinbase")
    expect(asked).toEqual(["api.coinbase.com"])
    asked.length = 0
    const common = await fetchCommonPricingRateQuote({
      fetchImpl,
      sources: ["kraken"],
    })
    expect(common.source).toBe("kraken")
    expect(asked).toEqual(["api.kraken.com"])
  })

  test("settings that name a service are checked at start-up", () => {
    const network = { defaultRelay: "wss://relay.shop.example" }
    expect(() =>
      defineConduitConfig({
        network,
        media: { fallbackServer: "http://x.example" },
      })
    ).toThrow(/media\.fallbackServer must be a public https origin/)
    expect(() =>
      defineConduitConfig({ network, trust: { verifyUrl: "ftp://x.example" } })
    ).toThrow(/trust\.verifyUrl must be a public https URL/)
    expect(() =>
      defineConduitConfig({ network, app: { bugReportUrl: "not a url" } })
    ).toThrow(/app\.bugReportUrl must be an http\(s\) URL/)
    expect(() =>
      defineConduitConfig({
        network,
        pricing: { rateSources: ["mempool", "bitstamp" as "mempool"] },
      })
    ).toThrow(/pricing\.rateSources may only contain/)
    expect(() =>
      defineConduitConfig({ network, pricing: { rateSources: ["kraken"] } })
    ).toThrow(/must include a BTC\/USD source: one of "mempool", "coinbase"/)
    expect(
      defineConduitConfig({
        network,
        checkoutPricingPolicy: "invoice-historical-1pct-v1",
        pricing: { rateSources: ["ecb", "kraken"] },
      }).pricing.rateSources
    ).toEqual(["kraken", "ecb"])
    for (const pairingRelays of [
      [],
      ["ws://relay.example.com"],
      [
        "wss://a.example",
        "wss://b.example",
        "wss://c.example",
        "wss://d.example",
      ],
    ])
      expect(() =>
        defineConduitConfig({ network: { ...network, pairingRelays } })
      ).toThrow(/network\.pairingRelays must list one to three wss:\/\//)
    expect(() =>
      defineConduitConfig({
        network: { ...network, retiredRelays: ["ftp://x"] },
      })
    ).toThrow(/network\.retiredRelays\[0\] must be a relay URL/)
    // Devin's review of #94: a retired default relay would leave new private
    // inboxes with nowhere to go.
    expect(() =>
      defineConduitConfig({
        network: {
          defaultRelay: "wss://old.example",
          retiredRelays: ["wss://old.example"],
        },
      })
    ).toThrow(
      /network\.defaultRelay wss:\/\/old\.example is listed in network\.retiredRelays/
    )
    expect(() =>
      defineConduitConfig({
        network: {
          defaultRelay: "wss://new.example",
          secondInboxRelay: "wss://old.example",
          retiredRelays: ["wss://old.example"],
        },
      })
    ).toThrow(/network\.secondInboxRelay wss:\/\/old\.example is listed/)
  })
})
