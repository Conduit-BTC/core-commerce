// Seller app: environment to core configuration.
//
// Reads this app's Vite environment and configures @conduit-markets/core. Core reads
// no environment itself and throws on the first use of its configuration
// until configure() has run, so the entry file imports this module before
// anything else. Importing core is safe before that; calling it is not, so
// app modules must not call core while they are being imported.
//
// Vite only replaces direct property access (import.meta.env.VITE_FOO), so
// each variable is named in full.
import { configureConduitApp } from "@conduit-markets/core/config"
import sellSettings, { network, sellerApp } from "../sell.config"

export const conduitConfig = configureConduitApp({
  mode: import.meta.env.MODE ?? "",
  e2eRelayUrl: import.meta.env.VITE_E2E_RELAY_URL ?? "",
  e2ePublicZapReceiptHints:
    import.meta.env.VITE_E2E_PUBLIC_ZAP_RECEIPT_HINTS ?? "",
  relayUrl: import.meta.env.VITE_RELAY_URL ?? "",
  // The default relay. Unset, network.defaultRelay in sell.config.ts.
  defaultRelayUrl: import.meta.env.VITE_DEFAULT_RELAY_URL ?? "",
  // Optional second relay for new private inboxes (one wss:// URL).
  secondInboxRelayUrl: import.meta.env.VITE_SECOND_INBOX_RELAY_URL ?? "",
  defaultRelays: import.meta.env.VITE_DEFAULT_RELAYS ?? "",
  appWriteRelayUrls: import.meta.env.VITE_APP_WRITE_RELAY_URLS ?? "",
  publicRelayUrls: import.meta.env.VITE_PUBLIC_RELAY_URLS ?? "",
  commerceRelayUrls: import.meta.env.VITE_COMMERCE_RELAY_URLS ?? "",
  cacheApiUrl: import.meta.env.VITE_CACHE_API_URL ?? "",
  lightningNetwork: import.meta.env.VITE_LIGHTNING_NETWORK ?? "",
  deploymentProfile: import.meta.env.VITE_DEPLOYMENT_PROFILE ?? "",
  dmCompatibilityOrderRouting: import.meta.env.VITE_DM_BOOTSTRAP_WRITES ?? "",
  nip89RelayHint: import.meta.env.VITE_NIP89_RELAY_HINT ?? "",
  nip89MarketPubkey: import.meta.env.VITE_NIP89_MARKET_PUBKEY ?? "",
  nip89MerchantPubkey: import.meta.env.VITE_NIP89_MERCHANT_PUBKEY ?? "",
  nip89MarketDTag: import.meta.env.VITE_NIP89_MARKET_D_TAG ?? "",
  // The NIP-89 handler d-tag: sellerApp.nip89HandlerDTag in sell.config.ts;
  // unset there, core's default follows the client tag.
  nip89MerchantDTag:
    import.meta.env.VITE_NIP89_MERCHANT_D_TAG ||
    sellerApp.nip89HandlerDTag ||
    "",
  checkoutPricingPolicy: import.meta.env.VITE_CHECKOUT_PRICING_POLICY ?? "",
  runtimeHostname:
    typeof window === "undefined" ? null : window.location.hostname,
  // Secret-key sign-in for existing accounts; "false" turns it off.
  localKeySigner: import.meta.env.VITE_ENABLE_LOCAL_KEY_SIGNER ?? "",
  // A fixed BTC/USD rate, and fiat rates as JSON, for local development.
  btcUsdRate: import.meta.env.VITE_BTC_USD_RATE ?? "",
  fiatUsdRates: import.meta.env.VITE_FIAT_USD_RATES ?? "",
  // The build, for the About page and bug reports: vite.config.ts sets these.
  appVersion: import.meta.env.VITE_APP_VERSION ?? "",
  buildCommit: import.meta.env.VITE_BUILD_COMMIT ?? "",
  buildBranch: import.meta.env.VITE_BUILD_BRANCH ?? "",
  buildTime: import.meta.env.VITE_BUILD_TIME ?? "",
  sourceUrl: import.meta.env.VITE_SOURCE_URL ?? "",
  releaseChannel: import.meta.env.VITE_RELEASE_CHANNEL ?? "",
  publicConfigDigest: import.meta.env.VITE_PUBLIC_CONFIG_DIGEST ?? "",
  // The media server uploads fall back to; unset, media.fallbackServer in
  // sell.config.ts.
  blossomServerUrl: import.meta.env.VITE_BLOSSOM_SERVER_URL ?? "",
  // The dev server prints the relay map to the browser console; a built app
  // (vite build) does not.
  printRelayMap: import.meta.env.DEV,
  // Store settings: name, addresses, client tag, tips. Edited in
  // sell.config.ts.
  settings: sellSettings,
  // The relays, edited in sell.config.ts; the VITE_*RELAY* variables above
  // add to them.
  network,
})
