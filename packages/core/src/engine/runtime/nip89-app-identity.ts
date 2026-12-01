import { config, type ConduitConfig } from "../../config"
import {
  appendNip89ClientTag,
  buildNip89ClientTagForApp,
  buildNip89HandlerEventContent,
  buildNip89HandlerEventTags,
  EVENT_KINDS,
  getNip89HandlerAddress,
  type ConduitAppId,
  type ConduitNip89AppDefinition,
} from "../../protocol/kernel"
import type { ConduitAppOrigins } from "../../protocol/kernel/app-links"
import type { OrderCompanionRules } from "../../protocol/messaging/private-message"

// The identity of the two apps (the buyer app and the seller app) under the
// store settings: their NIP-89 definitions, where they are deployed, and the
// values derived from them that the pure rules in protocol/ take as
// arguments. The rules themselves are in protocol/kernel/nip89.ts,
// protocol/kernel/app-links.ts and protocol/messaging/private-message.ts;
// what is left here is the part that reads the configuration.

type NostrTag = string[]
type Nip89Config = Pick<
  ConduitConfig,
  | "app"
  | "nip89MarketDTag"
  | "nip89MarketPubkey"
  | "nip89MerchantDTag"
  | "nip89MerchantPubkey"
  | "nip89RelayHint"
>

/** The store name (store setting `app.name`), for messages engine code shows. */
export function getStoreName(cfg: Pick<ConduitConfig, "app"> = config): string {
  return cfg.app.name
}

/** An app's display name: the store name followed by the app's role. */
function getConduitAppName(
  appId: ConduitAppId,
  cfg: Pick<ConduitConfig, "app"> = config
): string {
  return appId === "market"
    ? `${cfg.app.name} Market`
    : `${cfg.app.name} Merchant Portal`
}

/** The NIP-89 identity of an app under the given configuration. */
function conduitNip89AppDefinition(
  appId: ConduitAppId,
  cfg: Nip89Config
): ConduitNip89AppDefinition {
  if (appId === "market") {
    const shopUrl = cfg.app.shopUrl
    return {
      id: "market",
      name: getConduitAppName("market", cfg),
      about:
        "Buyer marketplace app for discovering products and sending orders over Nostr.",
      dTag: cfg.nip89MarketDTag,
      pubkey: cfg.nip89MarketPubkey,
      relayHint: cfg.nip89RelayHint,
      supportedKinds: [
        EVENT_KINDS.PROFILE,
        EVENT_KINDS.CONTACT_LIST,
        EVENT_KINDS.ORDER,
        EVENT_KINDS.PRODUCT,
      ],
      web: shopUrl
        ? [
            { url: `${shopUrl}/<bech32>`, entity: "nprofile" },
            { url: `${shopUrl}/products/<bech32>`, entity: "naddr" },
          ]
        : [],
    }
  }
  return {
    id: "merchant",
    name: getConduitAppName("merchant", cfg),
    about:
      "Seller app for listings, invoices, fulfillment, and buyer conversations.",
    dTag: cfg.nip89MerchantDTag,
    pubkey: cfg.nip89MerchantPubkey,
    relayHint: cfg.nip89RelayHint,
    supportedKinds: [
      EVENT_KINDS.PROFILE,
      EVENT_KINDS.DELETION,
      EVENT_KINDS.ORDER,
      EVENT_KINDS.PRODUCT,
      23194,
    ],
    web: [],
  }
}

export function getConduitNip89AppDefinition(
  appId: ConduitAppId
): ConduitNip89AppDefinition {
  return conduitNip89AppDefinition(appId, config)
}

export function getConduitNip89HandlerAddress(
  appId: ConduitAppId
): string | null {
  return getNip89HandlerAddress(getConduitNip89AppDefinition(appId))
}

export function buildConduitClientTag(appId: ConduitAppId): string[] | null {
  return buildNip89ClientTagForApp(getConduitNip89AppDefinition(appId))
}

export function appendConduitClientTag(
  tags: NostrTag[] | undefined,
  appId: ConduitAppId
): NostrTag[] {
  return appendNip89ClientTag(tags, getConduitNip89AppDefinition(appId))
}

export function buildConduitHandlerEventContent(appId: ConduitAppId): string {
  return buildNip89HandlerEventContent(getConduitNip89AppDefinition(appId))
}

export function buildConduitHandlerEventTags(appId: ConduitAppId): string[][] {
  return buildNip89HandlerEventTags(getConduitNip89AppDefinition(appId))
}

/** Where the shop and the seller app are deployed, from the store settings. */
export function getConfiguredAppOrigins(
  cfg: Pick<ConduitConfig, "app"> = config
): ConduitAppOrigins {
  return {
    market: cfg.app.shopUrl,
    merchant: cfg.app.sellerAppUrl,
    previewHostPairs: cfg.app.previewHostPairs,
  }
}

/** The branch the configured build was made from, if it names one. */
export function getConfiguredBuildBranch(): string | undefined {
  return config.build.branch ?? undefined
}

/**
 * Mock mode: mock payments or the local test relay. The configured app
 * addresses are then the live apps, which cannot see this data.
 */
export function isLocalTestMode(
  cfg: Pick<
    ConduitConfig,
    "lightningNetwork" | "e2eRelayIsolationEnabled"
  > = config
): boolean {
  return cfg.lightningNetwork === "mock" || cfg.e2eRelayIsolationEnabled
}

/** What marks the buyer app's order notifications under the configuration. */
export function getOrderCompanionRules(
  cfg: Nip89Config = config
): OrderCompanionRules {
  return {
    marketName: getConduitAppName("market", cfg),
    marketDTag: cfg.nip89MarketDTag,
    appOrigins: getConfiguredAppOrigins(cfg),
  }
}
