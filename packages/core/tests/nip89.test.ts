import { afterEach, describe, expect, test } from "bun:test"
import { config } from "../src/config"
import {
  appendConduitClientTag,
  buildConduitClientTag,
  buildConduitHandlerEventContent,
  buildConduitHandlerEventTags,
  getConduitNip89AppDefinition,
  getConduitNip89HandlerAddress,
} from "../src/engine/runtime/nip89-app-identity"
import { buildShippingPolicyEventDraft as buildShippingPolicyEventDraftById } from "../src/engine/merchant/shipping-policy-event-draft"
import {
  buildShippingPolicyEventDraft,
  parseShippingPolicy,
} from "../src/protocol/shipping"
import {
  appendNip89ClientTag,
  buildNip89ClientTagForApp,
  buildNip89HandlerEventContent,
  buildNip89HandlerEventTags,
  getNip89HandlerAddress,
  type ConduitNip89AppDefinition,
} from "../src/protocol/kernel"

const pubkey = "a".repeat(64)
const app: ConduitNip89AppDefinition = {
  id: "market",
  name: "Corner Shop",
  about: "A shop.",
  dTag: "corner-shop",
  pubkey,
  relayHint: "wss://relay.shop.example",
  supportedKinds: [0, 16],
  web: [
    { url: "https://shop.example/<bech32>", entity: "naddr" },
    { url: "https://shop.example" },
  ],
}
const clientTag = [
  "client",
  "Corner Shop",
  `31990:${pubkey}:corner-shop`,
  "wss://relay.shop.example",
]

describe("NIP-89 rules take the app identity as an argument", () => {
  test("handler address and client tag", () => {
    expect(getNip89HandlerAddress(app)).toBe(`31990:${pubkey}:corner-shop`)
    expect(buildNip89ClientTagForApp(app)).toEqual(clientTag)
    expect(getNip89HandlerAddress({ ...app, pubkey: null })).toBeNull()
    expect(buildNip89ClientTagForApp({ ...app, pubkey: null })).toBeNull()
  })

  test("appending replaces the app's earlier client tag and keeps other tags", () => {
    const tags = [
      ["d", "x"],
      ["client", "Corner Shop", "31990:old:other", "wss://old.example"],
      ["client", "Renamed", "31990:old:corner-shop", "wss://old.example"],
      ["client", "Someone Else", "31990:else:else-app", "wss://else.example"],
    ]
    expect(appendNip89ClientTag(tags, app)).toEqual([
      ["d", "x"],
      ["client", "Someone Else", "31990:else:else-app", "wss://else.example"],
      clientTag,
    ])
    expect(appendNip89ClientTag(undefined, app)).toEqual([clientTag])
    // No pubkey: the app's old tags are still removed and nothing is added.
    expect(appendNip89ClientTag(tags, { ...app, pubkey: null })).toEqual([
      ["d", "x"],
      ["client", "Someone Else", "31990:else:else-app", "wss://else.example"],
    ])
  })

  test("handler event content and tags", () => {
    expect(buildNip89HandlerEventContent(app)).toBe(
      '{"name":"Corner Shop","about":"A shop."}'
    )
    expect(buildNip89HandlerEventTags(app)).toEqual([
      ["d", "corner-shop"],
      ["k", "0"],
      ["k", "16"],
      ["web", "https://shop.example/<bech32>", "naddr"],
      ["web", "https://shop.example"],
    ])
  })
})

describe("first-party entry points read the identity from config", () => {
  const original = { ...config }
  afterEach(() => {
    Object.assign(config, original)
  })

  test("market and merchant definitions follow the configuration", () => {
    Object.assign(config, {
      nip89MarketPubkey: pubkey,
      nip89MarketDTag: "market-tag",
      nip89MerchantPubkey: null,
      nip89MerchantDTag: "merchant-tag",
      nip89RelayHint: "wss://hint.example",
    })
    expect(getConduitNip89AppDefinition("market")).toEqual({
      id: "market",
      name: "Conduit Market",
      about:
        "Buyer marketplace app for discovering products and sending orders over Nostr.",
      dTag: "market-tag",
      pubkey,
      relayHint: "wss://hint.example",
      supportedKinds: [0, 3, 16, 30402],
      web: [
        { url: "https://shop.conduit.market/<bech32>", entity: "nprofile" },
        {
          url: "https://shop.conduit.market/products/<bech32>",
          entity: "naddr",
        },
      ],
    })
    expect(getConduitNip89AppDefinition("merchant")).toEqual({
      id: "merchant",
      name: "Conduit Merchant Portal",
      about:
        "Seller app for listings, invoices, fulfillment, and buyer conversations.",
      dTag: "merchant-tag",
      pubkey: null,
      relayHint: "wss://hint.example",
      supportedKinds: [0, 5, 16, 30402, 23194],
      web: [],
    })

    const marketTag = [
      "client",
      "Conduit Market",
      `31990:${pubkey}:market-tag`,
      "wss://hint.example",
    ]
    expect(getConduitNip89HandlerAddress("market")).toBe(marketTag[2])
    expect(buildConduitClientTag("market")).toEqual(marketTag)
    expect(appendConduitClientTag([["d", "x"]], "market")).toEqual([
      ["d", "x"],
      marketTag,
    ])
    expect(getConduitNip89HandlerAddress("merchant")).toBeNull()
    expect(buildConduitClientTag("merchant")).toBeNull()
    expect(appendConduitClientTag([["d", "x"]], "merchant")).toEqual([
      ["d", "x"],
    ])
    expect(buildConduitHandlerEventContent("merchant")).toBe(
      '{"name":"Conduit Merchant Portal","about":"Seller app for listings, invoices, fulfillment, and buyer conversations."}'
    )
    expect(buildConduitHandlerEventTags("market")).toEqual([
      ["d", "market-tag"],
      ["k", "0"],
      ["k", "3"],
      ["k", "16"],
      ["k", "30402"],
      ["web", "https://shop.conduit.market/<bech32>", "nprofile"],
      ["web", "https://shop.conduit.market/products/<bech32>", "naddr"],
    ])
  })
})

describe("a codec that stamps the client tag", () => {
  const original = { ...config }
  afterEach(() => {
    Object.assign(config, original)
  })
  const policy = parseShippingPolicy({
    version: 2,
    title: "Domestic fixture",
    originCountry: "US",
    currency: "SATS",
    domestic: {
      rules: [
        {
          country: "US",
          bands: [{ maxWeightGrams: 1_000, priceMinor: 25 }],
        },
      ],
    },
    international: null,
  })

  test("the pure shipping policy draft takes the identity; the old entry point looks it up", () => {
    const untagged = buildShippingPolicyEventDraft({ policy })
    expect(untagged.tags.some((tag) => tag[0] === "client")).toBe(false)
    expect(
      buildShippingPolicyEventDraft({ policy, clientApp: app }).tags
    ).toEqual([...untagged.tags, clientTag])

    // No pubkey configured: the old entry point adds nothing, as before.
    Object.assign(config, { nip89MerchantPubkey: null })
    expect(
      buildShippingPolicyEventDraftById({ policy, clientAppId: "merchant" })
    ).toEqual(untagged)
    expect(buildShippingPolicyEventDraftById({ policy })).toEqual(untagged)

    Object.assign(config, {
      nip89MerchantPubkey: pubkey,
      nip89MerchantDTag: "merchant-tag",
      nip89RelayHint: "wss://hint.example",
    })
    expect(
      buildShippingPolicyEventDraftById({ policy, clientAppId: "merchant" })
    ).toEqual({
      ...untagged,
      tags: [
        ...untagged.tags,
        [
          "client",
          "Conduit Merchant Portal",
          `31990:${pubkey}:merchant-tag`,
          "wss://hint.example",
        ],
      ],
    })
  })
})
