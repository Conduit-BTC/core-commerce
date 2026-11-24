import { afterEach, describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import marketSettings from "../apps/market/shop.config"
import merchantSettings, { sellerApp } from "../apps/merchant/sell.config"
import { parseMarketSource } from "../apps/market/src/components/MarketBrowseNavigation"
import {
  conduitAppConfigInput,
  config,
  defineConduitConfig,
  type ConduitAppEnv,
  type ConduitSettingsInput,
} from "../packages/core/src/config"
import { inferConduitAppOrigin } from "../packages/core/src/engine/catalog/app-links"
import {
  getConduitNip89AppDefinition,
  getOrderCompanionRules,
} from "../packages/core/src/engine/runtime/nip89-app-identity"
import { buildAnonZapCheckoutContent } from "../packages/core/src/protocol/checkout/anon-zap-checkout"
import {
  getOrderCompanionCopy,
  getOrderCompanionNotificationContentOrderId,
} from "../packages/core/src/protocol/messaging/private-message"

// The store's name, addresses and client tag: neutral in core, Conduit's
// written out by the first-party apps.

const network = { defaultRelay: "wss://relay.shop.example" }
const original = { ...config }
afterEach(() => {
  Object.assign(config, original)
})
const useSettings = (settings: ConduitSettingsInput) =>
  Object.assign(config, defineConduitConfig({ network, ...settings }))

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
}

describe("store identity settings", () => {
  test("core's defaults name no brand", () => {
    const resolved = defineConduitConfig({ network })
    expect(resolved.app).toEqual({
      name: "My Shop",
      shopUrl: null,
      sellerAppUrl: null,
      clientTag: "my-shop",
      previewHostPairs: [],
      stagingHosts: [],
    })
    expect(resolved.nip89MarketDTag).toBe("my-shop")
    expect(resolved.nip89MerchantDTag).toBe("my-shop-merchant")
    expect(JSON.stringify(resolved)).not.toMatch(/conduit/i)

    useSettings({})
    const market = getConduitNip89AppDefinition("market")
    expect(market.name).toBe("My Shop Market")
    expect(market.web).toEqual([])
    // No seller app is known: no link, so no review URL either.
    expect(
      inferConduitAppOrigin("merchant", {
        hostname: "shop.example",
        protocol: "https:",
        port: "",
      })
    ).toBeNull()
    expect(buildAnonZapCheckoutContent(1)).toBe("Zapped out 1 item")
  })

  test("the first-party apps write Conduit's identity out in full", () => {
    expect(marketSettings.app).toEqual(conduitApp)
    // The seller app writes the same values (apps/merchant/sell.config.ts),
    // and the same tip setting as core's default.
    expect(merchantSettings).toEqual({
      app: conduitApp,
      tips: { enabled: true },
    })
    expect(sellerApp).toEqual({
      nip89HandlerDTag: "conduit-merchant",
      menuLink: { href: "https://conduit.market/", label: "conduit.market" },
    })
  })

  test("the seller app resolves as it did before sell.config.ts", () => {
    // apps/merchant/src/env.ts with no environment set, before and after the
    // settings moved to sell.config.ts.
    const env: ConduitAppEnv = {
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
    const before = defineConduitConfig(
      conduitAppConfigInput({
        ...env,
        nip89MerchantDTag: "conduit-merchant",
        settings: { app: conduitApp },
      })
    )
    const after = defineConduitConfig(
      conduitAppConfigInput({
        ...env,
        nip89MerchantDTag: sellerApp.nip89HandlerDTag || "",
        settings: merchantSettings,
      })
    )
    expect(after).toEqual(before)
    expect(after.nip89MerchantDTag).toBe("conduit-merchant")
    // env.ts passes both.
    const merchantEnv = readFileSync(
      new URL("../apps/merchant/src/env.ts", import.meta.url),
      "utf8"
    )
    expect(merchantEnv).toContain("settings: sellSettings,")
    expect(merchantEnv).toContain("sellerApp.nip89HandlerDTag ||")
  })

  test("under Conduit's settings the apps read as before", () => {
    useSettings({ app: conduitApp })
    const market = getConduitNip89AppDefinition("market")
    expect(market.name).toBe("Conduit Market")
    expect(market.dTag).toBe("conduit-market")
    expect(market.web).toEqual([
      { url: "https://shop.conduit.market/<bech32>", entity: "nprofile" },
      { url: "https://shop.conduit.market/products/<bech32>", entity: "naddr" },
    ])
    expect(getConduitNip89AppDefinition("merchant").name).toBe(
      "Conduit Merchant Portal"
    )
    expect(buildAnonZapCheckoutContent(2, config.app.shopUrl)).toBe(
      "Zapped out 2 items at https://shop.conduit.market/"
    )
    expect(getOrderCompanionCopy("signed_in", "Conduit Market")).toBe(
      "A new order was sent to you through Conduit Market."
    )
    const rules = getOrderCompanionRules()
    expect(
      getOrderCompanionNotificationContentOrderId(
        "A new order was sent to you through Conduit Market.\n" +
          "Review it at: https://sell.conduit.market/orders?order=order-1",
        rules
      )
    ).toBe("order-1")
    // A preview host pairs with its seller app; an unknown host falls back
    // to the production seller app.
    expect(
      inferConduitAppOrigin("merchant", {
        hostname: "branch.conduit-market-coo.pages.dev",
        protocol: "https:",
        port: "",
      })
    ).toBe("https://branch.conduit-merchant-33n.pages.dev")
    expect(
      inferConduitAppOrigin("merchant", {
        hostname: "example.com",
        protocol: "https:",
        port: "",
      })
    ).toBe("https://sell.conduit.market")
  })

  test("rejects addresses and client tags it cannot use", () => {
    expect(() =>
      defineConduitConfig({
        network,
        app: { shopUrl: "https://shop.example/store" },
      })
    ).toThrow(
      '@conduit/core config: app.shopUrl must be an http(s) origin such as "https://shop.example.com", not "https://shop.example/store".'
    )
    expect(() =>
      defineConduitConfig({ network, app: { sellerAppUrl: "ftp://sell" } })
    ).toThrow(/app\.sellerAppUrl must be an http\(s\) origin/)
    expect(() =>
      defineConduitConfig({ network, app: { clientTag: "my shop" } })
    ).toThrow(/app\.clientTag must be/)
    expect(
      defineConduitConfig({
        network,
        app: { shopUrl: "https://Shop.Example/", sellerAppUrl: "" },
      }).app
    ).toMatchObject({ shopUrl: "https://shop.example", sellerAppUrl: null })
  })

  test('"conduit", the earlier name of the curated source, still works', () => {
    expect(
      defineConduitConfig({ network, catalog: { defaultSource: "conduit" } })
        .catalog.defaultSource
    ).toBe("curated")
    expect(
      defineConduitConfig({ network, catalog: { defaultSource: "curated" } })
        .catalog.defaultSource
    ).toBe("curated")
    // A saved link with ?source=conduit opens the curated list.
    expect(parseMarketSource("conduit")).toBe("curated")
    expect(parseMarketSource("curated")).toBe("curated")
    expect(parseMarketSource("everyone")).toBeUndefined()
  })
})
