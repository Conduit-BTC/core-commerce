import type { ProductCatalogSourceMode } from "./protocol/catalog/catalog-perspective-authors"
import {
  APP_RELAY_REGISTRY_VERSION,
  uniqueConfiguredRelayUrls as uniqueRelayUrlsExcluding,
  normalizeConfiguredRelayUrl,
  type AppRelayDefinition,
  type ConduitCheckoutFlow,
  type ConduitConfig,
  type PricingRateSourceId,
  type RelayBucketConfig,
} from "./protocol/network/app-relay-registry"
import { HEX_64 as HEX_PUBKEY_PATTERN } from "./protocol/kernel/hex"
import { normalizePubkey } from "./protocol/kernel/pubkey"
import { isValidLud16Address } from "./protocol/checkout/lightning-invoice"
import { normalizeRepositoryUrl } from "./protocol/kernel/format"
import { SUPPORTED_PRODUCT_PRICE_CURRENCIES } from "./protocol/pricing"
import { isCountryCode } from "./protocol/shipping/countries"
import { STRICT_ADDRESS_COUNTRY_CODES } from "./protocol/shipping/address-validation"
import { PROFILE_SEARCH_MIN_NETWORK_QUERY_LENGTH } from "./protocol/identity/profile-search-ranking"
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
  CONDUIT_ADVANCED_RANGES,
  CONDUIT_CONFIG_DEFAULTS as DEFAULTS,
  type ConduitNumberRange,
} from "./config-defaults"
import { normalizeBlossomServerRoot } from "./protocol/identity/media-server-list"
import { normalizePublicHttpsUrl } from "./protocol/network/network-target-safety"

// Configuration for @conduit-markets/core.
//
// Core reads no environment. An app turns its own environment into a typed
// object with `defineConduitConfig` and hands it over with `configure`, first
// thing in its entry file. Until then every read of `config` throws.
//
// Core names no relay, host or service of its own: every relay role is
// derived from `network.defaultRelay` and the optional lists beside it, and
// each service (media server, trust provider) is off until the app names it.
// An app writes its relays in its config file (shop.config.ts /
// sell.config.ts, `network`) and its environment may add to them; see
// `conduitAppConfigInput`.
//
// The store settings (`ConduitSettingsInput`: store name and links, catalog,
// checkout, tips and their recipient, pricing, inventory, listing rules,
// shipping, browse, search, profile and message limits, media, trust) are
// plain values an app writes in code, not environment variables. Each has a
// neutral default, so an app passes only the ones it changes.

export {
  APP_RELAY_REGISTRY_VERSION,
  type AppRelayDefinition,
  type AppRelayNip65Mode,
  type ConduitCheckoutFlow,
  type ConduitConfig,
  type PricingRateSourceId,
  type RelayBucketConfig,
  type RelayBucketId,
} from "./protocol/network/app-relay-registry"

const CONFIG_ERROR_PREFIX = "@conduit-markets/core config:"
const RELAY_DEBUG_BANNER = "RELAY MAP"

function parseRelayList(raw: string): string[] {
  return uniqueRelayUrlsExcluding(raw.split(","))
}

export function resolveE2eRelayIsolation(
  mode: string,
  rawRelayUrl: string
): string[] {
  if (!rawRelayUrl.trim()) return []
  if (mode !== "mock") {
    throw new Error("VITE_E2E_RELAY_URL is only allowed in Vite mock mode")
  }

  const relayUrls = uniqueRelayUrlsExcluding([rawRelayUrl])
  if (relayUrls.length !== 1) {
    throw new Error("VITE_E2E_RELAY_URL must contain one valid relay URL")
  }
  const hostname = new URL(relayUrls[0]).hostname
  if (!new Set(["127.0.0.1", "localhost", "[::1]"]).has(hostname)) {
    throw new Error("VITE_E2E_RELAY_URL must use a loopback host")
  }
  if (!relayUrls[0].startsWith("ws://")) {
    throw new Error("VITE_E2E_RELAY_URL must use ws:// on a loopback host")
  }
  return relayUrls
}

export function applyE2eRelayIsolation(
  input: ConduitConfig,
  relayUrls: readonly string[],
  publicZapReceiptHints = false
): ConduitConfig {
  if (publicZapReceiptHints && relayUrls.length === 0) {
    throw new Error("Public E2E zap receipt hints require relay isolation")
  }
  if (relayUrls.length === 0) return input
  if (relayUrls.length !== 1) {
    throw new Error("E2E relay isolation requires exactly one relay")
  }
  const isolatedRelayUrls = [...relayUrls]
  const relayUrl = isolatedRelayUrls[0]
  return {
    ...input,
    e2eRelayIsolationEnabled: true,
    appRelayRegistryVersion: APP_RELAY_REGISTRY_VERSION,
    relayUrl,
    defaultRelays: [...isolatedRelayUrls],
    appRelayDefinitions: [
      {
        url: relayUrl,
        fallbackName: "E2E relay",
        read: true,
        write: true,
        commerce: true,
        privateInbox: true,
        nip65Preset: "read_write",
        nip17Preset: true,
      },
    ],
    appReadRelayUrls: [...isolatedRelayUrls],
    appCommerceRelayUrls: [...isolatedRelayUrls],
    appBackplaneRelayUrls: [...isolatedRelayUrls],
    appWriteRelayUrls: [...isolatedRelayUrls],
    commerceRelayUrls: [...isolatedRelayUrls],
    publicRelayUrls: [...isolatedRelayUrls],
    corePublicFallbackRelayUrls: [...isolatedRelayUrls],
    commerceDiscoveryRelayUrls: [...isolatedRelayUrls],
    searchIndexRelayUrls: [...isolatedRelayUrls],
    dmDeclarationDiscoveryRelayUrls: [...isolatedRelayUrls],
    commerceDmFallbackRelayUrls: [...isolatedRelayUrls],
    dmInboxDefaultRelayUrls: [...isolatedRelayUrls],
    dmCompatibilityOrderRelayUrls: [...isolatedRelayUrls],
    // Remote-signer pairing stays on the local relay too: a signer that cannot
    // reach it does not pair, rather than the app opening a public relay.
    pairingRelayUrls: [...isolatedRelayUrls],
    // Receipt hints in a signed request are not permission for network access.
    // The dedicated public-zap rehearsal still blocks all public transports.
    zapRelayUrls: publicZapReceiptHints
      ? [...input.zapRelayUrls]
      : [...isolatedRelayUrls],
    nip89RelayHint: relayUrl,
  }
}

export function resolveE2ePublicZapReceiptHints(
  mode: string,
  relayUrls: readonly string[],
  raw: string
): boolean {
  const flag = raw.trim()
  if (!flag || flag === "false") return false
  if (flag !== "true" || mode !== "mock" || relayUrls.length !== 1) {
    throw new Error(
      "Public E2E zap receipt hints require explicit mock relay isolation"
    )
  }
  resolveE2eRelayIsolation(mode, relayUrls[0])
  return true
}

/**
 * Fail closed when trusted build metadata and the host receiving the compiled
 * bundle disagree. This guards accidental profile drift; it does not replace
 * Cloudflare release-access controls. `productionHostnames` are the hosts of
 * the store's own URLs (exact match), `stagingHostnames` the hosts of its
 * staging deployments (the host or a subdomain of it).
 */
export function resolveDmCompatibilityOrderRoutingEnabled(input: {
  profileEnabled: boolean
  deploymentProfile: string
  runtimeHostname?: string | null
  productionHostnames?: readonly string[]
  stagingHostnames?: readonly string[]
}): boolean {
  if (!input.profileEnabled) return false

  const deploymentProfile = input.deploymentProfile.trim().toLowerCase()
  const runtimeHostname = (input.runtimeHostname ?? "")
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "")

  if (input.productionHostnames?.includes(runtimeHostname)) {
    return deploymentProfile === "production"
  }

  if (
    input.stagingHostnames?.some(
      (projectHostname) =>
        runtimeHostname === projectHostname ||
        runtimeHostname.endsWith(`.${projectHostname}`)
    )
  ) {
    return deploymentProfile === "staging"
  }

  return true
}

function formatRelayDebugList(relays: readonly string[]): string {
  return relays.length > 0
    ? relays.map((url) => `  - ${url}`).join("\n")
    : "  - (none)"
}

function formatInlineRelayDebugList(relays: readonly string[]): string {
  return relays.length > 0 ? relays.join(", ") : "(none)"
}

function formatEnvRelayDebugSource(input: {
  label: string
  raw: string
  relays: readonly string[]
}): string {
  return [
    `  ${input.label}`,
    `    raw: ${input.raw.trim() || "(empty)"}`,
    `    normalized: ${formatInlineRelayDebugList(input.relays)}`,
  ].join("\n")
}

function logRelayDebugConfig(input: {
  configFileRelays: readonly string[]
  envSources: readonly {
    label: string
    raw: string
    relays: readonly string[]
  }[]
  resolved: {
    relayUrl: string
    defaultRelays: readonly string[]
    appReadRelayUrls: readonly string[]
    appCommerceRelayUrls: readonly string[]
    appBackplaneRelayUrls: readonly string[]
    appWriteRelayUrls: readonly string[]
    publicRelayUrls: readonly string[]
    commerceRelayUrls: readonly string[]
    corePublicFallbackRelayUrls: readonly string[]
    commerceDiscoveryRelayUrls: readonly string[]
    searchIndexRelayUrls: readonly string[]
    dmDeclarationDiscoveryRelayUrls: readonly string[]
    commerceDmFallbackRelayUrls: readonly string[]
    dmInboxDefaultRelayUrls: readonly string[]
    zapRelayUrls: readonly string[]
    build: { sourceUrl: string }
  }
}): void {
  if (typeof window === "undefined") return

  const sourceUrl = normalizeRepositoryUrl(input.resolved.build.sourceUrl)
  console.log(
    [
      RELAY_DEBUG_BANNER,
      "",
      "Config file relays:",
      formatRelayDebugList(input.configFileRelays),
      "",
      "Env relay vars loaded by this build:",
      ...input.envSources.map(formatEnvRelayDebugSource),
      "",
      "Resolved relay config:",
      `  relayUrl hint: ${input.resolved.relayUrl}`,
      "  appReadRelayUrls:",
      formatRelayDebugList(input.resolved.appReadRelayUrls),
      "  appCommerceRelayUrls:",
      formatRelayDebugList(input.resolved.appCommerceRelayUrls),
      "  appBackplaneRelayUrls:",
      formatRelayDebugList(input.resolved.appBackplaneRelayUrls),
      "  appWriteRelayUrls:",
      formatRelayDebugList(input.resolved.appWriteRelayUrls),
      "  defaultRelays:",
      formatRelayDebugList(input.resolved.defaultRelays),
      "  publicRelayUrls:",
      formatRelayDebugList(input.resolved.publicRelayUrls),
      "  commerceRelayUrls:",
      formatRelayDebugList(input.resolved.commerceRelayUrls),
      "  corePublicFallbackRelayUrls:",
      formatRelayDebugList(input.resolved.corePublicFallbackRelayUrls),
      "  commerceDiscoveryRelayUrls:",
      formatRelayDebugList(input.resolved.commerceDiscoveryRelayUrls),
      "  searchIndexRelayUrls:",
      formatRelayDebugList(input.resolved.searchIndexRelayUrls),
      "  dmDeclarationDiscoveryRelayUrls:",
      formatRelayDebugList(input.resolved.dmDeclarationDiscoveryRelayUrls),
      "  commerceDmFallbackRelayUrls:",
      formatRelayDebugList(input.resolved.commerceDmFallbackRelayUrls),
      "  dmInboxDefaultRelayUrls:",
      formatRelayDebugList(input.resolved.dmInboxDefaultRelayUrls),
      "  zapRelayUrls:",
      formatRelayDebugList(input.resolved.zapRelayUrls),
      ...(sourceUrl
        ? ["", `Have feedback? Submit an issue: ${sourceUrl}/issues`]
        : []),
    ].join("\n")
  )
}

/** Relay settings an app passes to `defineConduitConfig`. */
export interface ConduitNetworkConfigInput {
  /**
   * Required. The one relay the app cannot run without: buyers and merchants
   * who have no private inbox get one here, so the two sides can always reach
   * each other. With no `appRelays` it is also the whole relay registry.
   */
  defaultRelay: string
  /**
   * Optional. A second relay (one wss:// URL) listed beside the default relay
   * in the private inboxes core sets up. Ignored when it is the default relay.
   */
  secondInboxRelay?: string
  /**
   * The app's relay registry. The read, write, commerce and search lists and
   * the relays searched for older private messages are derived from it; new
   * private inboxes are not (see `defaultRelay`). Default: the default relay
   * in every role.
   */
  appRelays?: readonly AppRelayDefinition[]
  /** Relays the app operator runs. Default: the default relay. */
  backplaneRelays?: readonly string[]
  /** Relays named in public zap requests. Default: the default relay. */
  zapRelays?: readonly string[]
  /**
   * Relays a remote signer is paired over (Nostr Connect, NIP-46): the
   * pairing link names them and the app waits there for the signer's answer.
   * One to three wss:// URLs; the first is the one a signer is told first.
   * Default: the default relay.
   */
  pairingRelays?: readonly string[]
  /**
   * Relays of earlier deployments that an order staged on this device may
   * still name. A validated-order compatibility wrap staged before the
   * current registry is retried only when every relay it names is in this
   * list and one of them is a backplane or retired relay. Validation only:
   * nothing new is sent to these relays because they are listed here.
   * Default: none.
   */
  historicalOrderRelays?: readonly string[]
  /**
   * Relays the app no longer uses. They are left out of every relay list
   * above and of the lists the environment adds, wherever they are written.
   * Default: none.
   */
  retiredRelays?: readonly string[]
  /** Single-relay hint kept for older call sites. Default: the first backplane relay. */
  relayUrl?: string
  /** Extra general-purpose read relays. */
  additionalDefaultRelays?: readonly string[]
  /** Extra relays that receive app writes. */
  additionalAppWriteRelays?: readonly string[]
  /** Extra public fallback read relays. */
  additionalPublicRelays?: readonly string[]
  /** Extra relays that receive commerce events. */
  additionalCommerceRelays?: readonly string[]
  /** Relay named in NIP-89 client tags. Default: the first write relay. */
  nip89RelayHint?: string
}

/**
 * Store settings an app passes to `defineConduitConfig`. Every key is
 * optional; left out, it keeps the default named in its comment.
 */
export interface ConduitSettingsInput {
  app?: {
    /** The store name used in interface text. Default "My Shop". */
    name?: string
    /**
     * The shop's public address, an http(s) origin such as
     * "https://shop.example.com". Used for canonical and share links, the
     * public zap note and the shop's NIP-89 handler. Default: none (those
     * links are left out).
     */
    shopUrl?: string | null
    /**
     * The seller app's address, an http(s) origin. Order notifications sent
     * to a seller link to its order page there. Default: none (no link).
     */
    sellerAppUrl?: string | null
    /**
     * The value the shop puts in Nostr `client` tags, and the default d-tag
     * of its NIP-89 handler: letters, digits, ".", "_" or "-". Default: the
     * store name in lowercase with "-" between words ("my-shop").
     */
    clientTag?: string
    /**
     * Preview deployments of the shop and the seller app, as
     * [shop host, seller app host] pairs; a host matches itself and its
     * subdomains. Links between the two apps stay inside the pair they were
     * made on. Default: none.
     */
    previewHostPairs?: readonly (readonly [string, string])[]
    /**
     * Hosts of staging deployments (a host matches itself and its
     * subdomains): the validated-order compatibility lane runs there only
     * with the staging deployment profile. Default: none.
     */
    stagingHosts?: readonly string[]
    /**
     * The new-issue page the apps' "Report a Bug" links open, an http(s)
     * URL such as "https://github.com/you/your-shop/issues/new". The report's
     * details (app, route, version, build) are added as query parameters
     * named for a GitHub issue form ("bug_report.yml"). Default: the
     * build's source repository's new-issue page (`build.sourceUrl`
     * + "/issues/new") when the build names one; otherwise none (no link).
     */
    bugReportUrl?: string | null
  }
  catalog?: {
    /**
     * The catalog source a shopper starts on: sellers they follow
     * ("following"), the curated list ("curated"), or both ("combined").
     * "conduit", the earlier name of "curated", is still accepted.
     * Default "combined".
     */
    defaultSource?: ProductCatalogSourceMode | "conduit"
    /**
     * The app's curated seller list, as 64-character lowercase hex public
     * keys or `npub1...` keys (read as hex). Default: empty.
     */
    curatedMerchantPubkeys?: readonly string[]
  }
  checkout?: {
    /**
     * The checkout flows the buyer app offers: "pay_now" (pay at checkout)
     * and "order_first" (send the order, then pay the merchant's invoice).
     * A flow left out is not offered and can not be chosen. At least one;
     * the order of the list has no effect. A guest can only pay now, so
     * without "pay_now" a visitor has to sign in to order. Default: both.
     */
    flows?: readonly ConduitCheckoutFlow[]
    guest?: {
      /**
       * Whether a visitor who is not signed in may check out. When false
       * they are asked to sign in first. Default true.
       */
      enabled?: boolean
      /**
       * Whether a guest must give a phone number as well as an email.
       * Default false.
       */
      requirePhone?: boolean
    }
    /**
     * The seller's allowance for exchange-rate movement on a fiat-priced
     * order, in percent: a line's sats quote may trail its conversion at the
     * seller's current rate by at most this much. Used by order acceptance,
     * the automatic paid check and the invoice suggestion, so the seller
     * app's value governs them. 0: the order must cover the current price
     * exactly. Sats-priced lines always need their exact listed price.
     * Default 10; 0 to 10, a whole number or one decimal (2.5).
     */
    underpaymentTolerancePercent?: number
    /**
     * Limits on a checkout link (a link from another site that fills the
     * cart and opens checkout): a link over either is refused. The cart
     * itself is not limited by these.
     */
    limits?: {
      /** Most lines (products). Default 20; a whole number from 1 to 20. */
      maxLines?: number
      /** Most units of one product. Default 99; a whole number from 1 to 99. */
      maxQuantityPerLine?: number
    }
  }
  pricing?: {
    /**
     * How old an exchange rate may be before prices converted with it are
     * stale, in milliseconds: checkout's quote (pay now refuses a stale one),
     * the seller's price checks (an older rate counts as none) and the prices
     * shown. The rate is fetched again at 80% of this age (at least every
     * 15 s). A shop and its seller app should use the same value.
     * Default 300000 (5 minutes); 30000 (30 s) to 3600000 (1 hour), whole
     * milliseconds.
     */
    rateMaxAgeMs?: number
    /**
     * The built-in exchange-rate sources the apps may ask, by id; each is
     * asked in its fixed order only when the ones before it fail. BTC/USD:
     * "mempool" (mempool.space), "coinbase", "kraken"; fiat per USD:
     * "frankfurter", "exchange-rate-api" (open.er-api.com), "floatrates",
     * "ecb". Checkout under the "signed-v1" pricing policy asks mempool,
     * coinbase, frankfurter and exchange-rate-api only; the other feeds ask
     * mempool, coinbase, kraken, frankfurter, floatrates and ecb. At least
     * one of "mempool" and "coinbase" (or "kraken" when the pricing policy is
     * "invoice-historical-1pct-v1"). Default: all seven, public services
     * not run by any store.
     */
    rateSources?: readonly PricingRateSourceId[]
  }
  inventory?: {
    /**
     * Shop: when a purchase would leave a listing with fewer units than
     * this (stock after the purchase < buffer), checkout does not take
     * payment for that seller's order and sends it first ("Send order"); the
     * buyer reads "Few left: the seller confirms this order first.". Listings
     * without a stock count never trigger it. Only when "order_first" is in
     * `checkout.flows`; otherwise paying at checkout stays as it is.
     * Default 0 (off); a whole number from 0 to 2147483647.
     */
    lowStockBuffer?: number
    /**
     * Seller app: the Products page marks a listing "<n> left" as a warning
     * at or below this many units. 0: no low-stock warning (sold out is
     * still shown). Default 5; a whole number from 0 to 2147483647.
     */
    lowStockWarning?: number
  }
  /** Seller app: what the product editor accepts. */
  listing?: {
    /**
     * The price currencies the product and shipping editors offer, in the
     * order shown: codes from SATS, USD and the other supported fiat
     * currencies (`SUPPORTED_PRODUCT_PRICE_CURRENCIES`). A listing priced in
     * a currency left out can not be published again until its currency is
     * changed. Default: all supported currencies.
     */
    currencies?: readonly string[]
    /**
     * The currency a new product or shipping policy starts in; one of
     * `currencies`. Default "USD", or the first of `currencies` when USD is
     * not among them.
     */
    defaultCurrency?: string
    tags?: {
      /** Fewest distinct tags to publish. Default 3; 0 up to `max`. */
      min?: number
      /** Most tags. Default 24; `min` (at least 1) up to 24. */
      max?: number
      /** Longest tag, in characters. Default 40; 1 to 40. */
      maxLength?: number
      /**
       * The tag count the editor suggests, from `min` to `max`. Default
       * { min: 5, max: 12 }, brought inside [min, max] when those are
       * narrower.
       */
      recommended?: { min?: number; max?: number }
    }
    variations?: {
      /** Most options (size, colour, ...) per listing. Default 3; 1 to 3. */
      maxAxes?: number
      /**
       * Most combinations of option values, and values per option.
       * Default 64; 1 to 64.
       */
      maxCombinations?: number
      /** Longest option value, in characters. Default 40; 1 to 40. */
      maxValueLength?: number
    }
  }
  /** Shop and seller app: shipping destinations and address checks. */
  shipping?: {
    /**
     * Countries no destination list offers, as uppercase ISO codes ("FR").
     * Must keep the locked countries (`LOCKED_BLOCKED_SHIPPING_COUNTRY_CODES`:
     * AF BY CU ER HT IR KP RU SD SS SY TM UA YE), which no store ships to;
     * add codes to block more. Shop: checkout refuses a blocked destination.
     * Seller app: the shipping editors do not offer it. Default: the locked
     * countries.
     */
    blockedCountries?: readonly string[]
    /**
     * Shop: the countries whose delivery addresses are checked strictly (the
     * postal code must match the country's format, and is checked against
     * the state and city). Any other country only gets "Review it carefully
     * before paying". A subset of US, CA, GB, AU, NZ, the countries with
     * postal data. Default: all five.
     */
    strictAddressCountries?: readonly string[]
  }
  /** Shop: the products and sellers pages. */
  browse?: {
    /**
     * How many products and sellers a page shows at first, and how many
     * more "Show more" adds. Default 12 each; a whole number from 1 to 100.
     */
    pageSizes?: { products?: number; sellers?: number }
  }
  /** Shop: account and product search. */
  search?: {
    /**
     * The shortest query searched on relays; a shorter one searches this
     * device only. Default 2; a whole number from 2 to 10.
     */
    minRemoteQueryLength?: number
    /**
     * How many accounts one account search asks for, before the Merchants
     * page removes accounts it already lists. Default 20; from
     * `profileResults` to 24 (what one relay read returns).
     */
    accountCandidateLimit?: number
    /** Account suggestions shown. Default 5; from 1 to `accountCandidateLimit`. */
    profileResults?: number
  }
  /** Shop and seller app: the profile form. */
  profile?: {
    /**
     * The longest value each profile field accepts, in characters, at most
     * the ceiling: name 50, displayName 100, about 500, nip05 100, lud16 100
     * (`PROFILE_FIELD_MAX_LENGTHS`). Default: the ceilings.
     */
    maxLengths?: {
      name?: number
      displayName?: number
      about?: number
      nip05?: number
      lud16?: number
    }
  }
  /** Shop and seller app: private messages. */
  messages?: {
    /**
     * The largest file this app attaches to a private message, in bytes.
     * Files from others are read up to the ceiling, 8388608 (8 MiB).
     * Default 8388608; a whole number from 1024 to 8388608.
     */
    maxAttachmentBytes?: number
  }
  tips?: {
    /**
     * Whether the apps show the "Leave a Tip" entry. When true,
     * `lightningAddress` and `recipientPubkey` are required. When false no tip
     * can be prepared. Default false.
     */
    enabled?: boolean
    /**
     * The Lightning address tips are paid to, "name@domain" (LUD-16): the
     * pay request is read from https://<domain>/.well-known/lnurlp/<name>.
     * Default: none.
     */
    lightningAddress?: string | null
    /**
     * The tip recipient's Nostr public key, 64-character lowercase hex. A
     * signed-in shopper's tip is a public zap: the zap request names this
     * key, and the thank-you waits for a zap receipt that names it too.
     * Default: none.
     */
    recipientPubkey?: string | null
    /**
     * The public note of a signed-in shopper's zap, shown to them before
     * they tip. Default "Supporting <app.name>.".
     */
    message?: string
    /**
     * The smallest tip, in sats. Default 100; a whole number from 1 to
     * 100000000 (1 BTC).
     */
    minSats?: number
    /**
     * The amounts offered as buttons, in sats, in the order shown; the
     * first is preselected. Default [111, 1111, 11111]; 1 to 6 different
     * whole numbers, each from `minSats` to 100000000.
     */
    presetsSats?: readonly number[]
  }
  media?: {
    /**
     * The Blossom media server a seller's image upload (and a file sent in
     * a private message) uses when the uploader has chosen none, an https
     * origin such as "https://blossom.example.com". The app says so before
     * the upload and never adds it to the uploader's own server list. null:
     * no fallback; an uploader must add a media server first. An app built
     * from a template may set it from VITE_BLOSSOM_SERVER_URL. Default: none.
     */
    fallbackServer?: string | null
  }
  trust?: {
    /**
     * A trust-signals endpoint of the Brainstorm kind (Brainstorm's
     * trustSignals API answers this way): the
     * shop posts `{"pubkeys": ["<hex>"]}` to it to learn whether a seller's
     * NIP-05 address is verified by the provider's network, and marks the
     * seller when it is. An https URL. null: the shop asks no one.
     * Default: none.
     */
    verifyUrl?: string | null
  }
}

/** What an app passes to `defineConduitConfig`. */
export interface ConduitConfigInput extends ConduitSettingsInput {
  network: ConduitNetworkConfigInput
  /** Default "mainnet". */
  lightningNetwork?: ConduitConfig["lightningNetwork"]
  cacheApiUrl?: string | null
  /** Default "signed-v1". */
  checkoutPricingPolicy?: ConduitConfig["checkoutPricingPolicy"]
  /** Default: none; the rate providers answer. */
  fixedRates?: Partial<ConduitConfig["fixedRates"]>
  /**
   * The build, as the app's build tooling names it. An unset value reads as
   * unknown (version "0.0.0"); secret-key sign-in is on unless false.
   */
  build?: {
    appVersion?: string
    commitSha?: string
    branch?: string
    buildTime?: string
    sourceUrl?: string
    releaseChannel?: string
    deploymentProfile?: string
    publicConfigDigest?: string
    localKeySignerEnabled?: boolean
  }
  nip89?: {
    marketPubkey?: string | null
    merchantPubkey?: string | null
    /** Default: `app.clientTag`. */
    marketDTag?: string
    /** Default: `app.clientTag` followed by "-merchant". */
    merchantDTag?: string
  }
  /** The validated-order compatibility lane. Off unless given. */
  dmCompatibilityOrderRouting?: {
    profileEnabled: boolean
    deploymentProfile: string
    runtimeHostname?: string | null
  }
  /**
   * Single-relay isolation for local end-to-end tests. `mode` is the Vite
   * mode; a relay is only accepted in mock mode, on a loopback host, over
   * ws://.
   */
  e2e?: {
    mode: string
    relayUrl: string
    publicZapReceiptHints?: string
  }
  /**
   * Integrator tuning: relay timeouts, wallet connects, delivery retries,
   * the profile cache and the rate fetch. Every key is optional and keeps
   * the value core has always used; docs/CONFIGURATION.md lists each one's
   * default and range. A store owner leaves this out.
   */
  advanced?: {
    relays?: {
      publishTimeoutMs?: Partial<
        ConduitConfig["advanced"]["relays"]["publishTimeoutMs"]
      >
      publicRead?: Partial<ConduitConfig["advanced"]["relays"]["publicRead"]>
    }
    wallets?: { nwcConnectTimeoutsMs?: readonly number[] }
    outbox?: {
      orders?: Partial<ConduitConfig["advanced"]["outbox"]["orders"]>
      listings?: Partial<ConduitConfig["advanced"]["outbox"]["listings"]>
    }
    identity?: Partial<ConduitConfig["advanced"]["identity"]>
    pricing?: Partial<ConduitConfig["advanced"]["pricing"]>
  }
}

const DEFAULT_RELAY_REQUIRED_MESSAGE =
  `${CONFIG_ERROR_PREFIX} network.defaultRelay is required and must be one relay URL (wss://...). ` +
  "An app writes it in its config file (network.defaultRelay in shop.config.ts or sell.config.ts) " +
  "or reads it from its environment (VITE_DEFAULT_RELAY_URL), and passes it to defineConduitConfig; " +
  "core has no built-in fallback relay."

// The bad settings found by the `defineConduitConfig` call in progress, or
// null outside one. While a call collects them, a bad setting is noted and a
// fallback used in its place, so the call goes on to check every other key
// and then throws once, listing them all.
let settingIssues: string[] | null = null

/** A bad setting: thrown outside `defineConduitConfig`; inside, noted, with `fallback` used. */
function badSetting<T>(message: string, fallback: T): T {
  if (!settingIssues) throw new Error(message)
  settingIssues.push(message)
  return fallback
}

/** `resolve()`, where a throw is a bad setting and `fallback` is used. */
function settle<T>(resolve: () => T, fallback: T): T {
  try {
    return resolve()
  } catch (error) {
    if (!settingIssues) throw error
    return badSetting(
      error instanceof Error ? error.message : String(error),
      fallback
    )
  }
}

function resolveSecondInboxRelay(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value === "string" && !value.trim()) return null
  // One URL: a list ("a,b" or "a b") would otherwise parse as one odd host.
  const relay =
    typeof value === "string" && !/[\s,]/.test(value.trim())
      ? normalizeConfiguredRelayUrl(value)
      : null
  return (
    relay ??
    badSetting(
      `${CONFIG_ERROR_PREFIX} network.secondInboxRelay must be one relay URL (wss://...), not ${JSON.stringify(value)}. ` +
        "An app reads it from its environment (VITE_SECOND_INBOX_RELAY_URL); leave it unset for one inbox relay.",
      null
    )
  )
}

// The values each store setting accepts. The `satisfies` makes a missing or
// extra value a compile error.
const CATALOG_SOURCE_MODES = Object.keys({
  following: true,
  curated: true,
  combined: true,
} satisfies Record<
  ProductCatalogSourceMode,
  true
>) as ProductCatalogSourceMode[]
const CHECKOUT_FLOWS = Object.keys({
  pay_now: true,
  order_first: true,
} satisfies Record<ConduitCheckoutFlow, true>) as ConduitCheckoutFlow[]
type LightningNetwork = ConduitConfig["lightningNetwork"]
const LIGHTNING_NETWORKS = Object.keys({
  mainnet: true,
  signet: true,
  testnet: true,
  mock: true,
} satisfies Record<LightningNetwork, true>) as LightningNetwork[]

function quotedList(values: readonly string[]): string {
  return values.map((value) => JSON.stringify(value)).join(", ")
}

/**
 * The money mode. Unset or "" is mainnet; any other value must be one of the
 * four modes, so a misspelt value stops the app instead of running it in a
 * mode nobody chose.
 */
function resolveLightningNetwork(value: unknown): LightningNetwork {
  const network = typeof value === "string" ? value.trim() : value
  if (network === undefined || network === null || network === "") {
    return "mainnet"
  }
  if (!LIGHTNING_NETWORKS.includes(network as LightningNetwork)) {
    return badSetting(
      `${CONFIG_ERROR_PREFIX} lightningNetwork must be one of ${quotedList(LIGHTNING_NETWORKS)}, not ${JSON.stringify(value)}. ` +
        "An app reads it from its environment (VITE_LIGHTNING_NETWORK); leave it unset for mainnet.",
      "mainnet"
    )
  }
  return network as LightningNetwork
}

function resolveBooleanSetting(
  value: unknown,
  key: string,
  fallback: boolean
): boolean {
  if (value === undefined || value === null) return fallback
  if (typeof value !== "boolean") {
    return badSetting(
      `${CONFIG_ERROR_PREFIX} ${key} must be true or false, not ${JSON.stringify(value)}.`,
      fallback
    )
  }
  return value
}

/**
 * A number setting in [min, max]: whole, or with at most `decimals` decimal
 * places. Unset is the fallback; any other value out of range is a bad
 * setting, never clamped.
 */
function resolveNumberSetting(
  value: unknown,
  key: string,
  fallback: number,
  { min, max, decimals = 0 }: ConduitNumberRange
): number {
  if (value === undefined || value === null) return fallback
  const scaled = typeof value === "number" ? value * 10 ** decimals : NaN
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max ||
    Math.abs(scaled - Math.round(scaled)) > 1e-9
  ) {
    const kind =
      decimals === 0
        ? "a whole number"
        : `a number with at most ${decimals === 1 ? "one decimal" : `${decimals} decimals`}`
    return badSetting(
      `${CONFIG_ERROR_PREFIX} ${key} must be ${kind} from ${min} to ${max}, not ${JSON.stringify(value)}.`,
      fallback
    )
  }
  return value
}

/** An http(s) origin setting: unset or "" is null; anything else must parse. */
function resolveOriginSetting(value: unknown, key: string): string | null {
  if (value === undefined || value === null) return null
  if (typeof value === "string" && !value.trim()) return null
  let url: URL | null
  try {
    url = typeof value === "string" ? new URL(value.trim()) : null
  } catch {
    url = null
  }
  if (
    !url ||
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    return badSetting(
      `${CONFIG_ERROR_PREFIX} ${key} must be an http(s) origin such as "https://shop.example.com", not ${JSON.stringify(value)}.`,
      null
    )
  }
  return url.origin
}

const HOSTNAME_PATTERN = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/

function resolveHostList(value: unknown, key: string): string[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) {
    return badSetting(
      `${CONFIG_ERROR_PREFIX} ${key} must be a list of hosts.`,
      []
    )
  }
  return value.map((host: unknown, index) => {
    if (typeof host !== "string" || !HOSTNAME_PATTERN.test(host)) {
      return badSetting(
        `${CONFIG_ERROR_PREFIX} ${key}[${index}] must be a lowercase host name, not ${JSON.stringify(host)}.`,
        String(host)
      )
    }
    return host
  })
}

function resolveHostPairs(
  value: unknown,
  key: string
): Array<readonly [string, string]> {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) {
    return badSetting(
      `${CONFIG_ERROR_PREFIX} ${key} must be a list of pairs.`,
      []
    )
  }
  return value.map((pair: unknown, index) => {
    if (!Array.isArray(pair) || pair.length !== 2) {
      return badSetting(
        `${CONFIG_ERROR_PREFIX} ${key}[${index}] must be a [shop host, seller app host] pair.`,
        ["", ""] as const
      )
    }
    const [shop, seller] = resolveHostList(pair, `${key}[${index}]`)
    return [shop!, seller!] as const
  })
}

const CLIENT_TAG_PATTERN = /^[A-Za-z0-9._-]{1,128}$/

/** The default client tag: the store name in lowercase, words joined by "-". */
function clientTagFromName(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 128) || "shop"
  )
}

type ConduitSettingsKey =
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

const RATE_SOURCES = Object.keys({
  mempool: true,
  coinbase: true,
  kraken: true,
  frankfurter: true,
  "exchange-rate-api": true,
  floatrates: true,
  ecb: true,
} satisfies Record<PricingRateSourceId, true>) as PricingRateSourceId[]

/**
 * The `pricing.rateSources` list: known ids, at least one BTC/USD source the
 * pricing policy's feeds ask. Unset is every source.
 */
function resolveRateSources(
  value: unknown,
  pricingPolicy: ConduitConfig["checkoutPricingPolicy"]
): PricingRateSourceId[] {
  const fallback = [...DEFAULTS.pricing.rateSources]
  if (value === undefined || value === null) return fallback
  if (!Array.isArray(value)) {
    return badSetting(
      `${CONFIG_ERROR_PREFIX} pricing.rateSources must be a list of ${quotedList(RATE_SOURCES)}.`,
      fallback
    )
  }
  for (const source of value as unknown[]) {
    if (!RATE_SOURCES.includes(source as PricingRateSourceId)) {
      badSetting(
        `${CONFIG_ERROR_PREFIX} pricing.rateSources may only contain ${quotedList(RATE_SOURCES)}, not ${JSON.stringify(source)}.`,
        undefined
      )
    }
  }
  const sources = RATE_SOURCES.filter((source) => value.includes(source))
  // Checkout under "signed-v1" asks mempool and coinbase for BTC/USD; every
  // other feed asks kraken after them.
  const bitcoinSources: PricingRateSourceId[] =
    pricingPolicy === "signed-v1"
      ? ["mempool", "coinbase"]
      : ["mempool", "coinbase", "kraken"]
  if (!sources.some((source) => bitcoinSources.includes(source))) {
    return badSetting(
      `${CONFIG_ERROR_PREFIX} pricing.rateSources must include a BTC/USD source: one of ${quotedList(bitcoinSources)} under the "${pricingPolicy}" pricing policy.`,
      fallback
    )
  }
  return sources
}

/** An http(s) URL setting: unset or "" is null; anything else must parse. */
function resolveHttpUrlSetting(
  value: unknown,
  key: string,
  example: string
): string | null {
  if (value === undefined || value === null) return null
  if (typeof value === "string" && !value.trim()) return null
  let url: URL | null
  try {
    url = typeof value === "string" ? new URL(value.trim()) : null
  } catch {
    url = null
  }
  if (
    !url ||
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username ||
    url.password ||
    url.hash
  ) {
    return badSetting(
      `${CONFIG_ERROR_PREFIX} ${key} must be an http(s) URL such as "${example}", not ${JSON.stringify(value)}.`,
      null
    )
  }
  return url.toString()
}

/** A public https setting (a service core calls): unset or "" is null. */
function resolvePublicHttpsSetting(
  value: unknown,
  key: string,
  example: string,
  normalize: (raw: unknown) => string | null
): string | null {
  if (value === undefined || value === null) return null
  if (typeof value === "string" && !value.trim()) return null
  const url = typeof value === "string" ? normalize(value.trim()) : null
  return (
    url ??
    badSetting(
      `${CONFIG_ERROR_PREFIX} ${key} must be a public https ${example}, not ${JSON.stringify(value)}.`,
      null
    )
  )
}

function resolveConduitSettings(
  input: ConduitSettingsInput,
  pricingPolicy: ConduitConfig["checkoutPricingPolicy"] = "signed-v1"
): Pick<ConduitConfig, ConduitSettingsKey> {
  const requestedName: unknown = input.app?.name ?? DEFAULTS.app.name
  const name =
    typeof requestedName === "string" && requestedName.trim()
      ? requestedName
      : badSetting(
          `${CONFIG_ERROR_PREFIX} app.name must be a non-empty string, not ${JSON.stringify(requestedName)}.`,
          DEFAULTS.app.name
        )
  const requestedClientTag: unknown =
    input.app?.clientTag ?? clientTagFromName(name)
  const clientTag =
    typeof requestedClientTag === "string" &&
    CLIENT_TAG_PATTERN.test(requestedClientTag)
      ? requestedClientTag
      : badSetting(
          `${CONFIG_ERROR_PREFIX} app.clientTag must be 1 to 128 letters, digits, ".", "_" or "-", not ${JSON.stringify(requestedClientTag)}.`,
          clientTagFromName(name)
        )

  const requestedSource: unknown =
    input.catalog?.defaultSource ?? DEFAULTS.catalog.defaultSource
  // "conduit" is the earlier name of the curated source.
  const source = requestedSource === "conduit" ? "curated" : requestedSource
  const defaultSource = CATALOG_SOURCE_MODES.includes(
    source as ProductCatalogSourceMode
  )
    ? (source as ProductCatalogSourceMode)
    : badSetting(
        `${CONFIG_ERROR_PREFIX} catalog.defaultSource must be one of ${quotedList(CATALOG_SOURCE_MODES)}, not ${JSON.stringify(source)}.`,
        DEFAULTS.catalog.defaultSource
      )

  const requestedPubkeys: unknown =
    input.catalog?.curatedMerchantPubkeys ??
    DEFAULTS.catalog.curatedMerchantPubkeys
  const curatedMerchantPubkeys: unknown[] = Array.isArray(requestedPubkeys)
    ? requestedPubkeys
    : badSetting(
        `${CONFIG_ERROR_PREFIX} catalog.curatedMerchantPubkeys must be a list of hex or npub public keys.`,
        []
      )
  const curatedHexPubkeys = curatedMerchantPubkeys.flatMap(
    (pubkey: unknown, index) => {
      const hex =
        typeof pubkey !== "string"
          ? null
          : HEX_PUBKEY_PATTERN.test(pubkey)
            ? pubkey
            : pubkey.startsWith("npub1")
              ? normalizePubkey(pubkey)
              : null
      return hex
        ? [hex]
        : badSetting(
            `${CONFIG_ERROR_PREFIX} catalog.curatedMerchantPubkeys[${index}] must be a 64-character lowercase hex public key or an npub key, not ${JSON.stringify(pubkey)}.`,
            []
          )
    }
  )

  const requestedFlows: unknown =
    input.checkout?.flows ?? DEFAULTS.checkout.flows
  let flows: ConduitCheckoutFlow[] = [...DEFAULTS.checkout.flows]
  if (!Array.isArray(requestedFlows) || requestedFlows.length === 0) {
    badSetting(
      `${CONFIG_ERROR_PREFIX} checkout.flows must list at least one of ${quotedList(CHECKOUT_FLOWS)}.`,
      undefined
    )
  } else {
    for (const flow of requestedFlows as unknown[]) {
      if (!CHECKOUT_FLOWS.includes(flow as ConduitCheckoutFlow)) {
        badSetting(
          `${CONFIG_ERROR_PREFIX} checkout.flows may only contain ${quotedList(CHECKOUT_FLOWS)}, not ${JSON.stringify(flow)}.`,
          undefined
        )
      }
    }
    const known = (requestedFlows as unknown[]).filter(
      (flow): flow is ConduitCheckoutFlow =>
        CHECKOUT_FLOWS.includes(flow as ConduitCheckoutFlow)
    )
    if (known.length > 0) flows = known
  }

  return {
    app: {
      name: name.trim(),
      shopUrl: resolveOriginSetting(input.app?.shopUrl, "app.shopUrl"),
      sellerAppUrl: resolveOriginSetting(
        input.app?.sellerAppUrl,
        "app.sellerAppUrl"
      ),
      clientTag,
      previewHostPairs: resolveHostPairs(
        input.app?.previewHostPairs,
        "app.previewHostPairs"
      ),
      stagingHosts: resolveHostList(
        input.app?.stagingHosts,
        "app.stagingHosts"
      ),
      bugReportUrl: resolveHttpUrlSetting(
        input.app?.bugReportUrl,
        "app.bugReportUrl",
        "https://github.com/you/your-shop/issues/new"
      ),
    },
    catalog: {
      defaultSource,
      curatedMerchantPubkeys: curatedHexPubkeys,
    },
    checkout: {
      flows: [...new Set(flows)],
      guest: {
        enabled: resolveBooleanSetting(
          input.checkout?.guest?.enabled,
          "checkout.guest.enabled",
          DEFAULTS.checkout.guest.enabled
        ),
        requirePhone: resolveBooleanSetting(
          input.checkout?.guest?.requirePhone,
          "checkout.guest.requirePhone",
          DEFAULTS.checkout.guest.requirePhone
        ),
      },
      underpaymentTolerancePercent: resolveNumberSetting(
        input.checkout?.underpaymentTolerancePercent,
        "checkout.underpaymentTolerancePercent",
        DEFAULTS.checkout.underpaymentTolerancePercent,
        { min: 0, max: 10, decimals: 1 }
      ),
      limits: {
        maxLines: resolveNumberSetting(
          input.checkout?.limits?.maxLines,
          "checkout.limits.maxLines",
          DEFAULTS.checkout.limits.maxLines,
          { min: 1, max: CHECKOUT_INTENT_MAX_ITEMS }
        ),
        maxQuantityPerLine: resolveNumberSetting(
          input.checkout?.limits?.maxQuantityPerLine,
          "checkout.limits.maxQuantityPerLine",
          DEFAULTS.checkout.limits.maxQuantityPerLine,
          { min: 1, max: CHECKOUT_INTENT_MAX_QUANTITY_PER_LINE }
        ),
      },
    },
    tips: resolveTipSettings(input.tips, name.trim()),
    pricing: {
      rateMaxAgeMs: resolveNumberSetting(
        input.pricing?.rateMaxAgeMs,
        "pricing.rateMaxAgeMs",
        DEFAULTS.pricing.rateMaxAgeMs,
        { min: 30_000, max: 3_600_000 }
      ),
      rateSources: resolveRateSources(
        input.pricing?.rateSources,
        pricingPolicy
      ),
    },
    inventory: {
      lowStockBuffer: resolveNumberSetting(
        input.inventory?.lowStockBuffer,
        "inventory.lowStockBuffer",
        DEFAULTS.inventory.lowStockBuffer,
        { min: 0, max: MAX_STOCK }
      ),
      lowStockWarning: resolveNumberSetting(
        input.inventory?.lowStockWarning,
        "inventory.lowStockWarning",
        DEFAULTS.inventory.lowStockWarning,
        { min: 0, max: MAX_STOCK }
      ),
    },
    listing: resolveListingSettings(input.listing),
    shipping: resolveShippingSettings(input.shipping),
    browse: {
      pageSizes: {
        products: resolveNumberSetting(
          input.browse?.pageSizes?.products,
          "browse.pageSizes.products",
          DEFAULTS.browse.pageSizes.products,
          { min: 1, max: BROWSE_PAGE_SIZE_MAX }
        ),
        sellers: resolveNumberSetting(
          input.browse?.pageSizes?.sellers,
          "browse.pageSizes.sellers",
          DEFAULTS.browse.pageSizes.sellers,
          { min: 1, max: BROWSE_PAGE_SIZE_MAX }
        ),
      },
    },
    search: resolveSearchSettings(input.search),
    profile: {
      maxLengths: {
        name: resolveProfileMaxLength(input, "name"),
        displayName: resolveProfileMaxLength(input, "displayName"),
        about: resolveProfileMaxLength(input, "about"),
        nip05: resolveProfileMaxLength(input, "nip05"),
        lud16: resolveProfileMaxLength(input, "lud16"),
      },
    },
    messages: {
      maxAttachmentBytes: resolveNumberSetting(
        input.messages?.maxAttachmentBytes,
        "messages.maxAttachmentBytes",
        DEFAULTS.messages.maxAttachmentBytes,
        { min: 1024, max: MAX_PRIVATE_FILE_BYTES }
      ),
    },
    media: {
      fallbackServer: resolvePublicHttpsSetting(
        input.media?.fallbackServer,
        "media.fallbackServer",
        'origin such as "https://blossom.example.com"',
        normalizeBlossomServerRoot
      ),
    },
    trust: {
      verifyUrl: resolvePublicHttpsSetting(
        input.trust?.verifyUrl,
        "trust.verifyUrl",
        'URL such as "https://trust.example.com/user/trustSignals"',
        normalizePublicHttpsUrl
      ),
    },
  }
}

/**
 * A list setting of codes from `allowed`: unset is the fallback; otherwise a
 * non-empty list, each code allowed, without repeats.
 */
function resolveCodeListSetting(
  value: unknown,
  key: string,
  fallback: readonly string[],
  allowed: (code: string) => boolean,
  allowedText: string,
  options: { allowEmpty?: boolean } = {}
): string[] {
  if (value === undefined || value === null) return [...fallback]
  if (!Array.isArray(value) || (value.length === 0 && !options.allowEmpty)) {
    return badSetting(
      `${CONFIG_ERROR_PREFIX} ${key} must be a ${options.allowEmpty ? "" : "non-empty "}list of ${allowedText}.`,
      [...fallback]
    )
  }
  // An allowed empty list means "none" (e.g. no strict address countries).
  if (value.length === 0) return []
  const seen = new Set<string>()
  for (const [index, code] of (value as unknown[]).entries()) {
    if (typeof code !== "string" || !allowed(code)) {
      badSetting(
        `${CONFIG_ERROR_PREFIX} ${key}[${index}] must be one of ${allowedText}, not ${JSON.stringify(code)}.`,
        undefined
      )
    } else if (seen.has(code)) {
      badSetting(
        `${CONFIG_ERROR_PREFIX} ${key} lists ${JSON.stringify(code)} twice.`,
        undefined
      )
    } else {
      seen.add(code)
    }
  }
  // Only reached with bad codes noted: the fallback keeps the rest checkable.
  return seen.size > 0 ? [...seen] : [...fallback]
}

/** The `listing` block: each limit at or below its ceiling in core. */
function resolveListingSettings(
  input: ConduitSettingsInput["listing"]
): ConduitConfig["listing"] {
  const supported: readonly string[] = SUPPORTED_PRODUCT_PRICE_CURRENCIES
  const currencies = resolveCodeListSetting(
    input?.currencies,
    "listing.currencies",
    DEFAULTS.listing.currencies,
    (code) => supported.includes(code),
    `the supported price currencies (${supported.join(", ")})`
  )
  const fallbackCurrency = currencies.includes(DEFAULTS.listing.defaultCurrency)
    ? DEFAULTS.listing.defaultCurrency
    : currencies[0]!
  const requestedCurrency: unknown = input?.defaultCurrency ?? fallbackCurrency
  const defaultCurrency =
    typeof requestedCurrency === "string" &&
    currencies.includes(requestedCurrency)
      ? requestedCurrency
      : badSetting(
          `${CONFIG_ERROR_PREFIX} listing.defaultCurrency must be one of listing.currencies (${currencies.join(", ")}), not ${JSON.stringify(requestedCurrency)}.`,
          fallbackCurrency
        )

  const tags = input?.tags
  const maxTags = resolveNumberSetting(
    tags?.max,
    "listing.tags.max",
    DEFAULTS.listing.tags.max,
    { min: 1, max: MAX_PRODUCT_TAG_COUNT }
  )
  const minTags = resolveNumberSetting(
    tags?.min,
    "listing.tags.min",
    Math.min(DEFAULTS.listing.tags.min, maxTags),
    { min: 0, max: maxTags }
  )
  // The suggested range defaults to 5-12, moved inside a narrower [min, max];
  // a value the app writes must already be inside it.
  const within = (value: number) => Math.min(Math.max(value, minTags), maxTags)
  const recommendedMin = resolveNumberSetting(
    tags?.recommended?.min,
    "listing.tags.recommended.min",
    within(DEFAULTS.listing.tags.recommended.min),
    { min: minTags, max: maxTags }
  )
  const recommendedMax = resolveNumberSetting(
    tags?.recommended?.max,
    "listing.tags.recommended.max",
    Math.max(within(DEFAULTS.listing.tags.recommended.max), recommendedMin),
    { min: recommendedMin, max: maxTags }
  )

  const variations = input?.variations
  return {
    currencies,
    defaultCurrency,
    tags: {
      min: minTags,
      max: maxTags,
      maxLength: resolveNumberSetting(
        tags?.maxLength,
        "listing.tags.maxLength",
        DEFAULTS.listing.tags.maxLength,
        { min: 1, max: MAX_PRODUCT_TAG_LENGTH }
      ),
      recommended: { min: recommendedMin, max: recommendedMax },
    },
    variations: {
      maxAxes: resolveNumberSetting(
        variations?.maxAxes,
        "listing.variations.maxAxes",
        DEFAULTS.listing.variations.maxAxes,
        { min: 1, max: MAX_PRODUCT_VARIATION_AXES }
      ),
      maxCombinations: resolveNumberSetting(
        variations?.maxCombinations,
        "listing.variations.maxCombinations",
        DEFAULTS.listing.variations.maxCombinations,
        { min: 1, max: MAX_PRODUCT_VARIATION_COUNT }
      ),
      maxValueLength: resolveNumberSetting(
        variations?.maxValueLength,
        "listing.variations.maxValueLength",
        DEFAULTS.listing.variations.maxValueLength,
        { min: 1, max: MAX_PRODUCT_VARIATION_VALUE_LENGTH }
      ),
    },
  }
}

/** The `shipping` block: blocked countries keep the locked ones. */
function resolveShippingSettings(
  input: ConduitSettingsInput["shipping"]
): ConduitConfig["shipping"] {
  // The default is the locked countries, which every list must keep.
  const locked = DEFAULTS.shipping.blockedCountries
  const blockedCountries = resolveCodeListSetting(
    input?.blockedCountries,
    "shipping.blockedCountries",
    locked,
    isCountryCode,
    'uppercase ISO country codes such as "FR"'
  )
  const missing = locked.filter((code) => !blockedCountries.includes(code))
  if (missing.length > 0) {
    badSetting(
      `${CONFIG_ERROR_PREFIX} shipping.blockedCountries must keep the locked countries ${locked.join(" ")}; missing ${missing.join(" ")}. Add codes to block more; the locked ones can not be removed.`,
      undefined
    )
    blockedCountries.push(...missing)
  }
  const strict: readonly string[] = STRICT_ADDRESS_COUNTRY_CODES
  return {
    blockedCountries,
    strictAddressCountries: resolveCodeListSetting(
      input?.strictAddressCountries,
      "shipping.strictAddressCountries",
      DEFAULTS.shipping.strictAddressCountries,
      (code) => strict.includes(code),
      `the countries with postal data (${strict.join(", ")})`,
      // [] turns strict postal checks off everywhere (validateAddressConsistency
      // then uses the relaxed checks).
      { allowEmpty: true }
    ),
  }
}

/** The `search` block. */
function resolveSearchSettings(
  input: ConduitSettingsInput["search"]
): ConduitConfig["search"] {
  const accountCandidateLimit = resolveNumberSetting(
    input?.accountCandidateLimit,
    "search.accountCandidateLimit",
    DEFAULTS.search.accountCandidateLimit,
    { min: 1, max: ACCOUNT_SEARCH_CANDIDATE_MAX }
  )
  return {
    minRemoteQueryLength: resolveNumberSetting(
      input?.minRemoteQueryLength,
      "search.minRemoteQueryLength",
      DEFAULTS.search.minRemoteQueryLength,
      { min: PROFILE_SEARCH_MIN_NETWORK_QUERY_LENGTH, max: 10 }
    ),
    accountCandidateLimit,
    profileResults: resolveNumberSetting(
      input?.profileResults,
      "search.profileResults",
      Math.min(DEFAULTS.search.profileResults, accountCandidateLimit),
      { min: 1, max: accountCandidateLimit }
    ),
  }
}

/** One `profile.maxLengths` field: 1 up to its ceiling. */
function resolveProfileMaxLength(
  input: ConduitSettingsInput,
  field: keyof typeof PROFILE_FIELD_MAX_LENGTHS
): number {
  return resolveNumberSetting(
    input.profile?.maxLengths?.[field],
    `profile.maxLengths.${field}`,
    DEFAULTS.profile.maxLengths[field],
    { min: 1, max: PROFILE_FIELD_MAX_LENGTHS[field] }
  )
}

/** The `tips` block: off by default; turned on, it needs a recipient. */
function resolveTipSettings(
  input: ConduitSettingsInput["tips"],
  storeName: string
): ConduitConfig["tips"] {
  const enabled = resolveBooleanSetting(
    input?.enabled,
    "tips.enabled",
    DEFAULTS.tips.enabled
  )
  const rawAddress: unknown = input?.lightningAddress
  const addressUnset =
    rawAddress === undefined ||
    rawAddress === null ||
    (typeof rawAddress === "string" && !rawAddress.trim())
  const lightningAddress = addressUnset
    ? DEFAULTS.tips.lightningAddress
    : typeof rawAddress === "string" && isValidLud16Address(rawAddress)
      ? rawAddress.trim().toLowerCase()
      : badSetting(
          `${CONFIG_ERROR_PREFIX} tips.lightningAddress must be a Lightning address such as "tips@example.com", not ${JSON.stringify(rawAddress)}.`,
          null
        )
  const rawPubkey: unknown = input?.recipientPubkey
  const pubkeyUnset =
    rawPubkey === undefined || rawPubkey === null || rawPubkey === ""
  const recipientPubkey = pubkeyUnset
    ? DEFAULTS.tips.recipientPubkey
    : typeof rawPubkey === "string" && HEX_PUBKEY_PATTERN.test(rawPubkey)
      ? rawPubkey
      : badSetting(
          `${CONFIG_ERROR_PREFIX} tips.recipientPubkey must be a 64-character lowercase hex public key, not ${JSON.stringify(rawPubkey)}.`,
          null
        )
  // The default follows the store name ("Supporting My Shop." by default).
  const defaultMessage = `Supporting ${storeName}.`
  const requestedMessage: unknown = input?.message ?? defaultMessage
  const message =
    typeof requestedMessage === "string" && requestedMessage.trim()
      ? requestedMessage
      : badSetting(
          `${CONFIG_ERROR_PREFIX} tips.message must be a non-empty string, not ${JSON.stringify(requestedMessage)}.`,
          defaultMessage
        )
  // A malformed address or key is reported above, not again as missing.
  if (enabled && !lightningAddress && addressUnset) {
    badSetting(
      `${CONFIG_ERROR_PREFIX} tips.lightningAddress is required when tips.enabled is true: the Lightning address tips are paid to.`,
      undefined
    )
  }
  if (enabled && !recipientPubkey && pubkeyUnset) {
    badSetting(
      `${CONFIG_ERROR_PREFIX} tips.recipientPubkey is required when tips.enabled is true: the Nostr public key of the tip recipient.`,
      undefined
    )
  }
  const minSats = resolveNumberSetting(
    input?.minSats,
    "tips.minSats",
    DEFAULTS.tips.minSats,
    { min: 1, max: TIP_MAX_SATS }
  )
  // Unset, the default amounts at or above the minimum (or the minimum).
  const defaultPresets = DEFAULTS.tips.presetsSats.filter(
    (amount) => amount >= minSats
  )
  const fallbackPresets = defaultPresets.length > 0 ? defaultPresets : [minSats]
  const requestedPresets: unknown = input?.presetsSats ?? fallbackPresets
  const presets: readonly unknown[] =
    Array.isArray(requestedPresets) &&
    requestedPresets.length > 0 &&
    requestedPresets.length <= 6 &&
    new Set(requestedPresets).size === requestedPresets.length
      ? requestedPresets
      : badSetting(
          `${CONFIG_ERROR_PREFIX} tips.presetsSats must list 1 to 6 different amounts, not ${JSON.stringify(requestedPresets)}.`,
          fallbackPresets
        )
  const presetsSats = presets.map((amount, index) =>
    resolveNumberSetting(amount ?? NaN, `tips.presetsSats[${index}]`, minSats, {
      min: minSats,
      max: TIP_MAX_SATS,
    })
  )
  return {
    enabled,
    lightningAddress,
    recipientPubkey,
    message: message.trim(),
    minSats,
    presetsSats,
  }
}

/** A build value, trimmed; null when empty. */
function buildValue(value: string | undefined): string | null {
  return value?.trim() || null
}

function resolveBuildInfo(input: ConduitConfigInput): ConduitConfig["build"] {
  const build = input.build ?? {}
  const commitSha = buildValue(build.commitSha)
  return Object.freeze({
    appVersion: buildValue(build.appVersion) ?? "0.0.0",
    commitSha,
    shortCommitSha: commitSha?.slice(0, 12) ?? null,
    branch: buildValue(build.branch),
    buildTime: buildValue(build.buildTime),
    sourceUrl: buildValue(build.sourceUrl) ?? "",
    releaseChannel: buildValue(build.releaseChannel) ?? "unknown",
    deploymentProfile: buildValue(build.deploymentProfile) ?? "unknown",
    publicConfigDigest: buildValue(build.publicConfigDigest),
    publicFeatures: Object.freeze({
      localKeySignerEnabled: build.localKeySignerEnabled ?? true,
      dmCompatibilityOrderRoutingEnabled:
        input.dmCompatibilityOrderRouting?.profileEnabled ?? false,
    }),
  })
}

/**
 * A list of relay URLs (`network.retiredRelays` and the like), in normal
 * form without duplicates. Unset is empty; an entry that is not a relay URL
 * throws, naming the setting.
 */
function resolveRelayListSetting(value: unknown, key: string): string[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) {
    return badSetting(
      `${CONFIG_ERROR_PREFIX} ${key} must be a list of relay URLs (wss://...).`,
      []
    )
  }
  const urls = (value as unknown[]).filter((url, index) => {
    if (typeof url === "string" && normalizeConfiguredRelayUrl(url)) return true
    return badSetting(
      `${CONFIG_ERROR_PREFIX} ${key}[${index}] must be a relay URL (wss://...), not ${JSON.stringify(url)}.`,
      false
    )
  }) as string[]
  return uniqueRelayUrlsExcluding(urls)
}

/**
 * The `advanced` block: each number within its range in
 * `CONDUIT_ADVANCED_RANGES`, each key left out at its default. A key that is
 * not one of the defaults' is a bad setting too (most likely misspelt).
 */
function resolveAdvancedSettings(input: unknown): ConduitConfig["advanced"] {
  const ranges: Readonly<Record<string, ConduitNumberRange>> =
    CONDUIT_ADVANCED_RANGES
  const resolve = (value: unknown, fallback: unknown, key: string): unknown => {
    if (typeof fallback === "number") {
      return resolveNumberSetting(value, key, fallback, ranges[key]!)
    }
    if (Array.isArray(fallback)) {
      if (value === undefined || value === null) return [...fallback]
      if (!Array.isArray(value) || value.length < 1 || value.length > 5) {
        return badSetting(
          `${CONFIG_ERROR_PREFIX} ${key} must list 1 to 5 timeouts, not ${JSON.stringify(value)}.`,
          [...fallback]
        )
      }
      return value.map((item: unknown, index) =>
        resolveNumberSetting(
          item ?? NaN,
          `${key}[${index}]`,
          fallback[0],
          ranges[key]!
        )
      )
    }
    const defaults = fallback as Record<string, unknown>
    const given: Record<string, unknown> =
      value === undefined || value === null
        ? {}
        : typeof value === "object" && !Array.isArray(value)
          ? (value as Record<string, unknown>)
          : badSetting(
              `${CONFIG_ERROR_PREFIX} ${key} must be an object with ${quotedList(Object.keys(defaults))}, not ${JSON.stringify(value)}.`,
              {}
            )
    for (const name of Object.keys(given)) {
      if (!(name in defaults)) {
        badSetting(
          `${CONFIG_ERROR_PREFIX} ${key}.${name} is not a setting; ${key} has ${quotedList(Object.keys(defaults))}.`,
          undefined
        )
      }
    }
    return Object.fromEntries(
      Object.entries(defaults).map(([name, child]) => [
        name,
        resolve(given[name], child, `${key}.${name}`),
      ])
    )
  }
  const advanced = resolve(
    input,
    DEFAULTS.advanced,
    "advanced"
  ) as ConduitConfig["advanced"]
  const listings = advanced.outbox.listings
  if (listings.maxRetryDelayMs < listings.retryDelayMs) {
    badSetting(
      `${CONFIG_ERROR_PREFIX} advanced.outbox.listings.maxRetryDelayMs must be at least advanced.outbox.listings.retryDelayMs (${listings.retryDelayMs}), not ${listings.maxRetryDelayMs}.`,
      undefined
    )
  }
  return advanced
}

/**
 * Turn an app's settings into the resolved configuration core reads. Pure:
 * no environment, no browser. Throws on settings core cannot run with: one
 * error naming every bad key (one message per line), or just that key's
 * message when only one is bad.
 */
export function defineConduitConfig(input: ConduitConfigInput): ConduitConfig {
  const outer = settingIssues
  const issues: string[] = []
  settingIssues = issues
  try {
    const resolved = resolveConduitConfig(input)
    if (resolved && issues.length === 0) return resolved
  } catch (error) {
    // A throw not noted as a bad setting: report it with those that were.
    if (issues.length === 0) throw error
    issues.push(error instanceof Error ? error.message : String(error))
  } finally {
    settingIssues = outer
  }
  throw new Error(
    issues.length === 1
      ? issues[0]
      : `${CONFIG_ERROR_PREFIX} ${issues.length} settings are invalid:\n${issues.join("\n")}`
  )
}

function resolvePricingPolicy(
  input: ConduitConfigInput
): ConduitConfig["checkoutPricingPolicy"] {
  return input.checkoutPricingPolicy === "invoice-historical-1pct-v1"
    ? "invoice-historical-1pct-v1"
    : "signed-v1"
}

/** The resolved config, or null (with the reason noted) when there is no default relay. */
function resolveConduitConfig(input: ConduitConfigInput): ConduitConfig | null {
  const network: Partial<ConduitNetworkConfigInput> = input?.network ?? {}
  const defaultRelay =
    typeof network.defaultRelay === "string"
      ? normalizeConfiguredRelayUrl(network.defaultRelay)
      : null
  if (!defaultRelay) {
    badSetting(DEFAULT_RELAY_REQUIRED_MESSAGE, undefined)
    // Every relay list derives from the default relay; check the rest.
    resolveLightningNetwork(input?.lightningNetwork)
    resolveConduitSettings(input ?? {}, resolvePricingPolicy(input ?? {}))
    resolveAdvancedSettings(input?.advanced)
    return null
  }
  const secondInboxRelay = resolveSecondInboxRelay(network.secondInboxRelay)
  const retiredRelayUrls = resolveRelayListSetting(
    network.retiredRelays,
    "network.retiredRelays"
  )
  const retiredRelaySet = new Set(retiredRelayUrls)
  // New private inboxes are set up on the default relay (and the second
  // inbox relay): a retired one would leave inbox setup with no destination.
  for (const [key, url] of [
    ["network.defaultRelay", defaultRelay],
    ["network.secondInboxRelay", secondInboxRelay],
  ] as const) {
    if (url && retiredRelaySet.has(url)) {
      throw new Error(
        `${CONFIG_ERROR_PREFIX} ${key} ${url} is listed in network.retiredRelays: name a relay that is still in use.`
      )
    }
  }
  // Normal form, first-seen order, no duplicates and no retired relay.
  const uniqueConfiguredRelayUrls = (urls: readonly string[]): string[] =>
    uniqueRelayUrlsExcluding(urls, retiredRelaySet)
  const historicalOrderRelayUrls = resolveRelayListSetting(
    network.historicalOrderRelays,
    "network.historicalOrderRelays"
  )
  const pairingRelayUrls = uniqueConfiguredRelayUrls(
    network.pairingRelays === undefined
      ? [defaultRelay]
      : resolveRelayListSetting(network.pairingRelays, "network.pairingRelays")
  )
  if (
    network.pairingRelays !== undefined &&
    (pairingRelayUrls.length < 1 ||
      pairingRelayUrls.length > 3 ||
      !pairingRelayUrls.every((url) => url.startsWith("wss://")))
  ) {
    badSetting(
      `${CONFIG_ERROR_PREFIX} network.pairingRelays must list one to three wss:// relay URLs that are not retired, not ${JSON.stringify(network.pairingRelays)}.`,
      undefined
    )
  }

  const defaultRegistry: readonly AppRelayDefinition[] = [
    {
      url: defaultRelay,
      fallbackName: "Default relay",
      read: true,
      write: true,
      commerce: true,
      privateInbox: true,
      nip65Preset: "read_write",
      nip17Preset: true,
    },
  ]
  let registry: readonly AppRelayDefinition[] =
    network.appRelays ?? defaultRegistry
  for (const relay of registry) {
    if (!normalizeConfiguredRelayUrl(relay.url)) {
      registry = badSetting(
        `${CONFIG_ERROR_PREFIX} network.appRelays contains an invalid relay URL: ${JSON.stringify(relay.url)}`,
        defaultRegistry
      )
    }
  }
  const backplaneRelays = network.backplaneRelays ?? [defaultRelay]
  const zapPublicRelays = network.zapRelays ?? [defaultRelay]
  const registryUrls = (
    include: (relay: AppRelayDefinition) => boolean
  ): string[] => registry.filter(include).map((relay) => relay.url)

  const e2eMode = input.e2e?.mode ?? ""
  const e2eRelayUrls = settle(
    () => resolveE2eRelayIsolation(e2eMode, input.e2e?.relayUrl ?? ""),
    []
  )
  const e2ePublicZapReceiptHints = settle(
    () =>
      resolveE2ePublicZapReceiptHints(
        e2eMode,
        e2eRelayUrls,
        input.e2e?.publicZapReceiptHints ?? ""
      ),
    false
  )

  const additionalDefaultRelays = uniqueConfiguredRelayUrls(
    network.additionalDefaultRelays ?? []
  )
  const generalRelayUrls = uniqueConfiguredRelayUrls([
    network.relayUrl ?? "",
    defaultRelay,
    ...additionalDefaultRelays,
  ])
  const appBackplaneRelayUrls = uniqueConfiguredRelayUrls(backplaneRelays)
  const relayUrl =
    uniqueConfiguredRelayUrls([network.relayUrl ?? ""])[0] ??
    appBackplaneRelayUrls[0] ??
    defaultRelay
  const appRelayDefinitions = registry.map((relay) => ({
    ...relay,
    url: uniqueConfiguredRelayUrls([relay.url])[0]!,
  }))
  const appReadRelayUrls = uniqueConfiguredRelayUrls(
    registryUrls((relay) => relay.read)
  )
  const appCommerceRelayUrls = uniqueConfiguredRelayUrls(
    registryUrls((relay) => relay.commerce)
  )
  const appCommercePublishRelayUrls = uniqueConfiguredRelayUrls(
    registryUrls((relay) => relay.commerce && relay.write)
  )
  const appWriteRelayUrls = uniqueConfiguredRelayUrls([
    ...registryUrls((relay) => relay.write),
    ...(network.additionalAppWriteRelays ?? []),
  ])
  const corePublicFallbackRelayUrls = uniqueConfiguredRelayUrls([
    ...registryUrls((relay) => relay.read),
    ...(network.additionalPublicRelays ?? []),
    ...generalRelayUrls,
  ])
  const commerceDmFallbackRelayUrls = uniqueConfiguredRelayUrls(
    registryUrls((relay) => relay.privateInbox)
  )
  const commerceDmFallbackRelaySet = new Set(commerceDmFallbackRelayUrls)
  const dmCompatibilityOrderRelayUrls = uniqueConfiguredRelayUrls(
    registryUrls((relay) => relay.privateInbox)
  ).filter((url) => commerceDmFallbackRelaySet.has(url))
  const checkoutPricingPolicy = resolvePricingPolicy(input)
  const settings = resolveConduitSettings(input, checkoutPricingPolicy)
  const dmCompatibilityOrderRoutingEnabled =
    resolveDmCompatibilityOrderRoutingEnabled({
      profileEnabled:
        input.dmCompatibilityOrderRouting?.profileEnabled ?? false,
      deploymentProfile:
        input.dmCompatibilityOrderRouting?.deploymentProfile ?? "",
      runtimeHostname:
        input.dmCompatibilityOrderRouting?.runtimeHostname ?? null,
      productionHostnames: [settings.app.shopUrl, settings.app.sellerAppUrl]
        .filter((origin): origin is string => !!origin)
        .map((origin) => new URL(origin).hostname),
      stagingHostnames: settings.app.stagingHosts,
    })

  const resolved: ConduitConfig = {
    e2eRelayIsolationEnabled: false,
    appRelayRegistryVersion: APP_RELAY_REGISTRY_VERSION,
    relayUrl,
    defaultRelays: uniqueConfiguredRelayUrls([
      ...appBackplaneRelayUrls,
      ...corePublicFallbackRelayUrls,
      ...additionalDefaultRelays,
    ]),
    appRelayDefinitions,
    appReadRelayUrls,
    appCommerceRelayUrls,
    appBackplaneRelayUrls,
    appWriteRelayUrls,
    commerceRelayUrls: uniqueConfiguredRelayUrls([
      ...appCommercePublishRelayUrls,
      ...(network.additionalCommerceRelays ?? []),
    ]),
    publicRelayUrls: uniqueConfiguredRelayUrls([
      ...corePublicFallbackRelayUrls,
    ]),
    corePublicFallbackRelayUrls,
    commerceDiscoveryRelayUrls: uniqueConfiguredRelayUrls(
      registryUrls((relay) => relay.commerce)
    ),
    searchIndexRelayUrls: uniqueConfiguredRelayUrls(
      registryUrls((relay) => relay.read)
    ),
    dmDeclarationDiscoveryRelayUrls: uniqueConfiguredRelayUrls(
      registryUrls((relay) => relay.read)
    ),
    commerceDmFallbackRelayUrls,
    // The relays a new private inbox lists: the default relay, and the second
    // inbox relay when one is set. Not the registry: messages sent to inboxes
    // declared on its relays are still read through the fallback lists.
    dmInboxDefaultRelayUrls: uniqueConfiguredRelayUrls([
      defaultRelay,
      secondInboxRelay ?? "",
    ]),
    dmCompatibilityOrderRelayUrls,
    pairingRelayUrls,
    historicalOrderRelayUrls,
    retiredRelayUrls,
    dmCompatibilityOrderRoutingEnabled,
    zapRelayUrls: uniqueConfiguredRelayUrls(zapPublicRelays),
    cacheApiUrl: input.cacheApiUrl?.trim() || null,
    lightningNetwork: resolveLightningNetwork(input.lightningNetwork),
    nip89RelayHint:
      uniqueConfiguredRelayUrls([network.nip89RelayHint ?? ""])[0] ??
      uniqueConfiguredRelayUrls(registryUrls((relay) => relay.write))[0] ??
      relayUrl,
    nip89MarketPubkey: input.nip89?.marketPubkey?.trim() || null,
    nip89MerchantPubkey: input.nip89?.merchantPubkey?.trim() || null,
    nip89MarketDTag: input.nip89?.marketDTag?.trim() || settings.app.clientTag,
    nip89MerchantDTag:
      input.nip89?.merchantDTag?.trim() || `${settings.app.clientTag}-merchant`,
    checkoutPricingPolicy,
    fixedRates: {
      btcUsd: input.fixedRates?.btcUsd ?? "",
      fiatUsd: input.fixedRates?.fiatUsd ?? "",
    },
    build: resolveBuildInfo(input),
    ...settings,
    advanced: resolveAdvancedSettings(input.advanced),
  }

  return applyE2eRelayIsolation(
    resolved,
    e2eRelayUrls,
    e2ePublicZapReceiptHints
  )
}

// Every key of ConduitConfig. The `satisfies` makes a missing or extra key a
// compile error, so the unconfigured guard below covers the whole object.
const CONDUIT_CONFIG_KEYS = Object.keys({
  e2eRelayIsolationEnabled: true,
  appRelayRegistryVersion: true,
  relayUrl: true,
  defaultRelays: true,
  appRelayDefinitions: true,
  appReadRelayUrls: true,
  appCommerceRelayUrls: true,
  appBackplaneRelayUrls: true,
  appWriteRelayUrls: true,
  commerceRelayUrls: true,
  publicRelayUrls: true,
  corePublicFallbackRelayUrls: true,
  commerceDiscoveryRelayUrls: true,
  searchIndexRelayUrls: true,
  dmDeclarationDiscoveryRelayUrls: true,
  commerceDmFallbackRelayUrls: true,
  dmInboxDefaultRelayUrls: true,
  dmCompatibilityOrderRelayUrls: true,
  pairingRelayUrls: true,
  historicalOrderRelayUrls: true,
  retiredRelayUrls: true,
  dmCompatibilityOrderRoutingEnabled: true,
  zapRelayUrls: true,
  cacheApiUrl: true,
  lightningNetwork: true,
  nip89RelayHint: true,
  nip89MarketPubkey: true,
  nip89MerchantPubkey: true,
  nip89MarketDTag: true,
  nip89MerchantDTag: true,
  checkoutPricingPolicy: true,
  fixedRates: true,
  build: true,
  app: true,
  catalog: true,
  checkout: true,
  tips: true,
  pricing: true,
  inventory: true,
  listing: true,
  shipping: true,
  browse: true,
  search: true,
  profile: true,
  messages: true,
  media: true,
  trust: true,
  advanced: true,
} satisfies Record<keyof ConduitConfig, true>) as (keyof ConduitConfig)[]

function notConfiguredError(key: string): Error {
  return new Error(
    `@conduit-markets/core is not configured: config.${key} was read before configure() was called. ` +
      "Call configure(defineConduitConfig({ ... })) from the first module the app's entry file imports " +
      "(see templates/shop/src/env.ts). Tests and scripts get a configured core from scripts/support/configure_core.ts " +
      "(preloaded by `bun test` through bunfig.toml)."
  )
}

let configured = false

function createUnconfiguredConfig(): ConduitConfig {
  const target = {}
  for (const key of CONDUIT_CONFIG_KEYS) {
    Object.defineProperty(target, key, {
      configurable: true,
      enumerable: true,
      get() {
        throw notConfiguredError(key)
      },
      set() {
        throw notConfiguredError(key)
      },
    })
  }
  return target as ConduitConfig
}

/**
 * The configuration in force. One object for the life of the page: before
 * `configure` every property throws; `configure` replaces the properties with
 * plain values, so after it this is an ordinary object.
 */
export const config: ConduitConfig = createUnconfiguredConfig()

/**
 * Hand core its configuration. Call it once, from the first module the app's
 * entry file imports, before any core function is called.
 *
 * Core modules never read `config` while they are being imported (a bundler
 * may evaluate them before the module that calls this), only inside
 * functions. tests/core-import-before-configure.test.ts enforces that.
 *
 * A later call replaces every value (dev-server reloads and tests rely on
 * that), but values that callers already copied out of `config` are not
 * updated, so an app must not use a second call to change settings.
 */
export function configure(next: ConduitConfig): ConduitConfig {
  for (const key of CONDUIT_CONFIG_KEYS) {
    Object.defineProperty(config, key, {
      configurable: true,
      enumerable: true,
      writable: true,
      value: next[key],
    })
  }
  configured = true
  return config
}

/** Whether `configure` has been called. */
export function isConduitConfigured(): boolean {
  return configured
}

/**
 * The relays an app writes in its config file (`network` in shop.config.ts
 * or sell.config.ts): `ConduitNetworkConfigInput`, with the default relay
 * optional because the environment may name it. See `conduitAppConfigInput`
 * for how the environment's relay values are added.
 */
export type ConduitAppNetworkInput = Partial<ConduitNetworkConfigInput>

/**
 * The raw environment of an app, one string per variable ("" when unset),
 * and what its config file writes: the store settings and the relays. The
 * app's env.ts fills it from `import.meta.env`; scripts and tests fill it
 * from `process.env`.
 */
export interface ConduitAppEnv {
  /** Vite mode (MODE). */
  mode: string
  /** VITE_E2E_RELAY_URL */
  e2eRelayUrl: string
  /** VITE_E2E_PUBLIC_ZAP_RECEIPT_HINTS */
  e2ePublicZapReceiptHints: string
  /** VITE_RELAY_URL */
  relayUrl: string
  /** VITE_DEFAULT_RELAY_URL */
  defaultRelayUrl: string
  /** VITE_SECOND_INBOX_RELAY_URL */
  secondInboxRelayUrl: string
  /** VITE_DEFAULT_RELAYS */
  defaultRelays: string
  /** VITE_APP_WRITE_RELAY_URLS */
  appWriteRelayUrls: string
  /** VITE_PUBLIC_RELAY_URLS */
  publicRelayUrls: string
  /** VITE_COMMERCE_RELAY_URLS */
  commerceRelayUrls: string
  /** VITE_CACHE_API_URL */
  cacheApiUrl: string
  /** VITE_LIGHTNING_NETWORK */
  lightningNetwork: string
  /** VITE_DEPLOYMENT_PROFILE */
  deploymentProfile: string
  /** VITE_DM_BOOTSTRAP_WRITES */
  dmCompatibilityOrderRouting: string
  /** VITE_NIP89_RELAY_HINT */
  nip89RelayHint: string
  /** VITE_NIP89_MARKET_PUBKEY */
  nip89MarketPubkey: string
  /** VITE_NIP89_MERCHANT_PUBKEY */
  nip89MerchantPubkey: string
  /** VITE_NIP89_MARKET_D_TAG */
  nip89MarketDTag: string
  /** VITE_NIP89_MERCHANT_D_TAG */
  nip89MerchantDTag: string
  /** VITE_CHECKOUT_PRICING_POLICY */
  checkoutPricingPolicy: string
  /** `window.location.hostname` in a browser, null elsewhere. */
  runtimeHostname: string | null
  /** VITE_ENABLE_LOCAL_KEY_SIGNER: "false" turns secret-key sign-in off. */
  localKeySigner?: string
  /** VITE_BTC_USD_RATE: a fixed rate instead of the rate providers. */
  btcUsdRate?: string
  /** VITE_FIAT_USD_RATES: fiat rates per USD as JSON, with a fixed rate. */
  fiatUsdRates?: string
  /**
   * The build, as scripts/vite/build_info.ts defines it: VITE_APP_VERSION,
   * VITE_BUILD_COMMIT, VITE_BUILD_BRANCH, VITE_BUILD_TIME, VITE_SOURCE_URL,
   * VITE_RELEASE_CHANNEL and VITE_PUBLIC_CONFIG_DIGEST. An unset one reads
   * as unknown.
   */
  appVersion?: string
  buildCommit?: string
  buildBranch?: string
  buildTime?: string
  sourceUrl?: string
  releaseChannel?: string
  publicConfigDigest?: string
  /**
   * Print the relay map to the browser console. The apps pass
   * `import.meta.env.DEV`, so only the dev server prints it, never a built
   * app. Default: off.
   */
  printRelayMap?: boolean
  /** VITE_BLOSSOM_SERVER_URL: replaces `settings.media.fallbackServer`. */
  blossomServerUrl?: string
  /**
   * Store settings, written in the app's code and passed through as they
   * are. Not read from the environment. Default: every setting's default.
   */
  settings?: ConduitSettingsInput
  /**
   * Integrator tuning (`ConduitConfigInput.advanced`), written in the app's
   * code and passed through as it is. Default: none (core's values).
   */
  advanced?: ConduitConfigInput["advanced"]
  /**
   * The relays, written in the app's config file; the environment's relay
   * variables are added to them (see `conduitAppConfigInput`). Default:
   * none, so VITE_DEFAULT_RELAY_URL must name the default relay.
   */
  network?: ConduitAppNetworkInput
}

/**
 * Settings for an app from its environment and config file. The relays are
 * the config file's (`env.network`) with the environment's added:
 * `VITE_DEFAULT_RELAY_URL` replaces the default relay (unset, unusable or
 * retired, the config file's stays), `VITE_SECOND_INBOX_RELAY_URL`,
 * `VITE_RELAY_URL` and `VITE_NIP89_RELAY_HINT` replace theirs when set (a
 * malformed second inbox relay throws), and the lists in
 * `VITE_DEFAULT_RELAYS`, `VITE_APP_WRITE_RELAY_URLS`,
 * `VITE_PUBLIC_RELAY_URLS` and `VITE_COMMERCE_RELAY_URLS` are added to the
 * config file's.
 */
export function conduitAppConfigInput(env: ConduitAppEnv): ConduitConfigInput {
  const network = env.network ?? {}
  const retired = new Set(uniqueRelayUrlsExcluding(network.retiredRelays ?? []))
  const blossomServerUrl = env.blossomServerUrl?.trim()
  return {
    network: {
      ...network,
      defaultRelay:
        uniqueRelayUrlsExcluding([env.defaultRelayUrl], retired)[0] ??
        network.defaultRelay ??
        "",
      secondInboxRelay: env.secondInboxRelayUrl || network.secondInboxRelay,
      relayUrl: env.relayUrl || network.relayUrl,
      additionalDefaultRelays: [
        ...(network.additionalDefaultRelays ?? []),
        ...parseRelayList(env.defaultRelays),
      ],
      additionalAppWriteRelays: [
        ...(network.additionalAppWriteRelays ?? []),
        ...parseRelayList(env.appWriteRelayUrls),
      ],
      additionalPublicRelays: [
        ...(network.additionalPublicRelays ?? []),
        ...parseRelayList(env.publicRelayUrls),
      ],
      additionalCommerceRelays: [
        ...(network.additionalCommerceRelays ?? []),
        ...parseRelayList(env.commerceRelayUrls),
      ],
      nip89RelayHint: env.nip89RelayHint || network.nip89RelayHint,
    },
    // Checked by defineConduitConfig, which names the variable on a bad value.
    lightningNetwork: env.lightningNetwork as LightningNetwork,
    cacheApiUrl: env.cacheApiUrl,
    checkoutPricingPolicy:
      env.checkoutPricingPolicy === "invoice-historical-1pct-v1"
        ? "invoice-historical-1pct-v1"
        : "signed-v1",
    nip89: {
      marketPubkey: env.nip89MarketPubkey,
      merchantPubkey: env.nip89MerchantPubkey,
      marketDTag: env.nip89MarketDTag,
      merchantDTag: env.nip89MerchantDTag,
    },
    dmCompatibilityOrderRouting: {
      profileEnabled: ["1", "true", "on"].includes(
        env.dmCompatibilityOrderRouting.trim().toLowerCase()
      ),
      deploymentProfile: env.deploymentProfile,
      runtimeHostname: env.runtimeHostname,
    },
    e2e: {
      mode: env.mode,
      relayUrl: env.e2eRelayUrl,
      publicZapReceiptHints: env.e2ePublicZapReceiptHints,
    },
    fixedRates: { btcUsd: env.btcUsdRate, fiatUsd: env.fiatUsdRates },
    build: {
      appVersion: env.appVersion,
      commitSha: env.buildCommit,
      branch: env.buildBranch,
      buildTime: env.buildTime,
      sourceUrl: env.sourceUrl,
      releaseChannel: env.releaseChannel,
      deploymentProfile: env.deploymentProfile,
      publicConfigDigest: env.publicConfigDigest,
      localKeySignerEnabled: env.localKeySigner !== "false",
    },
    // The store settings pass through as written, but for the media server
    // the environment may name.
    ...env.settings,
    media: blossomServerUrl
      ? { ...env.settings?.media, fallbackServer: blossomServerUrl }
      : env.settings?.media,
    advanced: env.advanced,
  }
}

/**
 * Configure core for an app from its raw environment and config file, and in
 * dev builds (`printRelayMap`) print the relay map to the browser console.
 */
export function configureConduitApp(env: ConduitAppEnv): ConduitConfig {
  const resolved = configure(defineConduitConfig(conduitAppConfigInput(env)))
  if (!env.printRelayMap) return resolved
  logRelayDebugConfig({
    configFileRelays: uniqueRelayUrlsExcluding([
      env.network?.defaultRelay ?? "",
      ...(env.network?.backplaneRelays ?? []),
      ...(env.network?.appRelays ?? [])
        .filter((relay) => relay.read)
        .map((relay) => relay.url),
    ]),
    envSources: [
      {
        label: "VITE_E2E_RELAY_URL",
        raw: env.e2eRelayUrl,
        relays: resolveE2eRelayIsolation(env.mode, env.e2eRelayUrl),
      },
      {
        label: "VITE_RELAY_URL",
        raw: env.relayUrl,
        relays: uniqueRelayUrlsExcluding([env.relayUrl]),
      },
      {
        label: "VITE_DEFAULT_RELAY_URL",
        raw: env.defaultRelayUrl,
        relays: uniqueRelayUrlsExcluding([env.defaultRelayUrl]),
      },
      {
        label: "VITE_SECOND_INBOX_RELAY_URL",
        raw: env.secondInboxRelayUrl,
        relays: uniqueRelayUrlsExcluding([env.secondInboxRelayUrl]),
      },
      {
        label: "VITE_DEFAULT_RELAYS",
        raw: env.defaultRelays,
        relays: parseRelayList(env.defaultRelays),
      },
      {
        label: "VITE_APP_WRITE_RELAY_URLS",
        raw: env.appWriteRelayUrls,
        relays: parseRelayList(env.appWriteRelayUrls),
      },
      {
        label: "VITE_PUBLIC_RELAY_URLS",
        raw: env.publicRelayUrls,
        relays: parseRelayList(env.publicRelayUrls),
      },
      {
        label: "VITE_COMMERCE_RELAY_URLS",
        raw: env.commerceRelayUrls,
        relays: parseRelayList(env.commerceRelayUrls),
      },
    ],
    resolved,
  })
  return resolved
}

export function getRelayBucketConfigs(
  cfg: ConduitConfig = config
): RelayBucketConfig[] {
  return [
    {
      id: "app_backplane",
      label: `${cfg.app.name} infrastructure`,
      relayUrls: cfg.appBackplaneRelayUrls,
    },
    {
      id: "core_public_fallback",
      label: "Core public fallback",
      relayUrls: cfg.corePublicFallbackRelayUrls,
    },
    {
      id: "commerce_discovery",
      label: "Commerce discovery",
      relayUrls: cfg.commerceDiscoveryRelayUrls,
    },
    {
      id: "search_index",
      label: "Search/index",
      relayUrls: cfg.searchIndexRelayUrls,
    },
    {
      id: "dm_declaration_discovery",
      label: "Private-message declaration discovery",
      relayUrls: cfg.dmDeclarationDiscoveryRelayUrls,
    },
    {
      id: "commerce_dm_fallback",
      label: "Commerce DM fallback",
      relayUrls: cfg.commerceDmFallbackRelayUrls,
    },
    {
      id: "dm_inbox_default",
      label: "Default encrypted order inbox",
      relayUrls: cfg.dmInboxDefaultRelayUrls,
    },
    {
      id: "dm_compatibility_order",
      label: "Validated-order compatibility route",
      relayUrls: cfg.dmCompatibilityOrderRelayUrls,
    },
    {
      id: "zap_public",
      label: "Zap visibility",
      relayUrls: cfg.zapRelayUrls,
    },
  ]
}

export function isMockPayments(): boolean {
  return config.lightningNetwork === "mock"
}

export function isSignet(): boolean {
  return config.lightningNetwork === "signet"
}

export function isTestnet(): boolean {
  return (
    config.lightningNetwork === "testnet" ||
    config.lightningNetwork === "signet"
  )
}

export function isMainnet(): boolean {
  return config.lightningNetwork === "mainnet"
}
