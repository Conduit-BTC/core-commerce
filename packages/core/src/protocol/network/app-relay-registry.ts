import type { ProductCatalogSourceMode } from "../catalog/catalog-perspective-authors"

export type RelayBucketId =
  | "app_backplane"
  | "core_public_fallback"
  | "commerce_discovery"
  | "search_index"
  | "dm_declaration_discovery"
  | "commerce_dm_fallback"
  | "dm_inbox_default"
  | "dm_compatibility_order"
  | "zap_public"

export interface RelayBucketConfig {
  id: RelayBucketId
  label: string
  relayUrls: string[]
}

export type AppRelayNip65Mode = "read_write" | "write" | null
export const APP_RELAY_REGISTRY_VERSION = 7

/**
 * One transparent, code-owned app relay. These records are product
 * defaults, not claims about a user's signed NIP-65 or kind-10050 choices.
 */
export interface AppRelayDefinition {
  url: string
  fallbackName: string
  fallbackIconUrl?: string
  read: boolean
  write: boolean
  commerce: boolean
  privateInbox: boolean
  /** Curated operator identity, independent of advertised relay capabilities. */
  operator?: string
  /** A membership decision can precede qualification of an executable role. */
  qualificationNote?: string
  /** Relay settings label this relay "Secondary relay". Default false. */
  secondary?: boolean
  nip65Preset: AppRelayNip65Mode
  nip17Preset: boolean
}

/**
 * A way to check out: pay at checkout ("pay_now"), or send the order and pay
 * the invoice the merchant sends afterwards ("order_first").
 */
export type ConduitCheckoutFlow = "pay_now" | "order_first"

/**
 * A built-in exchange-rate source. BTC/USD: "mempool" (mempool.space),
 * "coinbase", "kraken". Fiat per USD: "frankfurter", "exchange-rate-api"
 * (open.er-api.com), "floatrates", "ecb".
 */
export type PricingRateSourceId =
  | "mempool"
  | "coinbase"
  | "kraken"
  | "frankfurter"
  | "exchange-rate-api"
  | "floatrates"
  | "ecb"

/** The resolved configuration every part of core reads. */
export interface ConduitConfig {
  e2eRelayIsolationEnabled: boolean
  appRelayRegistryVersion: number
  relayUrl: string
  defaultRelays: string[]
  appRelayDefinitions: AppRelayDefinition[]
  appReadRelayUrls: string[]
  appCommerceRelayUrls: string[]
  appBackplaneRelayUrls: string[]
  appWriteRelayUrls: string[]
  commerceRelayUrls: string[]
  publicRelayUrls: string[]
  corePublicFallbackRelayUrls: string[]
  commerceDiscoveryRelayUrls: string[]
  searchIndexRelayUrls: string[]
  dmDeclarationDiscoveryRelayUrls: string[]
  commerceDmFallbackRelayUrls: string[]
  dmInboxDefaultRelayUrls: string[]
  dmCompatibilityOrderRelayUrls: string[]
  /** Relays a remote signer is paired over (Nostr Connect); one to three. */
  pairingRelayUrls: string[]
  /**
   * Relays of earlier deployments that an order staged on this device may
   * still name: validation of staged compatibility wraps only.
   */
  historicalOrderRelayUrls: string[]
  /** Relays the app no longer uses; left out of every relay list. */
  retiredRelayUrls: string[]
  /** Redeploy-controlled flag for the validated-order compatibility lane. */
  dmCompatibilityOrderRoutingEnabled: boolean
  zapRelayUrls: string[]
  cacheApiUrl: string | null
  lightningNetwork: "mainnet" | "signet" | "testnet" | "mock"
  nip89RelayHint: string
  nip89MarketPubkey: string | null
  nip89MerchantPubkey: string | null
  nip89MarketDTag: string
  nip89MerchantDTag: string
  checkoutPricingPolicy: "signed-v1" | "invoice-historical-1pct-v1"
  /**
   * A fixed BTC/USD rate, and fiat rates per USD as JSON, used instead of
   * the rate providers (local development). "" when not set.
   */
  fixedRates: { btcUsd: string; fiatUsd: string }
  /** The build the app runs (About page, bug reports, deployment links). */
  build: {
    appVersion: string
    commitSha: string | null
    shortCommitSha: string | null
    branch: string | null
    buildTime: string | null
    /** The app's source repository; "" when the build names none. */
    sourceUrl: string
    releaseChannel: string
    deploymentProfile: string
    publicConfigDigest: string | null
    publicFeatures: {
      dmCompatibilityOrderRoutingEnabled: boolean
      /** Whether an existing account may sign in with its secret key. */
      localKeySignerEnabled: boolean
    }
  }
  app: {
    /** The store name used in interface text. */
    name: string
    /** The shop's public origin (https://host), or null when not set. */
    shopUrl: string | null
    /** The seller app's origin, or null when not set. */
    sellerAppUrl: string | null
    /** The value the shop puts in Nostr `client` tags. */
    clientTag: string
    /** Preview deployments as [shop host, seller app host] pairs. */
    previewHostPairs: Array<readonly [string, string]>
    /** Hosts of staging deployments. */
    stagingHosts: string[]
    /** The new-issue page bug reports open, or null when there is none. */
    bugReportUrl: string | null
  }
  catalog: {
    /** The catalog source a shopper starts on. */
    defaultSource: ProductCatalogSourceMode
    /** The app's curated seller list (hex public keys). */
    curatedMerchantPubkeys: string[]
  }
  checkout: {
    /** The checkout flows the buyer app offers. Never empty. */
    flows: ConduitCheckoutFlow[]
    guest: {
      /** Whether a visitor who is not signed in may check out. */
      enabled: boolean
      /** Whether a guest must give a phone number as well as an email. */
      requirePhone: boolean
    }
    /**
     * How far, in percent (0 to 10), a fiat-priced order line's sats quote
     * may trail its conversion at the seller's current rate.
     */
    underpaymentTolerancePercent: number
    /** Checkout links: most lines, and most units per line. */
    limits: { maxLines: number; maxQuantityPerLine: number }
  }
  pricing: {
    /** How old an exchange rate may be for pricing, in milliseconds. */
    rateMaxAgeMs: number
    /** The built-in exchange-rate sources the app may ask. Never empty. */
    rateSources: PricingRateSourceId[]
  }
  inventory: {
    /** Checkout sends the order first when a purchase leaves fewer units; 0 is off. */
    lowStockBuffer: number
    /** The seller app warns at or below this many units; 0 is off. */
    lowStockWarning: number
  }
  /** The seller app's listing rules; each at or below its ceiling. */
  listing: {
    /** Price currencies the product and shipping editors offer. Never empty. */
    currencies: string[]
    /** The currency new products and shipping policies start in. */
    defaultCurrency: string
    tags: {
      /** Fewest distinct tags a listing may publish with. */
      min: number
      /** Most tags a listing may carry. */
      max: number
      /** Longest tag, in characters. */
      maxLength: number
      /** The tag count the editor suggests, within [min, max]. */
      recommended: { min: number; max: number }
    }
    variations: {
      /** Most options (size, colour, ...) per listing. */
      maxAxes: number
      /** Most combinations, and values per option. */
      maxCombinations: number
      /** Longest option value, in characters. */
      maxValueLength: number
    }
  }
  shipping: {
    /** ISO country codes no one can choose as a destination. */
    blockedCountries: string[]
    /** Countries whose postal codes are checked against their format. */
    strictAddressCountries: string[]
  }
  browse: {
    /** How many products and sellers a page shows, and each "more" adds. */
    pageSizes: { products: number; sellers: number }
  }
  search: {
    /** Shortest query sent to relays; shorter ones search this device only. */
    minRemoteQueryLength: number
    /** Accounts one account search asks for. */
    accountCandidateLimit: number
    /** Account suggestions shown. */
    profileResults: number
  }
  profile: {
    /** Longest value per profile field, each at or below its ceiling. */
    maxLengths: {
      name: number
      displayName: number
      about: number
      nip05: number
      lud16: number
    }
  }
  messages: {
    /** Largest private attachment this app sends, in bytes. */
    maxAttachmentBytes: number
  }
  tips: {
    /** Whether the apps show the "Leave a Tip" entry. */
    enabled: boolean
    /** The Lightning address tips are paid to; never null when enabled. */
    lightningAddress: string | null
    /** The tip recipient's Nostr public key (hex); never null when enabled. */
    recipientPubkey: string | null
    /** The public note of a signed-in shopper's zap. */
    message: string
    /** The smallest tip, in sats. */
    minSats: number
    /** The amounts offered as buttons, in sats; the first is preselected. */
    presetsSats: number[]
  }
  media: {
    /**
     * The Blossom server an upload uses when the uploader has chosen none
     * (https origin), or null: they must choose one first.
     */
    fallbackServer: string | null
  }
  trust: {
    /**
     * The trust-signals endpoint asked whether a seller's NIP-05 is verified
     * by its provider's network, or null: not asked.
     */
    verifyUrl: string | null
  }
  /** Integrator tuning (`advanced` in `defineConduitConfig`); see config-defaults.ts. */
  advanced: {
    relays: {
      /** Publish timeouts, in milliseconds: standard, critical, and a critical retry. */
      publishTimeoutMs: {
        standard: number
        critical: number
        criticalRetry: number
      }
      /** Public relay reads that name no timeouts of their own, in milliseconds. */
      publicRead: { connectTimeoutMs: number; fetchTimeoutMs: number }
    }
    wallets: {
      /** NWC relay connect attempts before a payment, in milliseconds each. */
      nwcConnectTimeoutsMs: number[]
    }
    outbox: {
      /** Order delivery retry delays, in milliseconds. */
      orders: { retryDelayMs: number; foregroundRetryDelayMs: number }
      /** Listing delivery retry delay and its backoff cap, in milliseconds. */
      listings: { retryDelayMs: number; maxRetryDelayMs: number }
    }
    identity: {
      /** How long a cached profile is used without a relay read, in milliseconds. */
      profileCacheTtlMs: number
      /** Profiles kept on this device when the cache is pruned. */
      profileCacheLimit: number
    }
    pricing: {
      /** How long one exchange-rate fetch may take, in milliseconds. */
      rateFetchTimeoutMs: number
    }
  }
}

/**
 * Normal form of a relay URL written in configuration: a scheme is added when
 * missing, http(s) becomes ws(s), and query, fragment and trailing slashes
 * are dropped. Returns null for anything that is not a relay URL.
 */
export function normalizeConfiguredRelayUrl(input: string): string | null {
  const trimmed = input.trim()
  if (!trimmed) return null

  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
      ? trimmed
      : `wss://${trimmed}`
    const parsed = new URL(withScheme)
    if (parsed.protocol === "http:") parsed.protocol = "ws:"
    if (parsed.protocol === "https:") parsed.protocol = "wss:"
    if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") return null
    if (!parsed.hostname) return null

    parsed.hash = ""
    parsed.search = ""
    const pathname =
      parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, "")
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${pathname}`
  } catch {
    return null
  }
}

/**
 * Normalised relay URLs in first-seen order, without duplicates, invalid
 * entries or members of `excluded` (compared in normal form).
 */
export function uniqueConfiguredRelayUrls(
  urls: readonly string[],
  excluded: ReadonlySet<string> = new Set()
): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const url of urls) {
    const normalized = normalizeConfiguredRelayUrl(url)
    if (!normalized) continue
    if (excluded.has(normalized)) continue
    if (seen.has(normalized)) continue
    seen.add(normalized)
    out.push(normalized)
  }
  return out
}
