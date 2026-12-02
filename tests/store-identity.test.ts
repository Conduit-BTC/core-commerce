import { afterEach, describe, expect, mock, test } from "bun:test"
import { readFileSync } from "node:fs"
import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
} from "nostr-tools/pure"
import merchantSettings, {
  network as conduitNetwork,
  sellerApp,
} from "../conduit/sell/sell.config"
import conduitCuratedSellers from "../conduit/shop/src/data/market-merchants.json"
import { parseMarketSource } from "../templates/shop/src/components/MarketBrowseNavigation"
import {
  conduitAppConfigInput,
  config,
  defineConduitConfig,
  type ConduitAppEnv,
  type ConduitSettingsInput,
} from "../packages/core/src/config"
import { inferConduitAppOrigin } from "../packages/core/src/engine/catalog/app-links"
import {
  getIdentityUrl,
  getProductUrl,
} from "../packages/core/src/engine/catalog/market-links"
import {
  getProductShareHint,
  getShopIdentityUrl,
} from "../templates/sell/src/lib/productShareLink"
import { prepareGuestProjectTip } from "../packages/core/src/engine/shop/guest-project-tip"
import { prepareProjectTip } from "../packages/core/src/engine/shop/project-tip"
import type { NostrEventSigner } from "../packages/core/src/engine/ports/nostr-event-signer"
import {
  getConduitNip89AppDefinition,
  getOrderCompanionRules,
} from "../packages/core/src/engine/runtime/nip89-app-identity"
import { buildAnonZapCheckoutContent } from "../packages/core/src/protocol/checkout/anon-zap-checkout"
import {
  PROJECT_TIP_AMOUNTS_SATS,
  PROJECT_TIP_MIN_SATS,
} from "../packages/core/src/protocol/checkout/project-tip-authorization"
import {
  getOrderCompanionCopy,
  getOrderCompanionNotificationContentOrderId,
} from "../packages/core/src/protocol/messaging/private-message"
import { stubFetch } from "./support/fetch-stub"

// The store's name, addresses and client tag: neutral in core, Conduit's
// written out by Conduit's apps (their settings are in the conduit/ overlay).

// Conduit's shop settings import the curated seller list through
// src/lib/marketMerchants.ts, which the overlay leaves to the template: in
// Conduit's made app it reads the overlay's list.
mock.module("../conduit/shop/src/lib/marketMerchants", () => ({
  MARKET_MERCHANT_PUBKEYS: conduitCuratedSellers,
}))
const { default: marketSettings } = await import("../conduit/shop/shop.config")

const network = { defaultRelay: "wss://relay.shop.example" }
const original = { ...config }
const originalFetch = globalThis.fetch
afterEach(() => {
  Object.assign(config, original)
  globalThis.fetch = originalFetch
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
  bugReportUrl: "https://github.com/Conduit-BTC/core-commerce/issues/new",
} satisfies ConduitSettingsInput["app"]
// The media server and trust provider core used to name itself (before
// config phase C2), now Conduit's settings.
const conduitMedia = { fallbackServer: "https://blossom.nostr.build" }
const conduitTrust = {
  verifyUrl: "https://api.brainstorm.world/user/trustSignals",
}
// Where tips went when core held them as constants (before 2026-11-24).
const conduitTips = {
  enabled: true,
  lightningAddress: "receiver@conduit.cash",
  recipientPubkey:
    "9d92077c5e35af76f7b1cd84738000b7bafb43d20b0a26c18fe29fa838d27146",
  message: "Supporting Conduit's open market mission.",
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
      bugReportUrl: null,
    })
    expect(resolved.nip89MarketDTag).toBe("my-shop")
    expect(resolved.nip89MerchantDTag).toBe("my-shop-merchant")
    // Tips are off and go nowhere until the store names a recipient.
    expect(resolved.tips).toEqual({
      enabled: false,
      lightningAddress: null,
      recipientPubkey: null,
      message: "Supporting My Shop.",
      minSats: 100,
      presetsSats: [111, 1_111, 11_111],
    })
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
    expect(marketSettings.tips).toEqual(conduitTips)
    // The seller app writes the same values (conduit/sell/sell.config.ts).
    expect(marketSettings.media).toEqual(conduitMedia)
    expect(marketSettings.trust).toEqual(conduitTrust)
    expect(merchantSettings).toEqual({
      app: conduitApp,
      tips: conduitTips,
      media: conduitMedia,
      trust: conduitTrust,
    })
    expect(sellerApp).toEqual({
      nip89HandlerDTag: "conduit-merchant",
      menuLink: { href: "https://conduit.market/", label: "conduit.market" },
    })
  })

  test("the seller app resolves as it did before sell.config.ts", () => {
    // The seller app's src/env.ts with no environment set, before and after the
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
        // Tips were on by default then, to core's fixed recipient; the media
        // server and trust provider were core's too.
        settings: {
          app: conduitApp,
          tips: conduitTips,
          media: conduitMedia,
          trust: conduitTrust,
        },
        network: conduitNetwork,
      })
    )
    const after = defineConduitConfig(
      conduitAppConfigInput({
        ...env,
        nip89MerchantDTag: sellerApp.nip89HandlerDTag || "",
        settings: merchantSettings,
        network: conduitNetwork,
      })
    )
    expect(after).toEqual(before)
    expect(after.nip89MerchantDTag).toBe("conduit-merchant")
    // env.ts passes both.
    const merchantEnv = readFileSync(
      new URL("../templates/sell/src/env.ts", import.meta.url),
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

  test("in mock mode links never fall back to the configured live apps", () => {
    const product = `30402:${"a".repeat(64)}:product-1`
    const at = (port: string) => ({
      hostname: "localhost",
      protocol: "http:",
      port,
    })
    // Live settings: an unpaired local seller app links to the live shop.
    useSettings({ app: conduitApp })
    expect(inferConduitAppOrigin("market", at("5301"))).toBe(
      "https://shop.conduit.market"
    )
    expect(getProductShareHint()).toContain("app.shopUrl")

    // Mock payments, or the local test relay on its own: the live shop cannot
    // see this data, so no link and the hint names the paired ports.
    for (const mock of [
      { lightningNetwork: "mock" as const },
      { e2eRelayIsolationEnabled: true },
    ]) {
      Object.assign(config, defineConduitConfig({ network, app: conduitApp }))
      Object.assign(config, mock)
      expect(inferConduitAppOrigin("market", at("5301"))).toBeNull()
      expect(inferConduitAppOrigin("merchant", at("5302"))).toBeNull()
      expect(inferConduitAppOrigin("market", undefined)).toBeNull()
      expect(() => getProductUrl(product)).toThrow()
      expect(getProductShareHint()).toContain("shop 3000, seller app 3001")
      // The current origin, a paired local port and a preview pair still work.
      expect(inferConduitAppOrigin("market", at("3000"))).toBe(
        "http://localhost:3000"
      )
      expect(inferConduitAppOrigin("market", at("3001"))).toBe(
        "http://localhost:3000"
      )
      expect(
        inferConduitAppOrigin("market", {
          hostname: "branch.conduit-merchant-33n.pages.dev",
          protocol: "https:",
          port: "",
        })
      ).toBe("https://branch.conduit-market-coo.pages.dev")
    }
  })

  test("with no shop address the seller app has no share link and shows the hint", () => {
    useSettings({})
    const product = `30402:${"a".repeat(64)}:product-1`
    const unpaired = { hostname: "localhost", protocol: "http:", port: "5301" }
    expect(inferConduitAppOrigin("market", unpaired)).toBeNull()
    // In the browser getProductUrl reads window.location; here there is none.
    expect(() => getProductUrl(product)).toThrow()
    expect(getIdentityUrl("a".repeat(64))).toMatch(/^\/npub1/)
    const hint = getProductShareHint()
    expect(hint).toBe(
      "Set the shop address (app.shopUrl in the store settings) to get share links for your products."
    )
    expect(hint).not.toMatch(/conduit/i)
  })

  test("the seller app links a profile only when the shop address is known (2026-11-25 paid-run finding)", () => {
    const pubkey = "a".repeat(64)
    // No shop address: core's path is one the seller app has no route for.
    useSettings({})
    expect(getIdentityUrl(pubkey)).toMatch(/^\/npub1/)
    expect(getShopIdentityUrl(pubkey)).toBeNull()

    useSettings({ app: conduitApp })
    expect(getShopIdentityUrl(pubkey)).toBe(
      `https://shop.conduit.market/${getIdentityUrl(pubkey).split("/").at(-1)}`
    )
    expect(getShopIdentityUrl(pubkey)).toMatch(
      /^https:\/\/shop\.conduit\.market\/npub1/
    )
  })

  test("rejects addresses and client tags it cannot use", () => {
    expect(() =>
      defineConduitConfig({
        network,
        app: { shopUrl: "https://shop.example/store" },
      })
    ).toThrow(
      '@conduit-markets/core config: app.shopUrl must be an http(s) origin such as "https://shop.example.com", not "https://shop.example/store".'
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
  test("under Conduit's tip settings a tip goes where it went before", async () => {
    useSettings({ app: conduitApp, tips: conduitTips })
    expect(PROJECT_TIP_MIN_SATS).toBe(100)
    expect(PROJECT_TIP_AMOUNTS_SATS).toEqual([111, 1_111, 11_111])

    // The pay request is the LUD-16 address of receiver@conduit.cash.
    const payRequest = "https://conduit.cash/.well-known/lnurlp/receiver"
    const receiptKey = generateSecretKey()
    const requests: string[] = []
    globalThis.fetch = stubFetch(async (input) => {
      const url = String(input)
      requests.push(url)
      if (url === payRequest) {
        return Response.json({
          tag: "payRequest",
          callback: "https://conduit.cash/lnurlp/receiver/invoice",
          minSendable: 1_000,
          maxSendable: 100_000_000_000,
          metadata: "[]",
          allowsNostr: true,
          nostrPubkey: getPublicKey(receiptKey),
        })
      }
      // Stop at the invoice: the request is what this test reads.
      return Response.json({ status: "ERROR", reason: "test stop" })
    })

    await expect(prepareGuestProjectTip(111)).rejects.toThrow()
    expect(requests[0]).toBe(payRequest)
    expect(new URL(requests[1]!).searchParams.has("nostr")).toBe(false)

    requests.length = 0
    const shopperKey = generateSecretKey()
    const signer = {
      getPublicKey: async () => getPublicKey(shopperKey),
      signEvent: async (draft: Parameters<typeof finalizeEvent>[0]) =>
        finalizeEvent(draft, shopperKey),
    } as unknown as NostrEventSigner
    await expect(
      prepareProjectTip({ amountSats: 1_111, signer })
    ).rejects.toThrow()
    expect(requests[0]).toBe(payRequest)
    const zapRequest = JSON.parse(
      new URL(requests[1]!).searchParams.get("nostr")!
    ) as { content: string; tags: string[][] }
    expect(zapRequest.content).toBe("Supporting Conduit's open market mission.")
    expect(zapRequest.tags.filter((tag) => tag[0] === "p")).toEqual([
      ["p", "9d92077c5e35af76f7b1cd84738000b7bafb43d20b0a26c18fe29fa838d27146"],
    ])
    expect(zapRequest.tags).toContainEqual(["amount", "1111000"])
  })

  test("tips stay off without a recipient, and turning them on without one stops start-up", () => {
    expect(defineConduitConfig({ network }).tips.enabled).toBe(false)
    expect(() =>
      defineConduitConfig({ network, tips: { enabled: true } })
    ).toThrow(
      "@conduit-markets/core config: tips.lightningAddress is required when tips.enabled is true"
    )
    expect(() =>
      defineConduitConfig({
        network,
        tips: { enabled: true, lightningAddress: "tips@shop.example" },
      })
    ).toThrow(
      "@conduit-markets/core config: tips.recipientPubkey is required when tips.enabled is true"
    )
    expect(() =>
      defineConduitConfig({
        network,
        tips: { lightningAddress: "https://shop.example/tips" },
      })
    ).toThrow(
      '@conduit-markets/core config: tips.lightningAddress must be a Lightning address such as "tips@example.com", not "https://shop.example/tips".'
    )
    expect(() =>
      defineConduitConfig({
        network,
        tips: { recipientPubkey: "A".repeat(64) },
      })
    ).toThrow(
      `@conduit-markets/core config: tips.recipientPubkey must be a 64-character lowercase hex public key, not "${"A".repeat(64)}".`
    )
    expect(() =>
      defineConduitConfig({ network, tips: { message: "  " } })
    ).toThrow(
      '@conduit-markets/core config: tips.message must be a non-empty string, not "  ".'
    )
    // Turned off, no tip is prepared even with a recipient.
    expect(
      defineConduitConfig({ network, tips: { ...conduitTips, enabled: false } })
        .tips
    ).toEqual({
      ...conduitTips,
      enabled: false,
      minSats: 100,
      presetsSats: [111, 1_111, 11_111],
    })
  })
})
