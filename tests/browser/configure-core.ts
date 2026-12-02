// Browser test app: environment to core configuration.
//
// Reads this app's Vite environment and configures @conduit-markets/core. Core reads
// no environment itself and throws on the first use of its configuration
// until configure() has run, so the entry file imports this module before
// anything else. Importing core is safe before that; calling it is not, so
// app modules must not call core while they are being imported.
//
// Vite only replaces direct property access (import.meta.env.VITE_FOO), so
// each variable is named in full.
import { configureConduitApp } from "../../packages/core/src/config"
import conduitSettings, {
  network as conduitNetwork,
  sellerApp as conduitSellerApp,
} from "../../conduit/sell/sell.config"
import conduitCuratedSellers from "../../conduit/shop/src/data/market-merchants.json"

export const conduitConfig = configureConduitApp({
  mode: import.meta.env.MODE ?? "",
  e2eRelayUrl: import.meta.env.VITE_E2E_RELAY_URL ?? "",
  e2ePublicZapReceiptHints:
    import.meta.env.VITE_E2E_PUBLIC_ZAP_RECEIPT_HINTS ?? "",
  relayUrl: import.meta.env.VITE_RELAY_URL ?? "",
  // The default relay. Unset, Conduit's (network.defaultRelay below).
  defaultRelayUrl: import.meta.env.VITE_DEFAULT_RELAY_URL ?? "",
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
  nip89MerchantDTag:
    import.meta.env.VITE_NIP89_MERCHANT_D_TAG ||
    conduitSellerApp.nip89HandlerDTag ||
    "",
  checkoutPricingPolicy: import.meta.env.VITE_CHECKOUT_PRICING_POLICY ?? "",
  runtimeHostname:
    typeof window === "undefined" ? null : window.location.hostname,
  // Conduit's identity and curated seller list, passed the way the shop's
  // src/env.ts passes them: this harness mounts the buyer hooks that read
  // them from config. The identity is the same in Conduit's shop and seller
  // settings (tests/store-identity.test.ts); it is read from the seller's
  // copy, which imports nothing the overlay does not have.
  settings: {
    app: conduitSettings.app,
    catalog: { curatedMerchantPubkeys: conduitCuratedSellers },
    media: conduitSettings.media,
    trust: conduitSettings.trust,
  },
  // Conduit's relays, as its apps pass them.
  network: conduitNetwork,
})
