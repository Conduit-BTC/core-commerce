import type {
  ConduitConfig,
  PricingRateSourceId,
} from "./protocol/network/app-relay-registry"
import {
  ACCOUNT_SEARCH_CANDIDATE_MAX,
  BROWSE_PAGE_SIZE_MAX,
  CHECKOUT_INTENT_MAX_ITEMS,
  CHECKOUT_INTENT_MAX_QUANTITY_PER_LINE,
  MAX_PRIVATE_FILE_BYTES,
  MAX_PRODUCT_TAG_COUNT,
  MAX_PRODUCT_TAG_LENGTH,
  MAX_PRODUCT_VARIATION_AXES,
  MAX_PRODUCT_VARIATION_COUNT,
  MAX_PRODUCT_VARIATION_VALUE_LENGTH,
  MAX_STOCK,
  PROFILE_FIELD_MAX_LENGTHS,
  TIP_MAX_SATS,
} from "./protocol/limits"
import {
  DEFAULT_PRODUCT_PRICE_CURRENCY,
  SUPPORTED_PRODUCT_PRICE_CURRENCIES,
} from "./protocol/pricing"
import {
  MIN_PRODUCT_TAG_COUNT,
  RECOMMENDED_MAX_PRODUCT_TAG_COUNT,
  RECOMMENDED_MIN_PRODUCT_TAG_COUNT,
} from "./protocol/catalog/product-form"
import { LOCKED_BLOCKED_SHIPPING_COUNTRY_CODES } from "./protocol/shipping/countries"
import { STRICT_ADDRESS_COUNTRY_CODES } from "./protocol/shipping/address-validation"
import { MERCHANT_PAGE_SIZE } from "./protocol/catalog/client-hydration"
import { PROFILE_SEARCH_MIN_NETWORK_QUERY_LENGTH } from "./protocol/identity/profile-search-ranking"
import { ACCOUNT_SUGGESTION_LIMIT } from "./protocol/identity/account-search"
import {
  PROJECT_TIP_AMOUNTS_SATS,
  PROJECT_TIP_MIN_SATS,
} from "./protocol/checkout/project-tip-authorization"

// Every default of `defineConduitConfig`'s settings, in one place.
//
// The store settings (`ConduitSettingsInput`) and the integrator tuning
// (`advanced`) start from these values; `defineConduitConfig` uses each one
// a config leaves out. A few defaults follow other settings, and hold here
// the value they take when those are left out too: `app.clientTag` and
// `tips.message` follow `app.name`; `listing.tags.*`, `search.profileResults`
// and `tips.presetsSats` are brought inside the limits a config sets.
//
// `CONDUIT_CONFIG_DOCS` below describes each key: who sets it, the values it
// accepts and what it does. docs/CONFIGURATION.md is generated from both
// (`bun run config:doc`); `bun run config:check` fails when a key has no
// entry or the document is out of date.

type ConduitSettingsGroup =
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
  | "media"
  | "trust"
  | "advanced"

type DeepReadonly<T> = T extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T

/** The defaults: the settings groups and `advanced` of a resolved config. */
export type ConduitConfigDefaults = DeepReadonly<
  Pick<ConduitConfig, ConduitSettingsGroup>
>

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

const ALL_RATE_SOURCES: PricingRateSourceId[] = [
  "mempool",
  "coinbase",
  "kraken",
  "frankfurter",
  "exchange-rate-api",
  "floatrates",
  "ecb",
]

export const CONDUIT_CONFIG_DEFAULTS: ConduitConfigDefaults = deepFreeze({
  app: {
    name: "My Shop",
    shopUrl: null,
    sellerAppUrl: null,
    clientTag: "my-shop",
    previewHostPairs: [],
    stagingHosts: [],
    bugReportUrl: null,
  },
  catalog: {
    defaultSource: "combined",
    curatedMerchantPubkeys: [],
  },
  checkout: {
    flows: ["pay_now", "order_first"],
    guest: { enabled: true, requirePhone: false },
    underpaymentTolerancePercent: 10,
    limits: {
      maxLines: CHECKOUT_INTENT_MAX_ITEMS,
      maxQuantityPerLine: CHECKOUT_INTENT_MAX_QUANTITY_PER_LINE,
    },
  },
  tips: {
    enabled: false,
    lightningAddress: null,
    recipientPubkey: null,
    message: "Supporting My Shop.",
    minSats: PROJECT_TIP_MIN_SATS,
    presetsSats: [...PROJECT_TIP_AMOUNTS_SATS],
  },
  pricing: {
    rateMaxAgeMs: 300_000,
    rateSources: ALL_RATE_SOURCES,
  },
  inventory: {
    lowStockBuffer: 0,
    lowStockWarning: 5,
  },
  listing: {
    currencies: [...SUPPORTED_PRODUCT_PRICE_CURRENCIES],
    defaultCurrency: DEFAULT_PRODUCT_PRICE_CURRENCY,
    tags: {
      min: MIN_PRODUCT_TAG_COUNT,
      max: MAX_PRODUCT_TAG_COUNT,
      maxLength: MAX_PRODUCT_TAG_LENGTH,
      recommended: {
        min: RECOMMENDED_MIN_PRODUCT_TAG_COUNT,
        max: RECOMMENDED_MAX_PRODUCT_TAG_COUNT,
      },
    },
    variations: {
      maxAxes: MAX_PRODUCT_VARIATION_AXES,
      maxCombinations: MAX_PRODUCT_VARIATION_COUNT,
      maxValueLength: MAX_PRODUCT_VARIATION_VALUE_LENGTH,
    },
  },
  shipping: {
    blockedCountries: [...LOCKED_BLOCKED_SHIPPING_COUNTRY_CODES],
    strictAddressCountries: [...STRICT_ADDRESS_COUNTRY_CODES],
  },
  browse: {
    pageSizes: { products: MERCHANT_PAGE_SIZE, sellers: MERCHANT_PAGE_SIZE },
  },
  search: {
    minRemoteQueryLength: PROFILE_SEARCH_MIN_NETWORK_QUERY_LENGTH,
    accountCandidateLimit: 20,
    profileResults: ACCOUNT_SUGGESTION_LIMIT,
  },
  profile: {
    maxLengths: { ...PROFILE_FIELD_MAX_LENGTHS },
  },
  messages: {
    maxAttachmentBytes: MAX_PRIVATE_FILE_BYTES,
  },
  media: {
    fallbackServer: null,
  },
  trust: {
    verifyUrl: null,
  },
  advanced: {
    relays: {
      publishTimeoutMs: {
        standard: 5_000,
        critical: 10_000,
        criticalRetry: 15_000,
      },
      publicRead: { connectTimeoutMs: 4_000, fetchTimeoutMs: 8_000 },
    },
    wallets: {
      nwcConnectTimeoutsMs: [10_000, 15_000, 20_000],
    },
    outbox: {
      orders: { retryDelayMs: 60_000, foregroundRetryDelayMs: 15_000 },
      listings: { retryDelayMs: 30_000, maxRetryDelayMs: 30 * 60_000 },
    },
    identity: {
      profileCacheTtlMs: 5 * 60_000,
      profileCacheLimit: 5_000,
    },
    pricing: {
      rateFetchTimeoutMs: 6_000,
    },
  },
} satisfies Pick<ConduitConfig, ConduitSettingsGroup>)

/** A number key's accepted values: whole (or `decimals` places), from min to max. */
export interface ConduitNumberRange {
  min: number
  max: number
  decimals?: number
}

/** One row of docs/CONFIGURATION.md. */
export interface ConduitSettingDoc {
  /**
   * Who sets it: a store owner in the app's settings file (shop.config.ts /
   * sell.config.ts), or an integrator in `advanced`.
   */
  who: "store setting" | "advanced"
  /** The environment variable that replaces it, when one does. */
  env?: string
  /** The values it accepts. A number range here is also what `advanced` validates. */
  range: string | ConduitNumberRange
  /** What it does, in a sentence. */
  what: string
}

const ms = (min: number, max: number): ConduitNumberRange => ({ min, max })

/**
 * The integrator tuning ranges, read by `defineConduitConfig` to validate
 * `advanced` and by the document generator. Keyed like the rows below.
 */
export const CONDUIT_ADVANCED_RANGES = {
  "advanced.relays.publishTimeoutMs.standard": ms(1_000, 60_000),
  // A critical publish (an order) runs one round at `critical` and a retry at
  // `criticalRetry` inside the order's 30-second delivery lease: raising them
  // could let the lease lapse mid-send, so an order still being sent would
  // look unsent and could be discarded. They may only be lowered.
  "advanced.relays.publishTimeoutMs.critical": ms(1_000, 10_000),
  "advanced.relays.publishTimeoutMs.criticalRetry": ms(1_000, 15_000),
  "advanced.relays.publicRead.connectTimeoutMs": ms(500, 30_000),
  "advanced.relays.publicRead.fetchTimeoutMs": ms(1_000, 60_000),
  "advanced.wallets.nwcConnectTimeoutsMs": ms(1_000, 60_000),
  "advanced.outbox.orders.retryDelayMs": ms(1_000, 3_600_000),
  "advanced.outbox.orders.foregroundRetryDelayMs": ms(1_000, 600_000),
  "advanced.outbox.listings.retryDelayMs": ms(1_000, 600_000),
  "advanced.outbox.listings.maxRetryDelayMs": ms(1_000, 86_400_000),
  "advanced.identity.profileCacheTtlMs": ms(0, 86_400_000),
  "advanced.identity.profileCacheLimit": ms(100, 100_000),
  "advanced.pricing.rateFetchTimeoutMs": ms(2_000, 30_000),
} as const satisfies Record<string, ConduitNumberRange>

const store = (range: string, what: string): ConduitSettingDoc => ({
  who: "store setting",
  range,
  what,
})
const advanced = (
  key: keyof typeof CONDUIT_ADVANCED_RANGES,
  what: string
): [string, ConduitSettingDoc] => [
  key,
  { who: "advanced", range: CONDUIT_ADVANCED_RANGES[key], what },
]

/** Every key of `CONDUIT_CONFIG_DEFAULTS`, described; keyed by its dotted path. */
export const CONDUIT_CONFIG_DOCS: Readonly<Record<string, ConduitSettingDoc>> =
  deepFreeze({
    "app.name": store(
      "non-empty text",
      "The store name used in interface text."
    ),
    "app.shopUrl": store(
      "http(s) origin or null",
      "The shop's public address: canonical and share links, the public zap note, the shop's NIP-89 handler."
    ),
    "app.sellerAppUrl": store(
      "http(s) origin or null",
      "The seller app's address; order notifications link to its order page."
    ),
    "app.clientTag": store(
      '1-128 letters, digits, ".", "_", "-"',
      "The Nostr `client` tag value and default NIP-89 d-tag. Default: `app.name` in lowercase with dashes."
    ),
    "app.previewHostPairs": store(
      "[shop host, seller host] pairs",
      "Preview deployments; links between the two apps stay inside their pair."
    ),
    "app.stagingHosts": store(
      "lowercase host names",
      "Staging deployments, where the validated-order compatibility lane may run."
    ),
    "app.bugReportUrl": store(
      "http(s) URL or null",
      "The page \"Report a Bug\" opens. Unset: the build's source repository's new-issue page, if any."
    ),
    "catalog.defaultSource": store(
      '"following", "curated", "combined"',
      "The catalog source a shopper starts on."
    ),
    "catalog.curatedMerchantPubkeys": store(
      "hex or npub keys",
      "The app's curated seller list."
    ),
    "checkout.flows": store(
      '1-2 of "pay_now", "order_first"',
      "The checkout flows the shop offers; a guest can only pay now."
    ),
    "checkout.guest.enabled": store(
      "true / false",
      "Whether a visitor who is not signed in may check out."
    ),
    "checkout.guest.requirePhone": store(
      "true / false",
      "Whether a guest must give a phone number as well as an email."
    ),
    "checkout.underpaymentTolerancePercent": store(
      "0-10, one decimal",
      "How far a fiat-priced line's sats quote may trail the seller's current rate (seller app governs acceptance)."
    ),
    "checkout.limits.maxLines": store(
      `1-${CHECKOUT_INTENT_MAX_ITEMS} (ceiling)`,
      "Most lines a checkout link may carry."
    ),
    "checkout.limits.maxQuantityPerLine": store(
      `1-${CHECKOUT_INTENT_MAX_QUANTITY_PER_LINE} (ceiling)`,
      "Most units of one product a checkout link may carry."
    ),
    "tips.enabled": store(
      "true / false",
      'Whether the apps show "Leave a Tip"; needs `lightningAddress` and `recipientPubkey`.'
    ),
    "tips.lightningAddress": store(
      "name@domain or null",
      "The Lightning address tips are paid to."
    ),
    "tips.recipientPubkey": store(
      "64-char hex or null",
      "The tip recipient's Nostr key, named in zap requests and receipts."
    ),
    "tips.message": store(
      "non-empty text",
      "The public note of a signed-in shopper's zap. Default: `Supporting <app.name>.`."
    ),
    "tips.minSats": store(`1-${TIP_MAX_SATS} sats`, "The smallest tip."),
    "tips.presetsSats": store(
      `1-6 different amounts, minSats-${TIP_MAX_SATS}`,
      "The tip buttons, in order; the first is preselected."
    ),
    "pricing.rateMaxAgeMs": store(
      "30000-3600000 ms",
      "How old an exchange rate may be before prices converted with it are stale."
    ),
    "pricing.rateSources": store(
      "known source ids, with a BTC/USD source",
      "The built-in exchange-rate sources the apps may ask."
    ),
    "inventory.lowStockBuffer": store(
      `0-${MAX_STOCK}`,
      'Shop: a purchase leaving fewer units than this is sent as an order first ("Send order"); 0 is off.'
    ),
    "inventory.lowStockWarning": store(
      `0-${MAX_STOCK}`,
      "Seller app: the `<n> left` warning at or below this many units; 0 is off."
    ),
    "listing.currencies": store(
      "supported price currencies",
      "The currencies the product and shipping editors offer, in order."
    ),
    "listing.defaultCurrency": store(
      "one of `listing.currencies`",
      'The currency a new product starts in. Default "USD", or the first currency.'
    ),
    "listing.tags.min": store("0 to `max`", "Fewest distinct tags to publish."),
    "listing.tags.max": store(
      `\`min\` (at least 1) to ${MAX_PRODUCT_TAG_COUNT} (ceiling)`,
      "Most tags."
    ),
    "listing.tags.maxLength": store(
      `1-${MAX_PRODUCT_TAG_LENGTH} (ceiling)`,
      "Longest tag, in characters."
    ),
    "listing.tags.recommended.min": store(
      "`min` to `max`",
      "Low end of the tag count the editor suggests."
    ),
    "listing.tags.recommended.max": store(
      "`recommended.min` to `max`",
      "High end of the tag count the editor suggests."
    ),
    "listing.variations.maxAxes": store(
      `1-${MAX_PRODUCT_VARIATION_AXES} (ceiling)`,
      "Most options (size, colour, ...) per listing."
    ),
    "listing.variations.maxCombinations": store(
      `1-${MAX_PRODUCT_VARIATION_COUNT} (ceiling)`,
      "Most combinations of option values, and values per option."
    ),
    "listing.variations.maxValueLength": store(
      `1-${MAX_PRODUCT_VARIATION_VALUE_LENGTH} (ceiling)`,
      "Longest option value, in characters."
    ),
    "shipping.blockedCountries": store(
      "ISO codes, keeping the locked ones",
      "Countries no destination list offers; the locked ones can not be removed."
    ),
    "shipping.strictAddressCountries": store(
      "subset of US, CA, GB, AU, NZ",
      "Shop: countries whose delivery addresses are checked strictly; [] turns the strict checks off."
    ),
    "browse.pageSizes.products": store(
      `1-${BROWSE_PAGE_SIZE_MAX} (ceiling)`,
      'Products a page shows at first, and each "Show more" adds.'
    ),
    "browse.pageSizes.sellers": store(
      `1-${BROWSE_PAGE_SIZE_MAX} (ceiling)`,
      'Sellers a page shows at first, and each "Show more" adds.'
    ),
    "search.minRemoteQueryLength": store(
      "2-10",
      "The shortest query searched on relays; shorter ones search this device only."
    ),
    "search.accountCandidateLimit": store(
      `1-${ACCOUNT_SEARCH_CANDIDATE_MAX} (ceiling)`,
      "Accounts one account search asks for."
    ),
    "search.profileResults": store(
      "1 to `accountCandidateLimit`",
      "Account suggestions shown."
    ),
    "profile.maxLengths.name": store(
      `1-${PROFILE_FIELD_MAX_LENGTHS.name} (ceiling)`,
      "Longest profile name."
    ),
    "profile.maxLengths.displayName": store(
      `1-${PROFILE_FIELD_MAX_LENGTHS.displayName} (ceiling)`,
      "Longest display name."
    ),
    "profile.maxLengths.about": store(
      `1-${PROFILE_FIELD_MAX_LENGTHS.about} (ceiling)`,
      'Longest "about" text.'
    ),
    "profile.maxLengths.nip05": store(
      `1-${PROFILE_FIELD_MAX_LENGTHS.nip05} (ceiling)`,
      "Longest NIP-05 address."
    ),
    "profile.maxLengths.lud16": store(
      `1-${PROFILE_FIELD_MAX_LENGTHS.lud16} (ceiling)`,
      "Longest Lightning address."
    ),
    "messages.maxAttachmentBytes": store(
      `1024-${MAX_PRIVATE_FILE_BYTES} bytes (ceiling)`,
      "The largest file this app attaches to a private message; others' files are read up to the ceiling."
    ),
    "media.fallbackServer": {
      ...store(
        "public https origin or null",
        "The Blossom server an upload uses when the uploader has chosen none."
      ),
      env: "VITE_BLOSSOM_SERVER_URL",
    },
    "trust.verifyUrl": store(
      "public https URL or null",
      "The trust-signals endpoint asked whether a seller's NIP-05 is verified; null asks no one."
    ),
    ...Object.fromEntries([
      advanced(
        "advanced.relays.publishTimeoutMs.standard",
        "How long an ordinary publish waits for relays."
      ),
      advanced(
        "advanced.relays.publishTimeoutMs.critical",
        "How long a critical-delivery publish (an order) waits; at most the default, so a round and its retry fit the order's 30 s delivery lease."
      ),
      advanced(
        "advanced.relays.publishTimeoutMs.criticalRetry",
        "How long the retry of a critical publish, or a publish that authenticates to the relay, waits."
      ),
      advanced(
        "advanced.relays.publicRead.connectTimeoutMs",
        "Connect timeout of a public relay read that names none."
      ),
      advanced(
        "advanced.relays.publicRead.fetchTimeoutMs",
        "Fetch timeout of a public relay read that names none."
      ),
      advanced(
        "advanced.wallets.nwcConnectTimeoutsMs",
        "NWC relay connect attempts before a payment, one timeout each (1-5 of them); a wallet check uses the first."
      ),
      advanced(
        "advanced.outbox.orders.retryDelayMs",
        "When an undelivered order is tried again."
      ),
      advanced(
        "advanced.outbox.orders.foregroundRetryDelayMs",
        "When an order delivery started on screen is tried again."
      ),
      advanced(
        "advanced.outbox.listings.retryDelayMs",
        "First retry delay of a listing delivery; it doubles on each miss."
      ),
      advanced(
        "advanced.outbox.listings.maxRetryDelayMs",
        "The longest listing retry delay (at least `retryDelayMs`)."
      ),
      advanced(
        "advanced.identity.profileCacheTtlMs",
        "How long a cached profile is used without a relay read."
      ),
      advanced(
        "advanced.identity.profileCacheLimit",
        "Profiles kept on this device when the cache is pruned (pruning starts 500 above it)."
      ),
      advanced(
        "advanced.pricing.rateFetchTimeoutMs",
        "How long an exchange-rate fetch may take: per source for checkout's signed feed, all sources together for the shown prices."
      ),
    ]),
  })
