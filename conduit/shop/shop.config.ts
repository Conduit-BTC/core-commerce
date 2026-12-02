// Store settings for this storefront: the one file a store owner edits.
//
// src/env.ts passes this object to @conduit/core when the app starts. Core's
// defaults are neutral ("My Shop", no addresses); this app writes Conduit's
// values out in full, and every other key at its default. Change a value,
// save, and reload (the dev server) or rebuild. Core checks the values at
// start-up and stops with a message naming the setting if one is not allowed.
// The shop template has its own copy of this file (templates/shop).
//
// The relays, the Lightning network and other deployment values are not here:
// they come from the environment (.env), see src/env.ts.
import type { ConduitSettingsInput } from "@conduit/core/config"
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
}

export default settings
