// Store settings for this seller app: the one file a store owner edits.
//
// src/env.ts passes the default export to @conduit-markets/core when the app starts,
// and reads `sellerApp` (below) for this app's own settings. Every key is
// written out; change a value, save, and reload (the dev server) or rebuild.
// Core checks the values at start-up and stops with a message naming the
// setting if one is not allowed. vite.config.ts also reads app.name and
// app.sellerAppUrl for the page title and social-card tags in index.html.
//
// Pairing with a shop: buyers order in a shop (a storefront project); this
// app receives those orders. Give the `app` block the same values here and in
// the shop's shop.config.ts. The order notice a shop sends names the store
// ("<name> Market") and links to this app's address; this app recognises the
// notice only when its name, client tag and addresses match.
//
// The relays are at the end (`network`); the environment (.env, see
// src/env.ts) may replace the default relay. The Lightning network and other
// deployment values are not here: they come from the environment.
import type {
  ConduitAppNetworkInput,
  ConduitSettingsInput,
} from "@conduit-markets/core/config"
import type { UiBrand } from "@conduit-markets/ui"

const settings: ConduitSettingsInput = {
  app: {
    // The store's name: page titles ("Orders | <name> Merchant"), headings
    // and notices. Any non-empty text. The same as the shop's app.name.
    name: "My Shop",
    // The shop's public address (your storefront) once it is deployed, an
    // http(s) origin such as "https://shop.example.com". Product share links
    // and buyer profile links point there. null: the Products page shows no
    // Share buttons, only a hint naming this setting, and buyer profile links
    // stay on this app's own address. Locally the paired ports give working
    // links without it: the shop on 3000 (its `bun run dev`) and this app on
    // 3001. Mock mode never uses it, only a shop on the paired local port.
    shopUrl: null,
    // This seller app's own address once it is deployed, an http(s) origin
    // such as "https://sell.example.com". The order notices your shop sends
    // link to its order page; set the shop's app.sellerAppUrl to the same
    // value. Also the canonical and social-card URL in index.html.
    // null: no address (notices carry no link).
    sellerAppUrl: null,
    // The value put in the Nostr `client` tag of the events this app writes:
    // letters, digits, ".", "_" or "-". The same as the shop's clientTag.
    // Left out, it is the store name in lowercase with "-" between words
    // ("my-shop").
    clientTag: "my-shop",
    // The page "Report a Bug" opens, such as
    // "https://github.com/you/your-shop/issues/new" (the report's details
    // are added as GitHub issue-form fields). null: the source repository's
    // new-issue page when VITE_SOURCE_URL names one, otherwise no link.
    bugReportUrl: null,
  },
  checkout: {
    // How far, in percent, the sats a buyer quoted for a fiat-priced item
    // may fall short of its price at your current exchange rate (the rate
    // moves between checkout and your check). Accepting an order, the
    // automatic payment check and the invoice amount use it. 0: the order
    // must cover the current price exactly. 0 to 10, a whole number or one
    // decimal (2.5). Sats-priced items always need their exact price.
    // (The other checkout settings are the shop's; this app ignores them.)
    underpaymentTolerancePercent: 10,
  },
  pricing: {
    // How old an exchange rate may be, in milliseconds, for your price
    // checks and the prices shown; an older rate counts as none. Fetched
    // again at 80% of this age. 30000 (30 s) to 3600000 (1 hour). Use the
    // same value as your shop.
    rateMaxAgeMs: 300_000,
    // The public exchange-rate services the app may ask, each only when the
    // ones before it fail. BTC/USD: "mempool" (mempool.space), "coinbase",
    // "kraken"; fiat per USD: "frankfurter", "exchange-rate-api"
    // (open.er-api.com), "floatrates", "ecb". Keep "mempool" or "coinbase".
    rateSources: [
      "mempool",
      "coinbase",
      "kraken",
      "frankfurter",
      "exchange-rate-api",
      "floatrates",
      "ecb",
    ],
  },
  inventory: {
    // The Products page marks a listing "<n> left" as a warning at or below
    // this many units. 0: no low-stock warning ("Sold out" still shows).
    // A whole number from 0 up.
    lowStockWarning: 5,
  },
  listing: {
    // The price currencies the product and shipping editors offer, in this
    // order: some of "SATS", "USD", "AUD", "BRL", "CAD", "CHF", "CNY", "CZK",
    // "DKK", "EUR", "GBP", "HKD", "HUF", "IDR", "ILS", "INR", "ISK", "JPY",
    // "KRW", "MXN", "MYR", "NOK", "NZD", "PHP", "PLN", "RON", "SEK", "SGD",
    // "THB", "TRY", "ZAR". A listing priced in a currency left out can not be
    // published again until its currency is changed. Left out, as here: all.
    // currencies: ["SATS", "USD", "EUR"],
    // The currency new products and shipping policies start in; one of
    // currencies.
    defaultCurrency: "USD",
    tags: {
      // Fewest distinct tags to publish: 0 to max.
      min: 3,
      // Most tags: 1 to 24.
      max: 24,
      // Longest tag, in characters: 1 to 40.
      maxLength: 40,
      // The tag count the editor suggests, within min to max.
      recommended: { min: 5, max: 12 },
    },
    variations: {
      // Most options (size, colour, ...) per listing: 1 to 3.
      maxAxes: 3,
      // Most combinations of option values, and values per option: 1 to 64.
      maxCombinations: 64,
      // Longest option value, in characters: 1 to 40.
      maxValueLength: 40,
    },
  },
  shipping: {
    // Countries the shipping editors do not offer, as uppercase ISO codes. The
    // fourteen below are locked: no store ships to them, and core stops at
    // start-up if one is missing. Add codes ("FR") to block more.
    blockedCountries: [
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
    ],
    // (strictAddressCountries is the shop's; this app ignores it.)
  },
  profile: {
    // The longest value each profile field accepts, in characters. Each may
    // be lowered, not raised: these are the most core allows.
    maxLengths: {
      name: 50,
      displayName: 100,
      about: 500,
      nip05: 100,
      lud16: 100,
    },
  },
  messages: {
    // The largest file a private message may attach, in bytes: 1024 to
    // 8388608 (8 MiB, the most core allows; files from others are read up to
    // it).
    maxAttachmentBytes: 8_388_608,
  },
  tips: {
    // Off: no "Leave a Tip" entry and no tip can be prepared. To turn tips
    // on, set enabled: true and say where tips go: the Lightning address
    // ("name@example.com") and the Nostr public key (64-character lowercase
    // hex) of the recipient, usually the store owner. Core stops at start-up
    // when tips are on and either is missing.
    enabled: false,
    lightningAddress: null,
    recipientPubkey: null,
    // The public note a signed-in shopper's tip posts (a public zap). Left
    // out, as here, it is "Supporting <app.name>.".
    // message: "Supporting My Shop.",
    // The smallest tip, in sats: 1 to 100000000 (1 BTC).
    minSats: 100,
    // The amounts offered as buttons, in sats, in this order; the first is
    // preselected. 1 to 6 different amounts, each at least minSats.
    presetsSats: [111, 1_111, 11_111],
  },
  media: {
    // The Blossom media server uploads (product images, files sent in
    // messages) use when the uploader has chosen none of their own; the app
    // says so first and never adds it to their list. An https origin.
    // VITE_BLOSSOM_SERVER_URL replaces it. null: an uploader must add a
    // media server first. nostr.build runs this free public one.
    fallbackServer: "https://blossom.nostr.build",
  },
  trust: {
    // A trust-signals service the shop asks about sellers; this app does
    // not use it. null: none.
    verifyUrl: null,
  },
}

export default settings

// The relays. Every relay role (reading, publishing, private inboxes, zap
// receipts, remote-signer pairing) uses the default relay unless you list
// more: see ConduitNetworkConfigInput in @conduit-markets/core/config for appRelays,
// zapRelays, pairingRelays and the rest. VITE_DEFAULT_RELAY_URL in .env
// replaces the default relay.
export const network: ConduitAppNetworkInput = {
  // One wss:// relay URL. A seller who has no private inbox gets one here,
  // so buyers' orders and messages reach them on it: it must accept NIP-17
  // private messages. Use the same relay as your shop.
  defaultRelay: "wss://relay.conduit.market",
}

// The brand: what the shared components show that is not a store setting
// above. Neutral in this template; src/main.tsx passes it to the components
// and vite.config.ts reads `theme` for the script that sets the theme before
// the page paints.
export const brand: UiBrand = {
  // Where sign-in sends a visitor who has no Nostr key yet ("Need a Secret
  // Key?"), an http(s) URL. null: no such link.
  onboardingUrl: null,
  // Wallet apps offered as a one-tap link when paying an invoice or a tip:
  // "cash-app" (Cash App). Empty: Lightning wallet link, copy and QR only.
  externalWalletLinks: [],
  // Lines shown one at a time, shuffled, while checkout checks a payment.
  // Empty: "Preparing your payment…".
  checkoutLoadingLines: [],
  theme: {
    // The browser storage key that keeps the visitor's light or dark choice.
    storageKey: "theme-preference",
    // Keys this app kept that choice under before: read once, so returning
    // visitors keep their theme. This template used the first until
    // December 2026.
    previousStorageKeys: ["conduit:theme-preference"],
    // The names of the dark and light theme in the theme switch.
    darkLabel: "Dark",
    lightLabel: "Light",
  },
  // Links about the public media server a seller's image upload uses when
  // they have set up none ({ name, homeUrl, serviceUrl, plansUrl, termsUrl,
  // privacyUrl }). null: the server's address is shown without links.
  mediaFallbackLinks: null,
}

/** Settings of this seller app that core does not read. */
export interface SellerAppSettings {
  /**
   * The d-tag of this app's NIP-89 handler. VITE_NIP89_MERCHANT_D_TAG
   * overrides it; null: core's default, the client tag followed by
   * "-merchant".
   */
  nip89HandlerDTag: string | null
  /** One more link at the end of the menu, opened in a new tab. null: none. */
  menuLink: { href: string; label: string } | null
}

export const sellerApp: SellerAppSettings = {
  // null: "my-shop-merchant" (the client tag followed by "-merchant").
  nip89HandlerDTag: null,
  // For example your storefront:
  // { href: "https://shop.example.com/", label: "Your shop" }
  menuLink: null,
}
