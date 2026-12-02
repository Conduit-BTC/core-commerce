import { describe, expect, test } from "bun:test"
import {
  conduitAppConfigInput,
  config,
  configure,
  defineConduitConfig,
  isConduitConfigured,
  type ConduitAppEnv,
  type PricingRateSourceId,
} from "../src/config"
import {
  network as conduitNetwork,
  sellerApp as conduitSellerApp,
} from "../../../conduit/sell/sell.config"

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
// Conduit's apps: their environment and the relays their config file writes
// (conduit/sell/sell.config.ts, `network`).
const firstParty = (env: Partial<ConduitAppEnv> = {}) =>
  defineConduitConfig(
    conduitAppConfigInput({ ...emptyEnv, network: conduitNetwork, ...env })
  )
// Conduit's zap relays, from the same config file.
const CONDUIT_ZAP_RELAYS = [...(conduitNetwork.zapRelays ?? [])]
// Every built-in exchange-rate source: core's default.
const ALL_RATE_SOURCES: PricingRateSourceId[] = [
  "mempool",
  "coinbase",
  "kraken",
  "frankfurter",
  "exchange-rate-api",
  "floatrates",
  "ecb",
]
// The identity Conduit's apps write out (conduit/shop/shop.config.ts,
// conduit/sell/sell.config.ts); core's own defaults are neutral.
const conduitApp = {
  name: "Conduit",
  shopUrl: "https://shop.conduit.market",
  sellerAppUrl: "https://sell.conduit.market",
  clientTag: "conduit-market",
  previewHostPairs: [
    ["conduit-market-coo.pages.dev", "conduit-merchant-33n.pages.dev"],
  ],
  stagingHosts: [
    "conduit-market-signet.pages.dev",
    "conduit-merchant-signet.pages.dev",
  ],
} as const
const conduitEnv: Partial<ConduitAppEnv> = {
  nip89MerchantDTag: conduitSellerApp.nip89HandlerDTag ?? "",
  settings: { app: conduitApp },
}

describe("defineConduitConfig", () => {
  test("requires network.defaultRelay and names the setting", () => {
    for (const defaultRelay of [undefined, "", "   ", "ftp://relay.example"]) {
      expect(() =>
        defineConduitConfig({
          network: { defaultRelay: defaultRelay as unknown as string },
        })
      ).toThrow(/network\.defaultRelay is required/)
    }
    expect(() =>
      defineConduitConfig({} as Parameters<typeof defineConduitConfig>[0])
    ).toThrow(/VITE_DEFAULT_RELAY_URL/)
  })

  test("builds every relay role from the default relay alone", () => {
    const resolved = defineConduitConfig({
      network: { defaultRelay: "relay.shop.example/" },
    })
    const only = ["wss://relay.shop.example"]
    expect(resolved.relayUrl).toBe(only[0])
    expect(resolved.appRelayDefinitions).toEqual([
      {
        url: only[0],
        fallbackName: "Default relay",
        read: true,
        write: true,
        commerce: true,
        privateInbox: true,
        nip65Preset: "read_write",
        nip17Preset: true,
      },
    ])
    for (const key of [
      "defaultRelays",
      "appReadRelayUrls",
      "appCommerceRelayUrls",
      "appBackplaneRelayUrls",
      "appWriteRelayUrls",
      "commerceRelayUrls",
      "publicRelayUrls",
      "corePublicFallbackRelayUrls",
      "commerceDiscoveryRelayUrls",
      "searchIndexRelayUrls",
      "dmDeclarationDiscoveryRelayUrls",
      "commerceDmFallbackRelayUrls",
      "dmInboxDefaultRelayUrls",
      "dmCompatibilityOrderRelayUrls",
      "zapRelayUrls",
    ] as const) {
      expect(resolved[key]).toEqual(only)
    }
    expect(resolved.nip89RelayHint).toBe(only[0])
    expect(resolved.lightningNetwork).toBe("mainnet")
    expect(resolved.checkoutPricingPolicy).toBe("signed-v1")
    expect(resolved.dmCompatibilityOrderRoutingEnabled).toBe(false)
    expect(resolved.e2eRelayIsolationEnabled).toBe(false)
  })

  test("rejects an invalid relay in network.appRelays", () => {
    expect(() =>
      defineConduitConfig({
        network: {
          defaultRelay: "wss://relay.shop.example",
          appRelays: [
            {
              url: "not a url",
              fallbackName: "Broken",
              read: true,
              write: true,
              commerce: true,
              privateInbox: true,
              nip65Preset: "read_write",
              nip17Preset: true,
            },
          ],
        },
      })
    ).toThrow(/network\.appRelays/)
  })
})

describe("store settings", () => {
  const network = { defaultRelay: "wss://relay.shop.example" }
  const merchantA = "a".repeat(64)
  const merchantB = "0123456789abcdef".repeat(4)
  type StoreSettings = Pick<
    ReturnType<typeof defineConduitConfig>,
    | "app"
    | "catalog"
    | "checkout"
    | "tips"
    | "pricing"
    | "inventory"
    | "listing"
    | "shipping"
    | "browse"
    | "search"
    | "profile"
    | "messages"
  >
  const pickSettings = (
    resolved: ReturnType<typeof defineConduitConfig>
  ): StoreSettings => ({
    app: resolved.app,
    catalog: resolved.catalog,
    checkout: resolved.checkout,
    tips: resolved.tips,
    pricing: resolved.pricing,
    inventory: resolved.inventory,
    listing: resolved.listing,
    shipping: resolved.shipping,
    browse: resolved.browse,
    search: resolved.search,
    profile: resolved.profile,
    messages: resolved.messages,
  })
  const allCurrencies = [
    "SATS",
    "USD",
    "AUD",
    "BRL",
    "CAD",
    "CHF",
    "CNY",
    "CZK",
    "DKK",
    "EUR",
    "GBP",
    "HKD",
    "HUF",
    "IDR",
    "ILS",
    "INR",
    "ISK",
    "JPY",
    "KRW",
    "MXN",
    "MYR",
    "NOK",
    "NZD",
    "PHP",
    "PLN",
    "RON",
    "SEK",
    "SGD",
    "THB",
    "TRY",
    "ZAR",
  ]
  const lockedCountries = [
    "AF",
    "BY",
    "CU",
    "ER",
    "HT",
    "IR",
    "KP",
    "RU",
    "SD",
    "SS",
    "SY",
    "TM",
    "UA",
    "YE",
  ]
  const defaultPolicyGroups = {
    listing: {
      currencies: allCurrencies,
      defaultCurrency: "USD",
      tags: {
        min: 3,
        max: 24,
        maxLength: 40,
        recommended: { min: 5, max: 12 },
      },
      variations: { maxAxes: 3, maxCombinations: 64, maxValueLength: 40 },
    },
    shipping: {
      blockedCountries: lockedCountries,
      strictAddressCountries: ["US", "CA", "GB", "AU", "NZ"],
    },
    browse: { pageSizes: { products: 12, sellers: 12 } },
    search: {
      minRemoteQueryLength: 2,
      accountCandidateLimit: 20,
      profileResults: 5,
    },
    profile: {
      maxLengths: {
        name: 50,
        displayName: 100,
        about: 500,
        nip05: 100,
        lud16: 100,
      },
    },
    messages: { maxAttachmentBytes: 8_388_608 },
  }

  test("every setting has a neutral default", () => {
    const expected: StoreSettings = {
      app: {
        name: "My Shop",
        shopUrl: null,
        sellerAppUrl: null,
        clientTag: "my-shop",
        previewHostPairs: [],
        stagingHosts: [],
        bugReportUrl: null,
      },
      catalog: { defaultSource: "combined", curatedMerchantPubkeys: [] },
      checkout: {
        flows: ["pay_now", "order_first"],
        guest: { enabled: true, requirePhone: false },
        underpaymentTolerancePercent: 10,
        limits: { maxLines: 20, maxQuantityPerLine: 99 },
      },
      tips: {
        enabled: false,
        lightningAddress: null,
        recipientPubkey: null,
        message: "Supporting My Shop.",
        minSats: 100,
        presetsSats: [111, 1_111, 11_111],
      },
      pricing: { rateMaxAgeMs: 300_000, rateSources: ALL_RATE_SOURCES },
      inventory: { lowStockBuffer: 0, lowStockWarning: 5 },
      ...defaultPolicyGroups,
    }
    for (const resolved of [
      defineConduitConfig({ network }),
      defineConduitConfig({
        network,
        app: {},
        catalog: {},
        checkout: { guest: {} },
        tips: {},
        pricing: {},
        inventory: {},
        listing: { tags: { recommended: {} }, variations: {} },
        shipping: {},
        browse: { pageSizes: {} },
        search: {},
        profile: { maxLengths: {} },
        messages: {},
      }),
      firstParty(),
      firstParty({ settings: {} }),
    ]) {
      expect(pickSettings(resolved)).toEqual(expected)
    }
  })

  test("passes an app's settings through", () => {
    const settings = {
      app: { name: "  Corner Shop " },
      catalog: {
        defaultSource: "following",
        curatedMerchantPubkeys: [merchantA, merchantB, merchantA],
      },
      checkout: {
        flows: ["order_first", "order_first"],
        guest: { enabled: false, requirePhone: true },
        underpaymentTolerancePercent: 2.5,
        limits: { maxLines: 5, maxQuantityPerLine: 10 },
      },
      tips: { enabled: false, minSats: 500, presetsSats: [5_000, 500] },
      pricing: { rateMaxAgeMs: 60_000 },
      inventory: { lowStockBuffer: 3, lowStockWarning: 0 },
      listing: {
        currencies: ["EUR", "SATS"],
        tags: { min: 1, max: 8, maxLength: 20 },
        variations: { maxAxes: 2, maxCombinations: 16, maxValueLength: 12 },
      },
      shipping: {
        blockedCountries: [...lockedCountries, "FR"],
        strictAddressCountries: ["US"],
      },
      browse: { pageSizes: { products: 24, sellers: 6 } },
      search: {
        minRemoteQueryLength: 3,
        accountCandidateLimit: 10,
        profileResults: 3,
      },
      profile: { maxLengths: { about: 280 } },
      messages: { maxAttachmentBytes: 1_048_576 },
    } as const
    const expected: StoreSettings = {
      app: {
        name: "Corner Shop",
        shopUrl: null,
        sellerAppUrl: null,
        clientTag: "corner-shop",
        previewHostPairs: [],
        stagingHosts: [],
        bugReportUrl: null,
      },
      catalog: {
        defaultSource: "following",
        // Kept as given: order and repeats are the app's business.
        curatedMerchantPubkeys: [merchantA, merchantB, merchantA],
      },
      checkout: {
        flows: ["order_first"],
        guest: { enabled: false, requirePhone: true },
        underpaymentTolerancePercent: 2.5,
        limits: { maxLines: 5, maxQuantityPerLine: 10 },
      },
      tips: {
        enabled: false,
        lightningAddress: null,
        recipientPubkey: null,
        message: "Supporting Corner Shop.",
        minSats: 500,
        presetsSats: [5_000, 500],
      },
      pricing: { rateMaxAgeMs: 60_000, rateSources: ALL_RATE_SOURCES },
      inventory: { lowStockBuffer: 3, lowStockWarning: 0 },
      listing: {
        currencies: ["EUR", "SATS"],
        // USD is not offered: new listings start in the first currency.
        defaultCurrency: "EUR",
        // The suggested 5-12 moves inside the narrower 1-8.
        tags: {
          min: 1,
          max: 8,
          maxLength: 20,
          recommended: { min: 5, max: 8 },
        },
        variations: { maxAxes: 2, maxCombinations: 16, maxValueLength: 12 },
      },
      shipping: {
        blockedCountries: [...lockedCountries, "FR"],
        strictAddressCountries: ["US"],
      },
      browse: { pageSizes: { products: 24, sellers: 6 } },
      search: {
        minRemoteQueryLength: 3,
        accountCandidateLimit: 10,
        profileResults: 3,
      },
      profile: {
        maxLengths: {
          name: 50,
          displayName: 100,
          about: 280,
          nip05: 100,
          lud16: 100,
        },
      },
      messages: { maxAttachmentBytes: 1_048_576 },
    }
    const pick = pickSettings
    expect(pick(defineConduitConfig({ network, ...settings }))).toEqual(
      expected
    )
    // The first-party apps hand theirs over beside the environment.
    expect(pick(firstParty({ settings }))).toEqual(expected)
    // Relay isolation for end-to-end tests leaves them alone.
    expect(
      pick(
        firstParty({
          mode: "mock",
          e2eRelayUrl: "ws://127.0.0.1:7791",
          settings,
        })
      )
    ).toEqual(expected)
    expect(
      defineConduitConfig({ network, checkout: { flows: ["pay_now"] } })
        .checkout.flows
    ).toEqual(["pay_now"])
  })

  test("known issues 33 (D10): reads an npub key in the curated list as hex", () => {
    const resolved = defineConduitConfig({
      network,
      catalog: {
        curatedMerchantPubkeys: [
          merchantA,
          "npub1424242424242424242424242424242424242424242424242424qamrcaj",
        ],
      },
    })
    expect(resolved.catalog.curatedMerchantPubkeys).toEqual([
      merchantA,
      merchantA,
    ])
  })

  test("copies the curated list instead of keeping the app's array", () => {
    const list = [merchantA]
    const resolved = defineConduitConfig({
      network,
      catalog: { curatedMerchantPubkeys: list },
    })
    list.push(merchantB)
    expect(resolved.catalog.curatedMerchantPubkeys).toEqual([merchantA])
  })

  test("rejects bad values with a message that names the setting", () => {
    const define = (settings: unknown) =>
      defineConduitConfig({
        network,
        ...(settings as Partial<Parameters<typeof defineConduitConfig>[0]>),
      })
    expect(() => define({ app: { name: "   " } })).toThrow(
      '@conduit-markets/core config: app.name must be a non-empty string, not "   ".'
    )
    expect(() => define({ app: { name: 7 } })).toThrow(/app\.name must be/)
    expect(() => define({ catalog: { defaultSource: "everyone" } })).toThrow(
      '@conduit-markets/core config: catalog.defaultSource must be one of "following", "curated", "combined", not "everyone".'
    )
    expect(() =>
      define({ catalog: { curatedMerchantPubkeys: merchantA } })
    ).toThrow(/catalog\.curatedMerchantPubkeys must be a list/)
    for (const malformed of [
      "npub1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqwa4xzr",
      "A".repeat(64),
      "a".repeat(63),
      ` ${merchantA}`,
      42,
    ]) {
      expect(() =>
        define({
          catalog: { curatedMerchantPubkeys: [merchantA, malformed] },
        })
      ).toThrow(
        `@conduit-markets/core config: catalog.curatedMerchantPubkeys[1] must be a 64-character lowercase hex public key or an npub key, not ${JSON.stringify(malformed)}.`
      )
    }
    expect(() => define({ checkout: { flows: [] } })).toThrow(
      '@conduit-markets/core config: checkout.flows must list at least one of "pay_now", "order_first".'
    )
    expect(() => define({ checkout: { flows: "pay_now" } })).toThrow(
      /checkout\.flows must list at least one/
    )
    expect(() =>
      define({ checkout: { flows: ["pay_now", "pay_later"] } })
    ).toThrow(
      '@conduit-markets/core config: checkout.flows may only contain "pay_now", "order_first", not "pay_later".'
    )
    for (const [settings, key] of [
      [{ checkout: { guest: { enabled: "false" } } }, "checkout.guest.enabled"],
      [
        { checkout: { guest: { requirePhone: 1 } } },
        "checkout.guest.requirePhone",
      ],
      [{ tips: { enabled: "no" } }, "tips.enabled"],
    ] as const) {
      expect(() => define(settings)).toThrow(
        `@conduit-markets/core config: ${key} must be true or false`
      )
    }
  })

  test("issue 80: the tolerance, rate age and stock settings throw out of range, naming the key and the range; never clamped", () => {
    const define = (settings: unknown) =>
      defineConduitConfig({
        network,
        ...(settings as Partial<Parameters<typeof defineConduitConfig>[0]>),
      })
    const tolerance = (value: unknown) =>
      define({ checkout: { underpaymentTolerancePercent: value } }).checkout
        .underpaymentTolerancePercent
    expect(tolerance(0)).toBe(0)
    expect(tolerance(10)).toBe(10)
    expect(tolerance(0.7)).toBe(0.7)
    for (const value of [-0.1, 10.1, 11, 2.55, Number.NaN, "5"]) {
      expect(() => tolerance(value)).toThrow(
        `@conduit-markets/core config: checkout.underpaymentTolerancePercent must be a number with at most one decimal from 0 to 10, not ${JSON.stringify(value)}.`
      )
    }
    const age = (value: unknown) =>
      define({ pricing: { rateMaxAgeMs: value } }).pricing.rateMaxAgeMs
    expect(age(30_000)).toBe(30_000)
    expect(age(3_600_000)).toBe(3_600_000)
    for (const value of [29_999, 3_600_001, 60_000.5, "300000"]) {
      expect(() => age(value)).toThrow(
        `@conduit-markets/core config: pricing.rateMaxAgeMs must be a whole number from 30000 to 3600000, not ${JSON.stringify(value)}.`
      )
    }
    for (const key of ["lowStockBuffer", "lowStockWarning"] as const) {
      const stock = (value: unknown) =>
        define({ inventory: { [key]: value } }).inventory[key]
      expect(stock(0)).toBe(0)
      expect(stock(2_147_483_647)).toBe(2_147_483_647)
      for (const value of [-1, 1.5, 2_147_483_648]) {
        expect(() => stock(value)).toThrow(
          `@conduit-markets/core config: inventory.${key} must be a whole number from 0 to 2147483647, not ${JSON.stringify(value)}.`
        )
      }
    }
    // The first-party preset passes the new groups through too.
    expect(
      firstParty({
        settings: {
          pricing: { rateMaxAgeMs: 45_000 },
          inventory: { lowStockBuffer: 2 },
        },
      })
    ).toMatchObject({
      pricing: { rateMaxAgeMs: 45_000 },
      inventory: { lowStockBuffer: 2, lowStockWarning: 5 },
    })
  })
  test("config C3: each policy key throws past its range or ceiling, naming the key; never clamped", () => {
    const define = (settings: unknown) =>
      defineConduitConfig({
        network,
        ...(settings as Partial<Parameters<typeof defineConduitConfig>[0]>),
      })
    const prefix = "@conduit-markets/core config:"
    const whole = (key: string, min: number, max: number, value: unknown) =>
      `${prefix} ${key} must be a whole number from ${min} to ${max}, not ${JSON.stringify(value)}.`
    const cases: Array<[unknown, string]> = [
      [{ tips: { minSats: 0 } }, whole("tips.minSats", 1, 100_000_000, 0)],
      [
        { tips: { minSats: 200, presetsSats: [150] } },
        whole("tips.presetsSats[0]", 200, 100_000_000, 150),
      ],
      [
        { tips: { presetsSats: [] } },
        `${prefix} tips.presetsSats must list 1 to 6 different amounts, not [].`,
      ],
      [
        { tips: { presetsSats: [200, 200] } },
        `${prefix} tips.presetsSats must list 1 to 6 different amounts, not [200,200].`,
      ],
      [
        { checkout: { limits: { maxLines: 21 } } },
        whole("checkout.limits.maxLines", 1, 20, 21),
      ],
      [
        { checkout: { limits: { maxQuantityPerLine: 100 } } },
        whole("checkout.limits.maxQuantityPerLine", 1, 99, 100),
      ],
      [
        { listing: { currencies: ["USD", "XYZ"] } },
        `${prefix} listing.currencies[1] must be one of the supported price currencies (${allCurrencies.join(", ")}), not "XYZ".`,
      ],
      [
        { listing: { currencies: [] } },
        `${prefix} listing.currencies must be a non-empty list of the supported price currencies (${allCurrencies.join(", ")}).`,
      ],
      [
        { listing: { currencies: ["EUR"], defaultCurrency: "USD" } },
        `${prefix} listing.defaultCurrency must be one of listing.currencies (EUR), not "USD".`,
      ],
      [
        { listing: { tags: { max: 25 } } },
        whole("listing.tags.max", 1, 24, 25),
      ],
      [
        { listing: { tags: { max: 4, min: 5 } } },
        whole("listing.tags.min", 0, 4, 5),
      ],
      [
        { listing: { tags: { maxLength: 41 } } },
        whole("listing.tags.maxLength", 1, 40, 41),
      ],
      [
        { listing: { tags: { recommended: { min: 2 } } } },
        whole("listing.tags.recommended.min", 3, 24, 2),
      ],
      [
        { listing: { variations: { maxAxes: 4 } } },
        whole("listing.variations.maxAxes", 1, 3, 4),
      ],
      [
        { listing: { variations: { maxCombinations: 65 } } },
        whole("listing.variations.maxCombinations", 1, 64, 65),
      ],
      [
        { listing: { variations: { maxValueLength: 41 } } },
        whole("listing.variations.maxValueLength", 1, 40, 41),
      ],
      [
        { shipping: { blockedCountries: ["FR"] } },
        `${prefix} shipping.blockedCountries must keep the locked countries ${lockedCountries.join(" ")}; missing ${lockedCountries.join(" ")}. Add codes to block more; the locked ones can not be removed.`,
      ],
      [
        { shipping: { blockedCountries: [...lockedCountries, "fr"] } },
        `${prefix} shipping.blockedCountries[14] must be one of uppercase ISO country codes such as "FR", not "fr".`,
      ],
      [
        { shipping: { strictAddressCountries: ["US", "DE"] } },
        `${prefix} shipping.strictAddressCountries[1] must be one of the countries with postal data (US, CA, GB, AU, NZ), not "DE".`,
      ],
      [
        { browse: { pageSizes: { products: 0 } } },
        whole("browse.pageSizes.products", 1, 100, 0),
      ],
      [
        { browse: { pageSizes: { sellers: 101 } } },
        whole("browse.pageSizes.sellers", 1, 100, 101),
      ],
      [
        { search: { minRemoteQueryLength: 1 } },
        whole("search.minRemoteQueryLength", 2, 10, 1),
      ],
      [
        { search: { accountCandidateLimit: 25 } },
        whole("search.accountCandidateLimit", 1, 24, 25),
      ],
      [
        { search: { accountCandidateLimit: 4, profileResults: 5 } },
        whole("search.profileResults", 1, 4, 5),
      ],
      [
        { profile: { maxLengths: { about: 501 } } },
        whole("profile.maxLengths.about", 1, 500, 501),
      ],
      [
        { messages: { maxAttachmentBytes: 8_388_609 } },
        whole("messages.maxAttachmentBytes", 1024, 8_388_608, 8_388_609),
      ],
    ]
    for (const [settings, message] of cases) {
      expect(() => define(settings)).toThrow(message)
    }
    // The ceilings themselves are accepted.
    expect(
      pickSettings(
        define({
          checkout: { limits: { maxLines: 20, maxQuantityPerLine: 99 } },
          tips: { minSats: 100_000_000, presetsSats: [100_000_000] },
        })
      ).checkout.limits
    ).toEqual({ maxLines: 20, maxQuantityPerLine: 99 })
    // Unset presets keep the defaults at or above a raised minimum.
    expect(define({ tips: { minSats: 1_000 } }).tips.presetsSats).toEqual([
      1_111, 11_111,
    ])
    expect(define({ tips: { minSats: 50_000 } }).tips.presetsSats).toEqual([
      50_000,
    ])
  })
})

describe("first-party app configuration", () => {
  test("keeps the Conduit relay set when the environment is empty", () => {
    const resolved = firstParty(conduitEnv)
    const app = ["wss://relay.conduit.market", "wss://relay.ditto.pub"]
    expect(resolved.relayUrl).toBe(app[0])
    expect(resolved.defaultRelays).toEqual(app)
    expect(resolved.appReadRelayUrls).toEqual(app)
    expect(resolved.appWriteRelayUrls).toEqual(app)
    expect(resolved.appCommerceRelayUrls).toEqual(app)
    expect(resolved.commerceRelayUrls).toEqual(app)
    expect(resolved.appBackplaneRelayUrls).toEqual([app[0]])
    expect(resolved.corePublicFallbackRelayUrls).toEqual(app)
    expect(resolved.dmInboxDefaultRelayUrls).toEqual([app[0]])
    expect(resolved.dmCompatibilityOrderRelayUrls).toEqual(app)
    expect(resolved.zapRelayUrls).toEqual(CONDUIT_ZAP_RELAYS)
    expect(resolved.appRelayDefinitions.map((relay) => relay.url)).toEqual([
      app[0],
      "wss://search.brainstorm.world",
      app[1],
    ])
    expect(resolved.nip89RelayHint).toBe(app[0])
    expect(resolved.nip89MarketDTag).toBe("conduit-market")
    expect(resolved.nip89MerchantDTag).toBe("conduit-merchant")
    expect(resolved.lightningNetwork).toBe("mainnet")
    expect(resolved.checkoutPricingPolicy).toBe("signed-v1")
    expect(resolved.cacheApiUrl).toBeNull()
  })

  test("VITE_DEFAULT_RELAY_URL adds a read relay and leaves the registry alone", () => {
    const resolved = firstParty({ defaultRelayUrl: "relay.example.com/" })
    expect(resolved.corePublicFallbackRelayUrls).toEqual([
      "wss://relay.conduit.market",
      "wss://relay.ditto.pub",
      "wss://relay.example.com",
    ])
    expect(resolved.defaultRelays).toEqual(resolved.corePublicFallbackRelayUrls)
    expect(resolved.dmInboxDefaultRelayUrls).toEqual([
      "wss://relay.example.com",
    ])
    expect(resolved.appWriteRelayUrls).toEqual(firstParty().appWriteRelayUrls)
    // An unusable value is ignored, as before.
    expect(firstParty({ defaultRelayUrl: "ftp://nope" })).toEqual(firstParty())
  })

  test("keeps the E2E relay isolation rules", () => {
    expect(() =>
      firstParty({ mode: "development", e2eRelayUrl: "ws://127.0.0.1:7791" })
    ).toThrow("VITE_E2E_RELAY_URL is only allowed in Vite mock mode")
    expect(() =>
      firstParty({ mode: "mock", e2eRelayUrl: "ws://relay.example.com" })
    ).toThrow("VITE_E2E_RELAY_URL must use a loopback host")
    expect(() =>
      firstParty({ mode: "mock", e2eRelayUrl: "wss://127.0.0.1:7791" })
    ).toThrow("VITE_E2E_RELAY_URL must use ws:// on a loopback host")
    expect(() => firstParty({ mode: "mock", e2eRelayUrl: "ftp://x" })).toThrow(
      "VITE_E2E_RELAY_URL must contain one valid relay URL"
    )
    expect(() =>
      firstParty({ mode: "mock", e2ePublicZapReceiptHints: "true" })
    ).toThrow(
      "Public E2E zap receipt hints require explicit mock relay isolation"
    )

    const isolated = firstParty({
      mode: "mock",
      e2eRelayUrl: "ws://127.0.0.1:7791",
    })
    const only = ["ws://127.0.0.1:7791"]
    expect(isolated.e2eRelayIsolationEnabled).toBe(true)
    expect(isolated.defaultRelays).toEqual(only)
    expect(isolated.zapRelayUrls).toEqual(only)
    expect(isolated.appRelayDefinitions.map((relay) => relay.url)).toEqual(only)
    expect(
      firstParty({
        mode: "mock",
        e2eRelayUrl: "ws://127.0.0.1:7791",
        e2ePublicZapReceiptHints: "true",
      }).zapRelayUrls
    ).toEqual(CONDUIT_ZAP_RELAYS)
  })

  test("accepts only the four Lightning networks and names the setting otherwise", () => {
    for (const network of ["mainnet", "signet", "testnet", "mock"] as const) {
      expect(firstParty({ lightningNetwork: network }).lightningNetwork).toBe(
        network
      )
    }
    for (const typo of ["mainet", "Mainnet", "mocks", "regtest", "true"]) {
      expect(() => firstParty({ lightningNetwork: typo })).toThrow(
        `@conduit-markets/core config: lightningNetwork must be one of "mainnet", "signet", "testnet", "mock", not ${JSON.stringify(typo)}. ` +
          "An app reads it from its environment (VITE_LIGHTNING_NETWORK); leave it unset for mainnet."
      )
    }
    expect(() =>
      defineConduitConfig({
        network: { defaultRelay: "wss://relay.shop.example" },
        lightningNetwork: "livenet" as unknown as "mainnet",
      })
    ).toThrow(/lightningNetwork must be one of/)
    expect(firstParty({ lightningNetwork: " mock " }).lightningNetwork).toBe(
      "mock"
    )
    expect(firstParty({ lightningNetwork: "" }).lightningNetwork).toBe(
      "mainnet"
    )
  })

  test("maps the Lightning network, pricing policy and compatibility lane", () => {
    expect(firstParty({ lightningNetwork: "mock" }).lightningNetwork).toBe(
      "mock"
    )
    expect(
      firstParty({ checkoutPricingPolicy: "invoice-historical-1pct-v1" })
        .checkoutPricingPolicy
    ).toBe("invoice-historical-1pct-v1")
    expect(
      firstParty({ checkoutPricingPolicy: "anything-else" })
        .checkoutPricingPolicy
    ).toBe("signed-v1")
    const lane = (deploymentProfile: string, runtimeHostname: string | null) =>
      firstParty({
        ...conduitEnv,
        dmCompatibilityOrderRouting: "true",
        deploymentProfile,
        runtimeHostname,
      }).dmCompatibilityOrderRoutingEnabled
    expect(lane("production", "shop.conduit.market")).toBe(true)
    expect(lane("preview", "shop.conduit.market")).toBe(false)
    expect(lane("preview", "localhost")).toBe(true)
    expect(firstParty().dmCompatibilityOrderRoutingEnabled).toBe(false)
  })
})

describe("private inbox relays", () => {
  const defaultRelay = "wss://relay.shop.example"
  const registry = ["wss://relay.one.example", "wss://relay.two.example"].map(
    (url) => ({
      url,
      fallbackName: url,
      read: true,
      write: true,
      commerce: true,
      privateInbox: true,
      nip65Preset: "read_write" as const,
      nip17Preset: true,
    })
  )
  // `unknown` so the malformed cases can pass what the type would refuse.
  const inboxOf = (network: { secondInboxRelay?: unknown }) =>
    defineConduitConfig({
      network: {
        defaultRelay,
        appRelays: registry,
        ...(network as { secondInboxRelay?: string }),
      },
    })

  test("new inboxes list the default relay only", () => {
    const resolved = inboxOf({})
    expect(resolved.dmInboxDefaultRelayUrls).toEqual([defaultRelay])
    // Reads of messages sent to inboxes on the registry relays stay.
    expect(resolved.commerceDmFallbackRelayUrls).toEqual(
      registry.map((relay) => relay.url)
    )
    expect(resolved.dmCompatibilityOrderRelayUrls).toEqual(
      registry.map((relay) => relay.url)
    )
    for (const unset of [undefined, "", "   "]) {
      expect(
        inboxOf({ secondInboxRelay: unset }).dmInboxDefaultRelayUrls
      ).toEqual([defaultRelay])
    }
  })

  test("a second inbox relay is listed after the default relay", () => {
    expect(
      inboxOf({ secondInboxRelay: " relay.second.example/ " })
        .dmInboxDefaultRelayUrls
    ).toEqual([defaultRelay, "wss://relay.second.example"])
  })

  test("a second inbox relay equal to the default relay is ignored", () => {
    for (const same of [
      defaultRelay,
      "WSS://Relay.Shop.Example/",
      "relay.shop.example",
    ]) {
      expect(
        inboxOf({ secondInboxRelay: same }).dmInboxDefaultRelayUrls
      ).toEqual([defaultRelay])
    }
  })

  test("rejects a malformed second inbox relay and names the setting", () => {
    for (const malformed of [
      "ftp://relay.example",
      "wss://",
      "wss://relay.one.example,wss://relay.two.example",
      "wss://relay.one.example wss://relay.two.example",
      42,
    ]) {
      expect(() => inboxOf({ secondInboxRelay: malformed })).toThrow(
        `@conduit-markets/core config: network.secondInboxRelay must be one relay URL (wss://...), not ${JSON.stringify(malformed)}.`
      )
      expect(() => inboxOf({ secondInboxRelay: malformed })).toThrow(
        /VITE_SECOND_INBOX_RELAY_URL/
      )
    }
    expect(() =>
      firstParty({ secondInboxRelayUrl: "ftp://relay.example" })
    ).toThrow(/network\.secondInboxRelay must be one relay URL/)
  })

  test("end-to-end isolation keeps everything on the local relay", () => {
    const only = ["ws://127.0.0.1:7791"]
    for (const secondInboxRelayUrl of ["", "wss://relay.ditto.pub"]) {
      const isolated = firstParty({
        mode: "mock",
        e2eRelayUrl: only[0],
        secondInboxRelayUrl,
      })
      expect(isolated.dmInboxDefaultRelayUrls).toEqual(only)
      expect(isolated.commerceDmFallbackRelayUrls).toEqual(only)
      expect(isolated.dmCompatibilityOrderRelayUrls).toEqual(only)
      expect(isolated.dmDeclarationDiscoveryRelayUrls).toEqual(only)
    }
  })

  test("first-party apps and the template, from their environment", () => {
    const conduit = "wss://relay.conduit.market"
    const ditto = "wss://relay.ditto.pub"
    // The first-party apps: no VITE_DEFAULT_RELAY_URL, no isolation.
    expect(firstParty().dmInboxDefaultRelayUrls).toEqual([conduit])
    expect(
      firstParty({ secondInboxRelayUrl: ditto }).dmInboxDefaultRelayUrls
    ).toEqual([conduit, ditto])
    // The template: the buyer app's env.ts with its required default relay.
    expect(
      firstParty({ defaultRelayUrl: "wss://relay.example.com" })
        .dmInboxDefaultRelayUrls
    ).toEqual(["wss://relay.example.com"])
    // Every one of them still reads older inboxes on the Conduit relays.
    for (const resolved of [
      firstParty(),
      firstParty({ secondInboxRelayUrl: ditto }),
      firstParty({ defaultRelayUrl: "wss://relay.example.com" }),
    ]) {
      expect(resolved.commerceDmFallbackRelayUrls).toEqual([conduit, ditto])
      expect(resolved.dmCompatibilityOrderRelayUrls).toEqual([conduit, ditto])
    }
  })
})

describe("configure", () => {
  test("the test preload has configured core", () => {
    expect(isConduitConfigured()).toBe(true)
    expect(config.defaultRelays.length).toBeGreaterThan(0)
  })

  test("an unconfigured core throws an error that names configure", async () => {
    // A fresh copy of the module, as an app that forgot to call configure
    // would see it.
    const fresh = (await import(
      `../src/config.ts?unconfigured=${Date.now()}`
    )) as typeof import("../src/config")
    expect(fresh.isConduitConfigured()).toBe(false)
    expect(() => fresh.config.defaultRelays).toThrow(
      /config\.defaultRelays was read before configure\(\) was called/
    )
    for (const key of ["app", "catalog", "checkout", "tips"] as const) {
      expect(() => fresh.config[key]).toThrow(
        `config.${key} was read before configure() was called`
      )
    }
    expect(() => ({ ...fresh.config })).toThrow(/configure\(/)
    expect(() => fresh.isMockPayments()).toThrow(/configure\(/)

    const resolved = fresh.defineConduitConfig({
      network: { defaultRelay: "wss://relay.shop.example" },
    })
    expect(fresh.configure(resolved)).toBe(fresh.config)
    expect(fresh.isConduitConfigured()).toBe(true)
    expect({ ...fresh.config }).toEqual(resolved)
    // After configure it is an ordinary object.
    fresh.config.lightningNetwork = "mock"
    expect(fresh.isMockPayments()).toBe(true)
  })

  test("a second call replaces every value on the same object", () => {
    const before = { ...config }
    try {
      const next = defineConduitConfig({
        network: { defaultRelay: "wss://relay.shop.example" },
      })
      expect(configure(next)).toBe(config)
      expect(config.defaultRelays).toEqual(["wss://relay.shop.example"])
    } finally {
      configure(before)
    }
    expect({ ...config }).toEqual(before)
  })
})
