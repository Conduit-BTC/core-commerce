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

// Configuration for @conduit/core.
//
// Core reads no environment. An app turns its own environment into a typed
// object with `defineConduitConfig` and hands it over with `configure`, first
// thing in its entry file. Until then every read of `config` throws.
//
// This file is also the one place relay endpoints are written down (the relay
// policy check enforces that), so it carries the relay set of the first-party
// Conduit apps as a preset: the CANONICAL_* constants and
// `conduitAppConfigInput`. A template app passes its own relays instead.
//
// The store settings (`ConduitSettingsInput`: product name, catalog, checkout,
// tips) are plain values an app writes in code, not environment variables.
// Each has a default, so an app passes only the ones it changes.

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
    fallbackName: "Conduit Marketplace Relay",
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
 * requests; it is not a general read or write relay for Conduit.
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
const OFFICIAL_PRODUCTION_APP_HOSTNAMES = new Set([
  "shop.conduit.market",
  "sell.conduit.market",
])
const SIGNET_PAGES_PROJECT_HOSTNAMES = [
  "conduit-market-signet.pages.dev",
  "conduit-merchant-signet.pages.dev",
] as const
const PUBLIC_REPO_ISSUES_URL =
  "https://github.com/Conduit-BTC/conduit-mono/issues"
const CONDUIT_RELAY_DEBUG_BANNER = [
  "\x1b[38;2;187;0;255m                 ⣾⣿⡆",
  "            ⢰⣿⣷  ⣿⣿⡇ ⣼⣿⣷",
  "            ⢸⣿⣿  ⣿⣿⡇ ⣿⣿⣿",
  "            ⢸⣿⣿  ⣿⣿⡇ ⣿⣿⣿",
  "            ⢸⣿⣿  ⣿⣿⡇ ⣿⣿⣿",
  "        ⣠⡀  ⢸⣿⣿  ⣿⣿⡇ ⣿⣿⣿  ⢀⣠⡀",
  "        ⣿⣿⡆ ⢸⣿⣿  ⣿⣿⡇ ⣿⣿⣿ ⢠⣾⣿⡇",
  "        ⣿⣿⣏ ⢸⣿⣿⣄⣰⣿⣿⣧⣀⣿⣿⣿ ⢸⣿⣿⡇",
  "        ⣿⣿⣷⣀⣼⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣄⣼⣿⣿⡇",
  "        ⣿⣿⣿⣿⣿⣿⣿⣿⣿⠏ ⣿⣿⣿⣿⣿⣿⣿⣿⣿⡇",
  "        ⣿⣿⣿⣿⣿⣿⣿⡿⠁ ⠸⠿⠿⠿⣿⣿⣿⣿⣿⣿⠁",
  "        ⠸⣿⣿⣿⣿⣿⡏      ⣠⣿⣿⣿⣿⣿⡟",
  "         ⠹⣿⣿⣿⣿⣿⣿⣿⡿ ⢀⣾⣿⣿⣿⣿⣿⡿⠁",
  "          ⠘⢿⣿⣿⣿⣿⣿⣇⣰⣿⣿⣿⣿⣿⡿⠋",
  "            ⠈⠛⠿⢿⣿⣿⣿⣿⣿⠿⠟⠋",
  "",
  "      ____ ___  _   _ ____  _   _ ___ _____",
  "     / ___/ _ \\| \\ | |  _ \\| | | |_ _|_   _|",
  "    | |  | | | |  \\| | | | | | | || |  | |",
  "    | |__| |_| | |\\  | |_| | |_| || |  | |",
  "     \\____\\___/|_| \\_|____/ \\___/|___| |_|",
  "",
  "                 RELAY MAP\x1b[0m",
].join("\n")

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
 * Cloudflare release-access controls.
 */
export function resolveDmCompatibilityOrderRoutingEnabled(input: {
  profileEnabled: boolean
  deploymentProfile: string
  runtimeHostname?: string | null
}): boolean {
  if (!input.profileEnabled) return false

  const deploymentProfile = input.deploymentProfile.trim().toLowerCase()
  const runtimeHostname = (input.runtimeHostname ?? "")
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "")

  if (OFFICIAL_PRODUCTION_APP_HOSTNAMES.has(runtimeHostname)) {
    return deploymentProfile === "production"
  }

  if (
    SIGNET_PAGES_PROJECT_HOSTNAMES.some(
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
  }
}): void {
  if (typeof window === "undefined") return

  console.log(
    [
      CONDUIT_RELAY_DEBUG_BANNER,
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
      "",
      `Have feedback? Submit an issue: ${PUBLIC_REPO_ISSUES_URL}`,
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
    /** The product name used in interface text. Default "Conduit". */
    name?: string
  }
  catalog?: {
    /**
     * The catalog source a shopper starts on: sellers they follow
     * ("following"), the curated list ("conduit"), or both ("combined").
     * Default "combined".
     */
    defaultSource?: ProductCatalogSourceMode
    /**
     * The app's curated seller list, as 64-character lowercase hex public
     * keys. Default: empty.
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
  }
  tips?: {
    /**
     * Whether the apps show the "Leave a Tip" entry (tips go to the Conduit
     * project). When false no tip can be prepared. Default true.
     */
    enabled?: boolean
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
  nip89?: {
    marketPubkey?: string | null
    merchantPubkey?: string | null
    marketDTag?: string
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
  "Conduit config: network.defaultRelay is required and must be one relay URL (wss://...). " +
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
      `Conduit config: network.secondInboxRelay must be one relay URL (wss://...), not ${JSON.stringify(value)}. ` +
        "An app reads it from its environment (VITE_SECOND_INBOX_RELAY_URL); leave it unset for one inbox relay."
    )
  }
  return relay
}

// The values each store setting accepts. The `satisfies` makes a missing or
// extra value a compile error.
const CATALOG_SOURCE_MODES = Object.keys({
  following: true,
  conduit: true,
  combined: true,
} satisfies Record<
  ProductCatalogSourceMode,
  true
>) as ProductCatalogSourceMode[]
const CHECKOUT_FLOWS = Object.keys({
  pay_now: true,
  order_first: true,
} satisfies Record<ConduitCheckoutFlow, true>) as ConduitCheckoutFlow[]

function quotedList(values: readonly string[]): string {
  return values.map((value) => JSON.stringify(value)).join(", ")
}

function resolveBooleanSetting(
  value: unknown,
  key: string,
  fallback: boolean
): boolean {
  if (value === undefined || value === null) return fallback
  if (typeof value !== "boolean") {
    throw new Error(
      `Conduit config: ${key} must be true or false, not ${JSON.stringify(value)}.`
    )
  }
  return value
}

function resolveConduitSettings(
  input: ConduitSettingsInput
): Pick<ConduitConfig, "app" | "catalog" | "checkout" | "tips"> {
  const name: unknown = input.app?.name ?? "Conduit"
  if (typeof name !== "string" || !name.trim()) {
    throw new Error(
      `Conduit config: app.name must be a non-empty string, not ${JSON.stringify(name)}.`
    )
  }

  const defaultSource: unknown = input.catalog?.defaultSource ?? "combined"
  if (
    !CATALOG_SOURCE_MODES.includes(defaultSource as ProductCatalogSourceMode)
  ) {
    throw new Error(
      `Conduit config: catalog.defaultSource must be one of ${quotedList(CATALOG_SOURCE_MODES)}, not ${JSON.stringify(defaultSource)}.`
    )
  }

  const curatedMerchantPubkeys: unknown =
    input.catalog?.curatedMerchantPubkeys ?? []
  if (!Array.isArray(curatedMerchantPubkeys)) {
    throw new Error(
      "Conduit config: catalog.curatedMerchantPubkeys must be a list of hex public keys."
    )
  }
  curatedMerchantPubkeys.forEach((pubkey: unknown, index) => {
    if (typeof pubkey !== "string" || !HEX_PUBKEY_PATTERN.test(pubkey)) {
      throw new Error(
        `Conduit config: catalog.curatedMerchantPubkeys[${index}] must be a 64-character lowercase hex public key, not ${JSON.stringify(pubkey)}.`
      )
    }
  })

  const flows: unknown = input.checkout?.flows ?? CHECKOUT_FLOWS
  if (!Array.isArray(flows) || flows.length === 0) {
    throw new Error(
      `Conduit config: checkout.flows must list at least one of ${quotedList(CHECKOUT_FLOWS)}.`
    )
  }
  for (const flow of flows as unknown[]) {
    if (!CHECKOUT_FLOWS.includes(flow as ConduitCheckoutFlow)) {
      throw new Error(
        `Conduit config: checkout.flows may only contain ${quotedList(CHECKOUT_FLOWS)}, not ${JSON.stringify(flow)}.`
      )
    }
  }

  return {
    app: { name: name.trim() },
    catalog: {
      defaultSource: defaultSource as ProductCatalogSourceMode,
      curatedMerchantPubkeys: [...(curatedMerchantPubkeys as string[])],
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
    },
    tips: {
      enabled: resolveBooleanSetting(input.tips?.enabled, "tips.enabled", true),
    },
  }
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
        `Conduit config: network.appRelays contains an invalid relay URL: ${JSON.stringify(relay.url)}`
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
  const dmCompatibilityOrderRoutingEnabled =
    resolveDmCompatibilityOrderRoutingEnabled({
      profileEnabled:
        input.dmCompatibilityOrderRouting?.profileEnabled ?? false,
      deploymentProfile:
        input.dmCompatibilityOrderRouting?.deploymentProfile ?? "",
      runtimeHostname:
        input.dmCompatibilityOrderRouting?.runtimeHostname ?? null,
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
    lightningNetwork: input.lightningNetwork || "mainnet",
    nip89RelayHint:
      uniqueConfiguredRelayUrls([network.nip89RelayHint ?? ""])[0] ??
      uniqueConfiguredRelayUrls(registryUrls((relay) => relay.write))[0] ??
      relayUrl,
    nip89MarketPubkey: input.nip89?.marketPubkey?.trim() || null,
    nip89MerchantPubkey: input.nip89?.merchantPubkey?.trim() || null,
    nip89MarketDTag: input.nip89?.marketDTag?.trim() || "conduit-market",
    nip89MerchantDTag: input.nip89?.merchantDTag?.trim() || "conduit-merchant",
    checkoutPricingPolicy:
      input.checkoutPricingPolicy === "invoice-historical-1pct-v1"
        ? "invoice-historical-1pct-v1"
        : "signed-v1",
    ...resolveConduitSettings(input),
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
  app: true,
  catalog: true,
  checkout: true,
  tips: true,
} satisfies Record<keyof ConduitConfig, true>) as (keyof ConduitConfig)[]

function notConfiguredError(key: string): Error {
  return new Error(
    `@conduit/core is not configured: config.${key} was read before configure() was called. ` +
      "Call configure(defineConduitConfig({ ... })) from the first module the app's entry file imports " +
      "(see apps/market/src/env.ts). Tests and scripts get a configured core from scripts/support/configure_core.ts " +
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
 * The raw environment of a first-party Conduit app, one string per variable
 * ("" when unset), and the app's store settings. The app's env.ts fills it
 * from `import.meta.env`; scripts and tests fill it from `process.env`.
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
  /**
   * Store settings, written in the app's code and passed through as they
   * are. Not read from the environment. Default: every setting's default.
   */
  settings?: ConduitSettingsInput
}

/**
 * The first-party Conduit apps' settings: the canonical relay set above plus
 * the overrides their environment may carry. `VITE_DEFAULT_RELAY_URL`
 * overrides the default relay; unset (or unusable) it is the first Conduit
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
    lightningNetwork: (env.lightningNetwork ||
      "mainnet") as ConduitConfig["lightningNetwork"],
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
    app: env.settings?.app,
    catalog: env.settings?.catalog,
    checkout: env.settings?.checkout,
    tips: env.settings?.tips,
  }
}

/**
 * Configure core for a first-party Conduit app from its raw environment and
 * print the relay map to the browser console.
 */
export function configureConduitApp(env: ConduitAppEnv): ConduitConfig {
  const resolved = configure(defineConduitConfig(conduitAppConfigInput(env)))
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
      label: "Conduit infrastructure",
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
