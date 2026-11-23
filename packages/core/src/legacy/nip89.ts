import { config, type ConduitConfig } from "../config"
import {
  appendNip89ClientTag,
  buildNip89ClientTagForApp,
  buildNip89HandlerEventContent,
  buildNip89HandlerEventTags,
  EVENT_KINDS,
  getNip89HandlerAddress,
  type ConduitAppId,
  type ConduitNip89AppDefinition,
} from "../protocol/kernel"

// The NIP-89 identity of the two first-party apps, and the old entry points
// that look it up by app id. The rules themselves are in
// protocol/kernel/nip89.ts and take the identity as an argument; what is left
// here is the part that reads the configuration.

export {
  buildNip89ClientTag,
  type ConduitAppId,
  type ConduitNip89AppDefinition,
  type NIP89ClientTagParts,
} from "../protocol/kernel/nip89"

type NostrTag = string[]
type Nip89Config = Pick<
  ConduitConfig,
  | "nip89MarketDTag"
  | "nip89MarketPubkey"
  | "nip89MerchantDTag"
  | "nip89MerchantPubkey"
  | "nip89RelayHint"
>

/** The NIP-89 identity of a first-party app under the given configuration. */
function conduitNip89AppDefinition(
  appId: ConduitAppId,
  cfg: Nip89Config
): ConduitNip89AppDefinition {
  if (appId === "market") {
    return {
      id: "market",
      name: "Conduit Market",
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
      web: [
        { url: "https://shop.conduit.market/<bech32>", entity: "nprofile" },
        {
          url: "https://shop.conduit.market/products/<bech32>",
          entity: "naddr",
        },
      ],
    }
  }
  return {
    id: "merchant",
    name: "Conduit Merchant Portal",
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
