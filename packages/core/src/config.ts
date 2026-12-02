import type { ProductCatalogSourceMode } from "./protocol/catalog/catalog-perspective-authors"
import {
  APP_RELAY_REGISTRY_VERSION,
  uniqueConfiguredRelayUrls as uniqueRelayUrlsExcluding,
  normalizeConfiguredRelayUrl,
  type AppRelayDefinition,
  type ConduitCheckoutFlow,
  type ConduitConfig,
  type RelayBucketConfig,
} from "./protocol/network/app-relay-registry"
import { HEX_64 as HEX_PUBKEY_PATTERN } from "./protocol/kernel/hex"
import { normalizePubkey } from "./protocol/kernel/pubkey"
import { isValidLud16Address } from "./protocol/checkout/lightning-invoice"
import { normalizeRepositoryUrl } from "./protocol/kernel/format"
import { MAX_STOCK } from "./protocol/catalog/product-stock"
import {
  DEFAULT_PRODUCT_PRICE_CURRENCY,
  SUPPORTED_PRODUCT_PRICE_CURRENCIES,
} from "./protocol/pricing"
import {
  MAX_PRODUCT_TAG_COUNT,
  MAX_PRODUCT_TAG_LENGTH,
  MIN_PRODUCT_TAG_COUNT,
  RECOMMENDED_MAX_PRODUCT_TAG_COUNT,
  RECOMMENDED_MIN_PRODUCT_TAG_COUNT,
} from "./protocol/catalog/product-form"
import {
  MAX_PRODUCT_VARIATION_AXES,
  MAX_PRODUCT_VARIATION_COUNT,
  MAX_PRODUCT_VARIATION_VALUE_LENGTH,
} from "./protocol/catalog/product-variation-form"
import {
  isCountryCode,
  LOCKED_BLOCKED_SHIPPING_COUNTRY_CODES,
} from "./protocol/shipping/countries"
import { STRICT_ADDRESS_COUNTRY_CODES } from "./protocol/shipping/address-validation"
import {
  CHECKOUT_INTENT_MAX_ITEMS,
  CHECKOUT_INTENT_MAX_QUANTITY_PER_LINE,
} from "./protocol/checkout/checkout-intent"
import { MERCHANT_PAGE_SIZE } from "./protocol/catalog/client-hydration"
import { PROFILE_SEARCH_MIN_NETWORK_QUERY_LENGTH } from "./protocol/identity/profile-search-ranking"
import { ACCOUNT_SUGGESTION_LIMIT } from "./protocol/identity/account-search"
import { PROFILE_FIELD_MAX_LENGTHS } from "./protocol/identity/profile-schema"
import { MAX_PRIVATE_FILE_BYTES } from "./protocol/messaging/private-file-message"
import {
  PROJECT_TIP_AMOUNTS_SATS,
  PROJECT_TIP_MIN_SATS,
} from "./protocol/checkout/project-tip-authorization"

// Configuration for @conduit/core.
//
// Core reads no environment. An app turns its own environment into a typed
// object with `defineConduitConfig` and hands it over with `configure`, first
// thing in its entry file. Until then every read of `config` throws.
//
// This file is also the one place relay endpoints are written down (the relay
// policy check enforces that), so it carries a relay set as a preset: the
// CANONICAL_* constants and `conduitAppConfigInput`. An app may pass its own
// relays instead.
//
// The store settings (`ConduitSettingsInput`: store name and links, catalog,
// checkout, tips and their recipient, pricing, inventory, listing rules,
// shipping, browse, search, profile and message limits) are plain values an
// app writes in code, not environment variables. Each has a neutral default,
// so an app passes only the ones it changes.

export {
  APP_RELAY_REGISTRY_VERSION,
  type AppRelayDefinition,
  type AppRelayNip65Mode,
  type ConduitCheckoutFlow,
  type ConduitConfig,
  type RelayBucketConfig,
  type RelayBucketId,
} from "./protocol/network/app-relay-registry"

export const CANONICAL_APP_RELAY_DEFINITIONS: readonly AppRelayDefinition[] = [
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
    read: true,
    write: true,
    commerce: true,
    privateInbox: true,
    nip65Preset: "read_write",
    nip17Preset: true,
  },
]

export const CANONICAL_APP_READ_RELAYS = CANONICAL_APP_RELAY_DEFINITIONS.filter(
  (relay) => relay.read
).map((relay) => relay.url)
export const CANONICAL_APP_BACKPLANE_RELAYS =
  CANONICAL_APP_RELAY_DEFINITIONS.filter(
    (relay) => relay.operator === "conduit"
  ).map((relay) => relay.url)
export const CANONICAL_APP_WRITE_RELAYS =
  CANONICAL_APP_RELAY_DEFINITIONS.filter((relay) => relay.write).map(
    (relay) => relay.url
  )
export const CANONICAL_CORE_PUBLIC_FALLBACK_RELAYS = CANONICAL_APP_READ_RELAYS
/**
 * Clave's push-wake proxy only watches this relay. Keep it in the Nostr
 * Connect pairing set so a backgrounded Clave (iOS) is woken for later sign
 * requests; it is not a general read or write relay for the apps.
 */
export const CLAVE_PUSH_RELAY = "wss://relay.powr.build"
export const CANONICAL_COMMERCE_DISCOVERY_RELAYS =
  CANONICAL_APP_RELAY_DEFINITIONS.filter((relay) => relay.commerce).map(
    (relay) => relay.url
  )
// Market product NIP-50 uses the primary entry. Ditto remains a secondary
// search index for other discovery paths.
export const CANONICAL_SEARCH_INDEX_RELAYS = CANONICAL_APP_READ_RELAYS
export const CANONICAL_DM_DECLARATION_DISCOVERY_RELAYS =
  CANONICAL_APP_READ_RELAYS
/**
 * Bounded compatibility reads for encrypted commerce messages, limited to the
 * protected app inbox relays (where new inboxes were declared before they
 * moved to the default relay) and aligned with the validated-order registry.
 * Do not use this set when creating a kind-10050 inbox declaration.
 */
export const CANONICAL_COMMERCE_DM_FALLBACK_RELAYS =
  CANONICAL_APP_RELAY_DEFINITIONS.filter((relay) => relay.privateInbox).map(
    (relay) => relay.url
  )
/**
 * Validated-order compatibility routing (CND-208): explicit operator-approved
 * registry for temporary compatibility writes of validated kind-16 order
 * messages when a recipient has no usable kind-10050 declaration. Never
 * extend this with arbitrary NIP-65, local OUT, or public relays.
 */
export const CANONICAL_DM_COMPATIBILITY_ORDER_RELAYS =
  CANONICAL_COMMERCE_DM_FALLBACK_RELAYS
export const CANONICAL_ZAP_PUBLIC_RELAYS = [
  "wss://nos.lol",
  "wss://relay.ditto.pub",
  "wss://relay.primal.net",
  "wss://relay.plebeian.market",
]
export const CANONICAL_DEFAULT_RELAYS = [
  ...new Set([
    ...CANONICAL_APP_BACKPLANE_RELAYS,
    ...CANONICAL_CORE_PUBLIC_FALLBACK_RELAYS,
  ]),
]
/** Validation only for already-staged exact compatibility wraps. */
export const HISTORICAL_COMPATIBILITY_ORDER_RELAYS = [
  "wss://relay.conduit.market",
  "wss://relay.ditto.pub",
  "wss://conduit-congee.fly.dev",
]
export const RETIRED_CONDUIT_RELAY_URL = "wss://conduit-congee.fly.dev"
const RETIRED_DEFAULT_RELAYS = new Set([RETIRED_CONDUIT_RELAY_URL])
const FALLBACK_RELAY_URL = CANONICAL_APP_BACKPLANE_RELAYS[0]!
const CONFIG_ERROR_PREFIX = "@conduit/core config:"
const RELAY_DEBUG_BANNER = "RELAY MAP"

function uniqueConfiguredRelayUrls(urls: readonly string[]): string[] {
  return uniqueRelayUrlsExcluding(urls, RETIRED_DEFAULT_RELAYS)
}

function parseRelayList(raw: string): string[] {
  return uniqueConfiguredRelayUrls(raw.split(","))
}

export function isRetiredDefaultRelayUrl(input: string): boolean {
  const normalized = normalizeConfiguredRelayUrl(input)
  return !!normalized && RETIRED_DEFAULT_RELAYS.has(normalized)
}

export function resolveE2eRelayIsolation(
  mode: string,
  rawRelayUrl: string
): string[] {
  if (!rawRelayUrl.trim()) return []
  if (mode !== "mock") {
    throw new Error("VITE_E2E_RELAY_URL is only allowed in Vite mock mode")
  }

  const relayUrls = uniqueConfiguredRelayUrls([rawRelayUrl])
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
    // Receipt hints in a signed request are not permission for network access.
    // The dedicated public-zap rehearsal still blocks all public transports.
    zapRelayUrls: publicZapReceiptHints
      ? [...CANONICAL_ZAP_PUBLIC_RELAYS]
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
  codeDefaults: readonly string[]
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
      "Code defaults:",
      formatRelayDebugList(input.codeDefaults),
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
}

const DEFAULT_RELAY_REQUIRED_MESSAGE =
  `${CONFIG_ERROR_PREFIX} network.defaultRelay is required and must be one relay URL (wss://...). ` +
  "An app reads it from its environment (VITE_DEFAULT_RELAY_URL) and passes it to defineConduitConfig; " +
  "core has no built-in fallback relay."

function resolveSecondInboxRelay(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value === "string" && !value.trim()) return null
  // One URL: a list ("a,b" or "a b") would otherwise parse as one odd host.
  const relay =
    typeof value === "string" && !/[\s,]/.test(value.trim())
      ? normalizeConfiguredRelayUrl(value)
      : null
  if (!relay) {
    throw new Error(
      `${CONFIG_ERROR_PREFIX} network.secondInboxRelay must be one relay URL (wss://...), not ${JSON.stringify(value)}. ` +
        "An app reads it from its environment (VITE_SECOND_INBOX_RELAY_URL); leave it unset for one inbox relay."
    )
  }
  return relay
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
    throw new Error(
      `${CONFIG_ERROR_PREFIX} lightningNetwork must be one of ${quotedList(LIGHTNING_NETWORKS)}, not ${JSON.stringify(value)}. ` +
        "An app reads it from its environment (VITE_LIGHTNING_NETWORK); leave it unset for mainnet."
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
    throw new Error(
      `${CONFIG_ERROR_PREFIX} ${key} must be true or false, not ${JSON.stringify(value)}.`
    )
  }
  return value
}

/**
 * A number setting in [min, max]: whole, or with at most `decimals` decimal
 * places. Unset is the fallback; any other value out of range throws, never
 * clamped.
 */
function resolveNumberSetting(
  value: unknown,
  key: string,
  fallback: number,
  { min, max, decimals = 0 }: { min: number; max: number; decimals?: number }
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
    throw new Error(
      `${CONFIG_ERROR_PREFIX} ${key} must be ${kind} from ${min} to ${max}, not ${JSON.stringify(value)}.`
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
    throw new Error(
      `${CONFIG_ERROR_PREFIX} ${key} must be an http(s) origin such as "https://shop.example.com", not ${JSON.stringify(value)}.`
    )
  }
  return url.origin
}

const HOSTNAME_PATTERN = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/

function resolveHostList(value: unknown, key: string): string[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) {
    throw new Error(`${CONFIG_ERROR_PREFIX} ${key} must be a list of hosts.`)
  }
  return value.map((host: unknown, index) => {
    if (typeof host !== "string" || !HOSTNAME_PATTERN.test(host)) {
      throw new Error(
        `${CONFIG_ERROR_PREFIX} ${key}[${index}] must be a lowercase host name, not ${JSON.stringify(host)}.`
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
    throw new Error(`${CONFIG_ERROR_PREFIX} ${key} must be a list of pairs.`)
  }
  return value.map((pair: unknown, index) => {
    if (!Array.isArray(pair) || pair.length !== 2) {
      throw new Error(
        `${CONFIG_ERROR_PREFIX} ${key}[${index}] must be a [shop host, seller app host] pair.`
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

function resolveConduitSettings(
  input: ConduitSettingsInput
): Pick<ConduitConfig, ConduitSettingsKey> {
  const name: unknown = input.app?.name ?? "My Shop"
  if (typeof name !== "string" || !name.trim()) {
    throw new Error(
      `${CONFIG_ERROR_PREFIX} app.name must be a non-empty string, not ${JSON.stringify(name)}.`
    )
  }
  const clientTag: unknown = input.app?.clientTag ?? clientTagFromName(name)
  if (typeof clientTag !== "string" || !CLIENT_TAG_PATTERN.test(clientTag)) {
    throw new Error(
      `${CONFIG_ERROR_PREFIX} app.clientTag must be 1 to 128 letters, digits, ".", "_" or "-", not ${JSON.stringify(clientTag)}.`
    )
  }

  const requestedSource: unknown = input.catalog?.defaultSource ?? "combined"
  // "conduit" is the earlier name of the curated source.
  const defaultSource =
    requestedSource === "conduit" ? "curated" : requestedSource
  if (
    !CATALOG_SOURCE_MODES.includes(defaultSource as ProductCatalogSourceMode)
  ) {
    throw new Error(
      `${CONFIG_ERROR_PREFIX} catalog.defaultSource must be one of ${quotedList(CATALOG_SOURCE_MODES)}, not ${JSON.stringify(defaultSource)}.`
    )
  }

  const curatedMerchantPubkeys: unknown =
    input.catalog?.curatedMerchantPubkeys ?? []
  if (!Array.isArray(curatedMerchantPubkeys)) {
    throw new Error(
      `${CONFIG_ERROR_PREFIX} catalog.curatedMerchantPubkeys must be a list of hex or npub public keys.`
    )
  }
  const curatedHexPubkeys = curatedMerchantPubkeys.map(
    (pubkey: unknown, index) => {
      const hex =
        typeof pubkey !== "string"
          ? null
          : HEX_PUBKEY_PATTERN.test(pubkey)
            ? pubkey
            : pubkey.startsWith("npub1")
              ? normalizePubkey(pubkey)
              : null
      if (!hex) {
        throw new Error(
          `${CONFIG_ERROR_PREFIX} catalog.curatedMerchantPubkeys[${index}] must be a 64-character lowercase hex public key or an npub key, not ${JSON.stringify(pubkey)}.`
        )
      }
      return hex
    }
  )

  const flows: unknown = input.checkout?.flows ?? CHECKOUT_FLOWS
  if (!Array.isArray(flows) || flows.length === 0) {
    throw new Error(
      `${CONFIG_ERROR_PREFIX} checkout.flows must list at least one of ${quotedList(CHECKOUT_FLOWS)}.`
    )
  }
  for (const flow of flows as unknown[]) {
    if (!CHECKOUT_FLOWS.includes(flow as ConduitCheckoutFlow)) {
      throw new Error(
        `${CONFIG_ERROR_PREFIX} checkout.flows may only contain ${quotedList(CHECKOUT_FLOWS)}, not ${JSON.stringify(flow)}.`
      )
    }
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
    },
    catalog: {
      defaultSource: defaultSource as ProductCatalogSourceMode,
      curatedMerchantPubkeys: curatedHexPubkeys,
    },
    checkout: {
      flows: [...new Set(flows as ConduitCheckoutFlow[])],
      guest: {
        enabled: resolveBooleanSetting(
          input.checkout?.guest?.enabled,
          "checkout.guest.enabled",
          true
        ),
        requirePhone: resolveBooleanSetting(
          input.checkout?.guest?.requirePhone,
          "checkout.guest.requirePhone",
          false
        ),
      },
      underpaymentTolerancePercent: resolveNumberSetting(
        input.checkout?.underpaymentTolerancePercent,
        "checkout.underpaymentTolerancePercent",
        10,
        { min: 0, max: 10, decimals: 1 }
      ),
      limits: {
        maxLines: resolveNumberSetting(
          input.checkout?.limits?.maxLines,
          "checkout.limits.maxLines",
          CHECKOUT_INTENT_MAX_ITEMS,
          { min: 1, max: CHECKOUT_INTENT_MAX_ITEMS }
        ),
        maxQuantityPerLine: resolveNumberSetting(
          input.checkout?.limits?.maxQuantityPerLine,
          "checkout.limits.maxQuantityPerLine",
          CHECKOUT_INTENT_MAX_QUANTITY_PER_LINE,
          { min: 1, max: CHECKOUT_INTENT_MAX_QUANTITY_PER_LINE }
        ),
      },
    },
    tips: resolveTipSettings(input.tips, name.trim()),
    pricing: {
      rateMaxAgeMs: resolveNumberSetting(
        input.pricing?.rateMaxAgeMs,
        "pricing.rateMaxAgeMs",
        300_000,
        { min: 30_000, max: 3_600_000 }
      ),
    },
    inventory: {
      lowStockBuffer: resolveNumberSetting(
        input.inventory?.lowStockBuffer,
        "inventory.lowStockBuffer",
        0,
        { min: 0, max: MAX_STOCK }
      ),
      lowStockWarning: resolveNumberSetting(
        input.inventory?.lowStockWarning,
        "inventory.lowStockWarning",
        5,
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
          MERCHANT_PAGE_SIZE,
          { min: 1, max: 100 }
        ),
        sellers: resolveNumberSetting(
          input.browse?.pageSizes?.sellers,
          "browse.pageSizes.sellers",
          MERCHANT_PAGE_SIZE,
          { min: 1, max: 100 }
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
        MAX_PRIVATE_FILE_BYTES,
        { min: 1024, max: MAX_PRIVATE_FILE_BYTES }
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
  allowedText: string
): string[] {
  if (value === undefined || value === null) return [...fallback]
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(
      `${CONFIG_ERROR_PREFIX} ${key} must be a non-empty list of ${allowedText}.`
    )
  }
  const seen = new Set<string>()
  for (const [index, code] of (value as unknown[]).entries()) {
    if (typeof code !== "string" || !allowed(code)) {
      throw new Error(
        `${CONFIG_ERROR_PREFIX} ${key}[${index}] must be one of ${allowedText}, not ${JSON.stringify(code)}.`
      )
    }
    if (seen.has(code)) {
      throw new Error(
        `${CONFIG_ERROR_PREFIX} ${key} lists ${JSON.stringify(code)} twice.`
      )
    }
    seen.add(code)
  }
  return [...seen]
}

/** The `listing` block: each limit at or below its ceiling in core. */
function resolveListingSettings(
  input: ConduitSettingsInput["listing"]
): ConduitConfig["listing"] {
  const supported: readonly string[] = SUPPORTED_PRODUCT_PRICE_CURRENCIES
  const currencies = resolveCodeListSetting(
    input?.currencies,
    "listing.currencies",
    supported,
    (code) => supported.includes(code),
    `the supported price currencies (${supported.join(", ")})`
  )
  const fallbackCurrency = currencies.includes(DEFAULT_PRODUCT_PRICE_CURRENCY)
    ? DEFAULT_PRODUCT_PRICE_CURRENCY
    : currencies[0]!
  const defaultCurrency: unknown = input?.defaultCurrency ?? fallbackCurrency
  if (
    typeof defaultCurrency !== "string" ||
    !currencies.includes(defaultCurrency)
  ) {
    throw new Error(
      `${CONFIG_ERROR_PREFIX} listing.defaultCurrency must be one of listing.currencies (${currencies.join(", ")}), not ${JSON.stringify(defaultCurrency)}.`
    )
  }

  const tags = input?.tags
  const maxTags = resolveNumberSetting(
    tags?.max,
    "listing.tags.max",
    MAX_PRODUCT_TAG_COUNT,
    { min: 1, max: MAX_PRODUCT_TAG_COUNT }
  )
  const minTags = resolveNumberSetting(
    tags?.min,
    "listing.tags.min",
    Math.min(MIN_PRODUCT_TAG_COUNT, maxTags),
    { min: 0, max: maxTags }
  )
  // The suggested range defaults to 5-12, moved inside a narrower [min, max];
  // a value the app writes must already be inside it.
  const within = (value: number) => Math.min(Math.max(value, minTags), maxTags)
  const recommendedMin = resolveNumberSetting(
    tags?.recommended?.min,
    "listing.tags.recommended.min",
    within(RECOMMENDED_MIN_PRODUCT_TAG_COUNT),
    { min: minTags, max: maxTags }
  )
  const recommendedMax = resolveNumberSetting(
    tags?.recommended?.max,
    "listing.tags.recommended.max",
    Math.max(within(RECOMMENDED_MAX_PRODUCT_TAG_COUNT), recommendedMin),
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
        MAX_PRODUCT_TAG_LENGTH,
        { min: 1, max: MAX_PRODUCT_TAG_LENGTH }
      ),
      recommended: { min: recommendedMin, max: recommendedMax },
    },
    variations: {
      maxAxes: resolveNumberSetting(
        variations?.maxAxes,
        "listing.variations.maxAxes",
        MAX_PRODUCT_VARIATION_AXES,
        { min: 1, max: MAX_PRODUCT_VARIATION_AXES }
      ),
      maxCombinations: resolveNumberSetting(
        variations?.maxCombinations,
        "listing.variations.maxCombinations",
        MAX_PRODUCT_VARIATION_COUNT,
        { min: 1, max: MAX_PRODUCT_VARIATION_COUNT }
      ),
      maxValueLength: resolveNumberSetting(
        variations?.maxValueLength,
        "listing.variations.maxValueLength",
        MAX_PRODUCT_VARIATION_VALUE_LENGTH,
        { min: 1, max: MAX_PRODUCT_VARIATION_VALUE_LENGTH }
      ),
    },
  }
}

/** The `shipping` block: blocked countries keep the locked ones. */
function resolveShippingSettings(
  input: ConduitSettingsInput["shipping"]
): ConduitConfig["shipping"] {
  const locked: readonly string[] = LOCKED_BLOCKED_SHIPPING_COUNTRY_CODES
  const blockedCountries = resolveCodeListSetting(
    input?.blockedCountries,
    "shipping.blockedCountries",
    locked,
    isCountryCode,
    'uppercase ISO country codes such as "FR"'
  )
  const missing = locked.filter((code) => !blockedCountries.includes(code))
  if (missing.length > 0) {
    throw new Error(
      `${CONFIG_ERROR_PREFIX} shipping.blockedCountries must keep the locked countries ${locked.join(" ")}; missing ${missing.join(" ")}. Add codes to block more; the locked ones can not be removed.`
    )
  }
  const strict: readonly string[] = STRICT_ADDRESS_COUNTRY_CODES
  return {
    blockedCountries,
    strictAddressCountries: resolveCodeListSetting(
      input?.strictAddressCountries,
      "shipping.strictAddressCountries",
      strict,
      (code) => strict.includes(code),
      `the countries with postal data (${strict.join(", ")})`
    ),
  }
}

/** The `search` block. */
function resolveSearchSettings(
  input: ConduitSettingsInput["search"]
): ConduitConfig["search"] {
  // One relay read returns at most this many profiles per relay.
  const candidateCeiling = 24
  const accountCandidateLimit = resolveNumberSetting(
    input?.accountCandidateLimit,
    "search.accountCandidateLimit",
    20,
    { min: 1, max: candidateCeiling }
  )
  return {
    minRemoteQueryLength: resolveNumberSetting(
      input?.minRemoteQueryLength,
      "search.minRemoteQueryLength",
      PROFILE_SEARCH_MIN_NETWORK_QUERY_LENGTH,
      { min: PROFILE_SEARCH_MIN_NETWORK_QUERY_LENGTH, max: 10 }
    ),
    accountCandidateLimit,
    profileResults: resolveNumberSetting(
      input?.profileResults,
      "search.profileResults",
      Math.min(ACCOUNT_SUGGESTION_LIMIT, accountCandidateLimit),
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
    PROFILE_FIELD_MAX_LENGTHS[field],
    { min: 1, max: PROFILE_FIELD_MAX_LENGTHS[field] }
  )
}

/** The `tips` block: off by default; turned on, it needs a recipient. */
function resolveTipSettings(
  input: ConduitSettingsInput["tips"],
  storeName: string
): ConduitConfig["tips"] {
  const enabled = resolveBooleanSetting(input?.enabled, "tips.enabled", false)
  const rawAddress: unknown = input?.lightningAddress
  const lightningAddress =
    rawAddress === undefined ||
    rawAddress === null ||
    (typeof rawAddress === "string" && !rawAddress.trim())
      ? null
      : typeof rawAddress === "string" && isValidLud16Address(rawAddress)
        ? rawAddress.trim().toLowerCase()
        : undefined
  if (lightningAddress === undefined) {
    throw new Error(
      `${CONFIG_ERROR_PREFIX} tips.lightningAddress must be a Lightning address such as "tips@example.com", not ${JSON.stringify(rawAddress)}.`
    )
  }
  const rawPubkey: unknown = input?.recipientPubkey
  const recipientPubkey =
    rawPubkey === undefined || rawPubkey === null || rawPubkey === ""
      ? null
      : typeof rawPubkey === "string" && HEX_PUBKEY_PATTERN.test(rawPubkey)
        ? rawPubkey
        : undefined
  if (recipientPubkey === undefined) {
    throw new Error(
      `${CONFIG_ERROR_PREFIX} tips.recipientPubkey must be a 64-character lowercase hex public key, not ${JSON.stringify(rawPubkey)}.`
    )
  }
  const message: unknown = input?.message ?? `Supporting ${storeName}.`
  if (typeof message !== "string" || !message.trim()) {
    throw new Error(
      `${CONFIG_ERROR_PREFIX} tips.message must be a non-empty string, not ${JSON.stringify(message)}.`
    )
  }
  if (enabled && !lightningAddress) {
    throw new Error(
      `${CONFIG_ERROR_PREFIX} tips.lightningAddress is required when tips.enabled is true: the Lightning address tips are paid to.`
    )
  }
  if (enabled && !recipientPubkey) {
    throw new Error(
      `${CONFIG_ERROR_PREFIX} tips.recipientPubkey is required when tips.enabled is true: the Nostr public key of the tip recipient.`
    )
  }
  const tipCeiling = 100_000_000
  const minSats = resolveNumberSetting(
    input?.minSats,
    "tips.minSats",
    PROJECT_TIP_MIN_SATS,
    { min: 1, max: tipCeiling }
  )
  // Unset, the default amounts at or above the minimum (or the minimum).
  const defaultPresets = PROJECT_TIP_AMOUNTS_SATS.filter(
    (amount) => amount >= minSats
  )
  const presets: unknown =
    input?.presetsSats ??
    (defaultPresets.length > 0 ? defaultPresets : [minSats])
  if (
    !Array.isArray(presets) ||
    presets.length === 0 ||
    presets.length > 6 ||
    new Set(presets).size !== presets.length
  ) {
    throw new Error(
      `${CONFIG_ERROR_PREFIX} tips.presetsSats must list 1 to 6 different amounts, not ${JSON.stringify(presets)}.`
    )
  }
  const presetsSats = (presets as unknown[]).map((amount, index) =>
    resolveNumberSetting(amount ?? NaN, `tips.presetsSats[${index}]`, 0, {
      min: minSats,
      max: tipCeiling,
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
 * Turn an app's settings into the resolved configuration core reads. Pure:
 * no environment, no browser. Throws on settings core cannot run with.
 */
export function defineConduitConfig(input: ConduitConfigInput): ConduitConfig {
  const network = input?.network
  const defaultRelay =
    typeof network?.defaultRelay === "string"
      ? normalizeConfiguredRelayUrl(network.defaultRelay)
      : null
  if (!network || !defaultRelay) throw new Error(DEFAULT_RELAY_REQUIRED_MESSAGE)
  const secondInboxRelay = resolveSecondInboxRelay(network.secondInboxRelay)

  const registry: readonly AppRelayDefinition[] = network.appRelays ?? [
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
  for (const relay of registry) {
    if (!normalizeConfiguredRelayUrl(relay.url)) {
      throw new Error(
        `${CONFIG_ERROR_PREFIX} network.appRelays contains an invalid relay URL: ${JSON.stringify(relay.url)}`
      )
    }
  }
  const backplaneRelays = network.backplaneRelays ?? [defaultRelay]
  const zapPublicRelays = network.zapRelays ?? [defaultRelay]
  const registryUrls = (
    include: (relay: AppRelayDefinition) => boolean
  ): string[] => registry.filter(include).map((relay) => relay.url)

  const e2eMode = input.e2e?.mode ?? ""
  const e2eRelayUrls = resolveE2eRelayIsolation(
    e2eMode,
    input.e2e?.relayUrl ?? ""
  )
  const e2ePublicZapReceiptHints = resolveE2ePublicZapReceiptHints(
    e2eMode,
    e2eRelayUrls,
    input.e2e?.publicZapReceiptHints ?? ""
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
  const settings = resolveConduitSettings(input)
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
    checkoutPricingPolicy:
      input.checkoutPricingPolicy === "invoice-historical-1pct-v1"
        ? "invoice-historical-1pct-v1"
        : "signed-v1",
    fixedRates: {
      btcUsd: input.fixedRates?.btcUsd ?? "",
      fiatUsd: input.fixedRates?.fiatUsd ?? "",
    },
    build: resolveBuildInfo(input),
    ...settings,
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
} satisfies Record<keyof ConduitConfig, true>) as (keyof ConduitConfig)[]

function notConfiguredError(key: string): Error {
  return new Error(
    `@conduit/core is not configured: config.${key} was read before configure() was called. ` +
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
 * The raw environment of an app that uses the preset above, one string per
 * variable ("" when unset), and the app's store settings. The app's env.ts
 * fills it from `import.meta.env`; scripts and tests fill it from
 * `process.env`.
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
  /**
   * Store settings, written in the app's code and passed through as they
   * are. Not read from the environment. Default: every setting's default.
   */
  settings?: ConduitSettingsInput
}

/**
 * Settings for an app that uses the preset: the canonical relay set above
 * plus the overrides its environment may carry. `VITE_DEFAULT_RELAY_URL`
 * overrides the default relay; unset (or unusable) it is the first
 * backplane relay. `VITE_SECOND_INBOX_RELAY_URL` adds a second relay to new
 * private inboxes; a malformed value throws.
 */
export function conduitAppConfigInput(env: ConduitAppEnv): ConduitConfigInput {
  return {
    network: {
      defaultRelay:
        uniqueConfiguredRelayUrls([env.defaultRelayUrl])[0] ??
        FALLBACK_RELAY_URL,
      secondInboxRelay: env.secondInboxRelayUrl,
      appRelays: CANONICAL_APP_RELAY_DEFINITIONS,
      backplaneRelays: CANONICAL_APP_BACKPLANE_RELAYS,
      zapRelays: CANONICAL_ZAP_PUBLIC_RELAYS,
      relayUrl: env.relayUrl,
      additionalDefaultRelays: parseRelayList(env.defaultRelays),
      additionalAppWriteRelays: parseRelayList(env.appWriteRelayUrls),
      additionalPublicRelays: parseRelayList(env.publicRelayUrls),
      additionalCommerceRelays: parseRelayList(env.commerceRelayUrls),
      nip89RelayHint: env.nip89RelayHint,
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
    app: env.settings?.app,
    catalog: env.settings?.catalog,
    checkout: env.settings?.checkout,
    tips: env.settings?.tips,
    pricing: env.settings?.pricing,
    inventory: env.settings?.inventory,
    listing: env.settings?.listing,
    shipping: env.settings?.shipping,
    browse: env.settings?.browse,
    search: env.settings?.search,
    profile: env.settings?.profile,
    messages: env.settings?.messages,
  }
}

/**
 * Configure core for an app that uses the preset, from its raw environment,
 * and in dev builds (`printRelayMap`) print the relay map to the browser
 * console.
 */
export function configureConduitApp(env: ConduitAppEnv): ConduitConfig {
  const resolved = configure(defineConduitConfig(conduitAppConfigInput(env)))
  if (!env.printRelayMap) return resolved
  logRelayDebugConfig({
    codeDefaults: uniqueConfiguredRelayUrls(CANONICAL_DEFAULT_RELAYS),
    envSources: [
      {
        label: "VITE_E2E_RELAY_URL",
        raw: env.e2eRelayUrl,
        relays: resolveE2eRelayIsolation(env.mode, env.e2eRelayUrl),
      },
      {
        label: "VITE_RELAY_URL",
        raw: env.relayUrl,
        relays: uniqueConfiguredRelayUrls([env.relayUrl]),
      },
      {
        label: "VITE_DEFAULT_RELAY_URL",
        raw: env.defaultRelayUrl,
        relays: uniqueConfiguredRelayUrls([env.defaultRelayUrl]),
      },
      {
        label: "VITE_SECOND_INBOX_RELAY_URL",
        raw: env.secondInboxRelayUrl,
        relays: uniqueConfiguredRelayUrls([env.secondInboxRelayUrl]),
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
