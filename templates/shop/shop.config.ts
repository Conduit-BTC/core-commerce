// Store settings for this storefront: the one file a store owner edits.
//
// src/env.ts passes this object to @conduit-markets/core when the app starts. Every
// key is written out; change a value, save, and reload (the dev server) or
// rebuild. Core checks the values at start-up and stops with a message naming
// the setting if one is not allowed. vite.config.ts also reads app.name and
// app.shopUrl for the page title and social-card tags in index.html.
//
// The relays are at the end (`network`); the environment (.env, see
// src/env.ts) may replace the default relay. The Lightning network and other
// deployment values are not here: they come from the environment.
import type {
  ConduitAppNetworkInput,
  ConduitSettingsInput,
} from "@conduit-markets/core/config"
import type { UiBrand } from "@conduit-markets/ui"
import { MARKET_MERCHANT_PUBKEYS } from "./src/lib/marketMerchants"

const settings: ConduitSettingsInput = {
  app: {
    // The store's name: the page title, page titles ("Cart | <name>
    // Market"), headings and notices. Any non-empty text.
    name: "My Shop",
    // The shop's public address once it is deployed, an http(s) origin such
    // as "https://shop.example.com". Used for the canonical and social-card
    // URLs, product and store share links, the public zap note and the
    // shop's NIP-89 handler. null: those links are left out.
    shopUrl: null,
    // The address of the seller app your sellers use, an http(s) origin.
    // Order notifications sent to a seller link to its order page there.
    // null: notifications carry no link.
    sellerAppUrl: null,
    // The value the shop puts in the Nostr `client` tag of the events it
    // writes: letters, digits, ".", "_" or "-". Left out, it is the store
    // name in lowercase with "-" between words ("my-shop").
    clientTag: "my-shop",
    // The page "Report a Bug" opens, such as
    // "https://github.com/you/your-shop/issues/new" (the report's details
    // are added as GitHub issue-form fields). null: the source repository's
    // new-issue page when VITE_SOURCE_URL names one, otherwise no link.
    bugReportUrl: null,
  },
  catalog: {
    // Which products a shopper sees first on the products page:
    // "following"  products from sellers the shopper follows on Nostr,
    // "curated"    products from the curated seller list below only (the
    //              page labels this source with the store name),
    // "combined"   both.
    // A signed-in shopper can still switch source on the page; a visitor
    // who is not signed in always sees the curated list.
    defaultSource: "combined",
    // The curated seller list: 64-character lowercase hex public keys or
    // npub1... keys (read as hex).
    // Kept in src/data/market-merchants.json; edit that file to change it.
    // Empty in this template: "curated" shows no products (and a visitor who
    // is not signed in sees none) until you add sellers.
    curatedMerchantPubkeys: MARKET_MERCHANT_PUBKEYS,
  },
  checkout: {
    // The ways a buyer can check out, at least one of:
    // "pay_now"      pay the merchant's Lightning address at checkout,
    // "order_first"  send the order, then pay the invoice the merchant sends.
    // A flow left out is not offered. A guest can only pay now, so without
    // "pay_now" a buyer has to sign in to order.
    flows: ["pay_now", "order_first"],
    guest: {
      // true: a visitor who is not signed in may check out as a guest.
      // false: they are asked to sign in first.
      enabled: true,
      // true: a guest must give a phone number as well as an email.
      // false: email required, phone optional.
      requirePhone: false,
    },
    // Limits on a checkout link (a link from another site that fills the
    // cart and opens checkout); a link over either is refused. The cart
    // itself has no such limit.
    limits: {
      // Most products in one link: 1 to 20.
      maxLines: 20,
      // Most units of one product: 1 to 99.
      maxQuantityPerLine: 99,
    },
  },
  pricing: {
    // How old an exchange rate may be, in milliseconds, before prices
    // converted with it are stale: paying now with a fiat-priced item needs
    // a rate this fresh, and the rate is fetched again at 80% of this age.
    // 30000 (30 s) to 3600000 (1 hour). Use the same value as your seller
    // app: its price checks use its own.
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
    // Low-stock buffer: when a purchase would leave a listing with fewer
    // units than this, checkout does not take payment for that seller's
    // order and sends it first ("Send order"); the buyer reads "Few left:
    // the seller confirms this order first.". Listings without a stock count
    // never trigger it. Needs "order_first" in checkout.flows; without it
    // paying at checkout stays. 0: off. A whole number from 0 up.
    lowStockBuffer: 0,
  },
  shipping: {
    // Countries checkout does not offer or accept, as uppercase ISO codes. The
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
    // The countries whose delivery addresses are checked strictly (postal
    // code format, and against the state and city). Any other country only
    // gets "Review it carefully before paying". Some of "US", "CA", "GB",
    // "AU", "NZ" (the countries with postal data).
    strictAddressCountries: ["US", "CA", "GB", "AU", "NZ"],
  },
  browse: {
    // How many products and sellers a page shows at first, and how many more
    // "Show more" adds: 1 to 100.
    pageSizes: { products: 12, sellers: 12 },
  },
  search: {
    // The shortest query searched on relays; a shorter one searches this
    // device only. 2 to 10.
    minRemoteQueryLength: 2,
    // How many accounts one account search asks for, before the Merchants
    // page removes sellers it already lists: profileResults to 24.
    accountCandidateLimit: 20,
    // Account suggestions shown: 1 to accountCandidateLimit.
    profileResults: 5,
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
    // A trust-signals service (the Brainstorm kind) asked whether a seller's
    // NIP-05 address is verified by its network; verified sellers get a
    // mark. An https URL. null: no one is asked and no mark is shown.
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
  // One wss:// relay URL. A shopper who has no private inbox gets one here,
  // so the seller's order updates and messages reach them on it: it must
  // accept NIP-17 private messages. Use the same relay as your seller app.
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
