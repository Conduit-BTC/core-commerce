// Store settings for this storefront: the one file a store owner edits.
//
// src/env.ts passes this object to @conduit-markets/core when the app starts. Core's
// defaults are neutral ("My Shop", no addresses); this app writes Conduit's
// values out in full, and every other key at its default. Change a value,
// save, and reload (the dev server) or rebuild. Core checks the values at
// start-up and stops with a message naming the setting if one is not allowed.
// The shop template has its own copy of this file (templates/shop).
//
// The relays are `network` below. The Lightning network and other deployment
// values are not here: they come from the environment (.env), see src/env.ts.
import type {
  ConduitAppNetworkInput,
  ConduitSettingsInput,
} from "@conduit-markets/core/config"
import type { UiBrand } from "@conduit-markets/ui"
import { MARKET_MERCHANT_PUBKEYS } from "./src/lib/marketMerchants"

const settings: ConduitSettingsInput = {
  app: {
    // The store's name in interface text: page titles ("Cart | <name>
    // Market"), headings and notices. Any non-empty text.
    name: "Conduit",
    // The shop's public address: canonical and share links, the public zap
    // note and the NIP-89 handler.
    shopUrl: "https://shop.conduit.market",
    // The seller app: order notifications link to its order page.
    sellerAppUrl: "https://sell.conduit.market",
    // The value put in Nostr `client` tags, and the NIP-89 handler d-tag.
    clientTag: "conduit-market",
    // Cloudflare Pages preview projects, as [shop host, seller app host].
    previewHostPairs: [
      ["conduit-market-coo.pages.dev", "conduit-merchant-33n.pages.dev"],
    ],
    // Signet staging projects.
    stagingHosts: [
      "conduit-market-signet.pages.dev",
      "conduit-merchant-signet.pages.dev",
    ],
    // Bug reports go to the Conduit repository's issue form.
    bugReportUrl: "https://github.com/Conduit-BTC/conduit-mono/issues/new",
  },
  catalog: {
    // Which products a shopper sees first on the products page:
    // "following"  products from sellers the shopper follows on Nostr,
    // "curated"    products from the curated seller list below only (the
    //              page labels this source with the store name),
    // "combined"   both.
    // The shopper can still switch source on the page.
    defaultSource: "combined",
    // The curated seller list: 64-character lowercase hex public keys or
    // npub1... keys (read as hex).
    // Kept in src/data/market-merchants.json; edit that file to change it.
    // An empty list leaves "curated" with no products.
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
  },
  tips: {
    // true: the "Leave a Tip" entry is shown. false: no tip entry and no tip
    // can be prepared.
    enabled: true,
    // Where tips go: the Conduit project's Lightning address and Nostr key.
    lightningAddress: "receiver@conduit.cash",
    recipientPubkey:
      "9d92077c5e35af76f7b1cd84738000b7bafb43d20b0a26c18fe29fa838d27146",
    // The public note of a signed-in shopper's zap.
    message: "Supporting Conduit's open market mission.",
  },
  media: {
    // Uploads fall back to nostr.build's public Blossom server (the brand's
    // mediaFallbackLinks below name it). VITE_BLOSSOM_SERVER_URL replaces it.
    fallbackServer: "https://blossom.nostr.build",
  },
  trust: {
    // Brainstorm's trust signals: a seller whose NIP-05 its network verifies
    // gets a mark in the shop.
    verifyUrl: "https://api.brainstorm.world/user/trustSignals",
  },
}

export default settings

// Conduit's relays: the relay registry, zap relays, remote-signer pairing,
// and the relays earlier deployments used, which orders staged on a device
// may still name. The same in both of Conduit's apps (conduit/sell/sell.config.ts holds a
// copy; packages/core/tests/conduit-overlay-config.test.ts checks they match
// and resolve as before). VITE_DEFAULT_RELAY_URL replaces the default relay
// and adds a read relay; the registry stays.
export const network: ConduitAppNetworkInput = {
  defaultRelay: "wss://relay.conduit.market",
  appRelays: [
    {
      url: "wss://relay.conduit.market",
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
      url: "wss://search.brainstorm.world",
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
      url: "wss://relay.ditto.pub",
      fallbackName: "Ditto Relay",
      operator: "ditto",
      // Relay settings label it "Secondary relay".
      secondary: true,
      read: true,
      write: true,
      commerce: true,
      privateInbox: true,
      nip65Preset: "read_write",
      nip17Preset: true,
    },
  ],
  // The relays Conduit runs.
  backplaneRelays: ["wss://relay.conduit.market"],
  // Named in public zap requests, so zap receipts are published there.
  zapRelays: [
    "wss://nos.lol",
    "wss://relay.ditto.pub",
    "wss://relay.primal.net",
    "wss://relay.plebeian.market",
  ],
  // Nostr Connect pairing. Clave's push-wake proxy only watches
  // relay.powr.build, so it leads: a backgrounded Clave (iOS) is woken for
  // later sign requests. It is not a read or write relay for the apps.
  pairingRelays: [
    "wss://relay.powr.build",
    "wss://relay.conduit.market",
    "wss://relay.ditto.pub",
  ],
  // Validated-order compatibility wraps staged before the current registry
  // named these; they are only checked, never sent anything new.
  historicalOrderRelays: [
    "wss://relay.conduit.market",
    "wss://relay.ditto.pub",
    "wss://conduit-congee.fly.dev",
  ],
  // Conduit's former relay: dropped wherever a relay list names it.
  retiredRelays: ["wss://conduit-congee.fly.dev"],
}

// Conduit's brand for the shared components: links to outside services, the
// theme's storage key and names, the checkout loading lines. The same in both
// of Conduit's apps (conduit/sell/sell.config.ts holds a copy; packages/core/tests/ui-brand.test.ts
// checks they match). The templates' brand is neutral.
export const brand: UiBrand = {
  onboardingUrl: "https://nstart.me",
  externalWalletLinks: ["cash-app"],
  checkoutLoadingLines: [
    "HODLing the door…",
    "Teaching ostriches to relay race…",
    "Tiny money. Big adventure.",
    "Somewhere, a banker just sighed.",
    "Proof of patience…",
    "Taking the secret warp pipe…",
    "Checking behind the waterfall…",
    "Rolling for initiative…",
    "Calibrating the flux capacitor…",
    "Resisting the urge to start another side quest…",
    "Politely asking the progress bar to progress…",
    "Doing computer things. Very important computer things.",
    "Consulting the council of rubber ducks…",
    "Giving the hamster a tiny espresso…",
    "Loading a better loading message…",
    "Teaching lightning some manners…",
    "Giving the internet’s plumbing a pep talk…",
    "Putting the fun in funds…",
  ],
  theme: {
    // The key Conduit's apps have always used; nothing earlier to read.
    storageKey: "conduit:theme-preference",
    previousStorageKeys: [],
    darkLabel: "Night Market",
    lightLabel: "Day Market",
  },
  mediaFallbackLinks: {
    name: "nostr.build",
    homeUrl: "https://nostr.build/",
    serviceUrl: "https://blossom.nostr.build/",
    plansUrl: "https://account.nostr.build/plans",
    termsUrl: "https://account.nostr.build/tos",
    privacyUrl: "https://account.nostr.build/privacy",
  },
}
