// Configures @conduit-markets/core for code that runs outside an app: unit tests
// (`bun test` preloads this file, see bunfig.toml) and the scripts under
// scripts/. Import it before anything else from core.
//
// It applies Conduit's relays, identity (name, addresses, client tag), tip,
// media and trust settings, with the same VITE_* overrides the apps accept,
// read from the process environment; core's own defaults are neutral (no
// relay, tips off, no media server or trust provider). They come from
// Conduit's seller-app config (conduit/sell/sell.config.ts), which holds the
// same values as its shop config (tests/store-identity.test.ts and
// packages/core/tests/conduit-overlay-config.test.ts check it):
// conduit/shop/shop.config.ts imports the curated seller list through a
// module only the made app has (see scripts/conduit/make_apps.ts).
import { configureConduitApp } from "../../packages/core/src/config"
import conduitSettings, {
  network as conduitNetwork,
  sellerApp as conduitSellerApp,
} from "../../conduit/sell/sell.config"

const env = (name: string): string => process.env[name] ?? ""

configureConduitApp({
  mode: env("MODE"),
  e2eRelayUrl: env("VITE_E2E_RELAY_URL"),
  e2ePublicZapReceiptHints: env("VITE_E2E_PUBLIC_ZAP_RECEIPT_HINTS"),
  relayUrl: env("VITE_RELAY_URL"),
  defaultRelayUrl: env("VITE_DEFAULT_RELAY_URL"),
  secondInboxRelayUrl: env("VITE_SECOND_INBOX_RELAY_URL"),
  defaultRelays: env("VITE_DEFAULT_RELAYS"),
  appWriteRelayUrls: env("VITE_APP_WRITE_RELAY_URLS"),
  publicRelayUrls: env("VITE_PUBLIC_RELAY_URLS"),
  commerceRelayUrls: env("VITE_COMMERCE_RELAY_URLS"),
  cacheApiUrl: env("VITE_CACHE_API_URL"),
  lightningNetwork: env("VITE_LIGHTNING_NETWORK"),
  deploymentProfile: env("VITE_DEPLOYMENT_PROFILE"),
  dmCompatibilityOrderRouting: env("VITE_DM_BOOTSTRAP_WRITES"),
  nip89RelayHint: env("VITE_NIP89_RELAY_HINT"),
  nip89MarketPubkey: env("VITE_NIP89_MARKET_PUBKEY"),
  nip89MerchantPubkey: env("VITE_NIP89_MERCHANT_PUBKEY"),
  nip89MarketDTag: env("VITE_NIP89_MARKET_D_TAG"),
  nip89MerchantDTag:
    env("VITE_NIP89_MERCHANT_D_TAG") || conduitSellerApp.nip89HandlerDTag || "",
  checkoutPricingPolicy: env("VITE_CHECKOUT_PRICING_POLICY"),
  runtimeHostname: null,
  localKeySigner: env("VITE_ENABLE_LOCAL_KEY_SIGNER"),
  btcUsdRate: env("VITE_BTC_USD_RATE"),
  fiatUsdRates: env("VITE_FIAT_USD_RATES"),
  appVersion: env("VITE_APP_VERSION"),
  buildCommit: env("VITE_BUILD_COMMIT"),
  buildBranch: env("VITE_BUILD_BRANCH"),
  buildTime: env("VITE_BUILD_TIME"),
  sourceUrl: env("VITE_SOURCE_URL"),
  releaseChannel: env("VITE_RELEASE_CHANNEL"),
  publicConfigDigest: env("VITE_PUBLIC_CONFIG_DIGEST"),
  blossomServerUrl: env("VITE_BLOSSOM_SERVER_URL"),
  settings: {
    app: conduitSettings.app,
    tips: conduitSettings.tips,
    media: conduitSettings.media,
    trust: conduitSettings.trust,
  },
  network: conduitNetwork,
})
