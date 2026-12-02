/**
 * Config C5: ceilings in one module, defaults in one object, every bad key
 * at once, the `advanced` tuning group and the generated
 * docs/CONFIGURATION.md.
 *
 * - `protocol/limits.ts` holds the fixed bounds; the modules that defined
 *   them re-export the same values under the same names.
 * - `CONDUIT_CONFIG_DEFAULTS` is what a config that sets nothing resolves to.
 * - `defineConduitConfig` reports every bad key in one error.
 * - `advanced.*` defaults to core's previous values, validates its ranges,
 *   and is read where the value is used.
 * - `bun run config:check` fails when a key has no row or the doc is stale.
 */
import { afterEach, describe, expect, it } from "bun:test"
import {
  config,
  configure,
  defineConduitConfig,
} from "../packages/core/src/config"
import {
  CONDUIT_CONFIG_DEFAULTS,
  CONDUIT_CONFIG_DOCS,
} from "../packages/core/src/config-defaults"
import * as limits from "../packages/core/src/protocol/limits"
import {
  MAX_PRODUCT_TAG_COUNT,
  MAX_PRODUCT_TAG_LENGTH,
} from "../packages/core/src/protocol/catalog/product-form"
import {
  MAX_PRODUCT_VARIATION_AXES,
  MAX_PRODUCT_VARIATION_COUNT,
  MAX_PRODUCT_VARIATION_VALUE_LENGTH,
} from "../packages/core/src/protocol/catalog/product-variation-form"
import { MAX_PRODUCT_TITLE_LENGTH } from "../packages/core/src/protocol/catalog/product-schema"
import { MAX_PRODUCT_IMAGE_CANDIDATES } from "../packages/core/src/protocol/catalog/product-event"
import { MAX_STOCK } from "../packages/core/src/protocol/catalog/product-stock"
import { PROFILE_FIELD_MAX_LENGTHS } from "../packages/core/src/protocol/identity/profile-schema"
import { MAX_PRIVATE_FILE_BYTES } from "../packages/core/src/protocol/messaging/private-file-message"
import { ORDER_NOTE_MAX_LENGTH } from "../packages/core/src/protocol/orders/order-schema"
import {
  CHECKOUT_INTENT_MAX_FRAGMENT_BYTES,
  CHECKOUT_INTENT_MAX_ITEMS,
  CHECKOUT_INTENT_MAX_JSON_BYTES,
  CHECKOUT_INTENT_MAX_QUANTITY_PER_LINE,
  CHECKOUT_INTENT_MAX_UNITS,
} from "../packages/core/src/protocol/checkout/checkout-intent"
import {
  ORDER_PAYMENT_CLAIM_LEASE_MS,
  ORDER_PROOF_DELIVERY_CLAIM_LEASE_MS,
} from "../packages/core/src/protocol/checkout/order-lifecycle-rules"
import { getShopperPresetPasswordError } from "../packages/core/src/protocol/identity/shopper-presets"
import { backoffRetryDelayMs } from "../packages/core/src/engine/merchant/product-listing-delivery"
import {
  checkConfigurationDoc,
  configurationDocProblems,
} from "../scripts/config/generate_configuration_doc"

const network = { defaultRelay: "wss://relay.shop.example" }
const original = { ...config }
afterEach(() => configure(original))

describe("ceilings", () => {
  it("are the values the old modules exported, under the same names", () => {
    // The values before the move, written out.
    expect({
      MAX_PRODUCT_TITLE_LENGTH,
      MAX_PRODUCT_IMAGE_CANDIDATES,
      MAX_PRODUCT_TAG_COUNT,
      MAX_PRODUCT_TAG_LENGTH,
      MAX_PRODUCT_VARIATION_AXES,
      MAX_PRODUCT_VARIATION_COUNT,
      MAX_PRODUCT_VARIATION_VALUE_LENGTH,
      MAX_STOCK,
      PROFILE_FIELD_MAX_LENGTHS,
      MAX_PRIVATE_FILE_BYTES,
      ORDER_NOTE_MAX_LENGTH,
      CHECKOUT_INTENT_MAX_FRAGMENT_BYTES,
      CHECKOUT_INTENT_MAX_JSON_BYTES,
      CHECKOUT_INTENT_MAX_ITEMS,
      CHECKOUT_INTENT_MAX_QUANTITY_PER_LINE,
      CHECKOUT_INTENT_MAX_UNITS,
      ORDER_PAYMENT_CLAIM_LEASE_MS,
      ORDER_PROOF_DELIVERY_CLAIM_LEASE_MS,
    }).toEqual({
      MAX_PRODUCT_TITLE_LENGTH: 200,
      MAX_PRODUCT_IMAGE_CANDIDATES: 12,
      MAX_PRODUCT_TAG_COUNT: 24,
      MAX_PRODUCT_TAG_LENGTH: 40,
      MAX_PRODUCT_VARIATION_AXES: 3,
      MAX_PRODUCT_VARIATION_COUNT: 64,
      MAX_PRODUCT_VARIATION_VALUE_LENGTH: 40,
      MAX_STOCK: 2_147_483_647,
      PROFILE_FIELD_MAX_LENGTHS: {
        name: 50,
        displayName: 100,
        about: 500,
        nip05: 100,
        lud16: 100,
      },
      MAX_PRIVATE_FILE_BYTES: 8 * 1024 * 1024,
      ORDER_NOTE_MAX_LENGTH: 2000,
      CHECKOUT_INTENT_MAX_FRAGMENT_BYTES: 8 * 1024,
      CHECKOUT_INTENT_MAX_JSON_BYTES: 6 * 1024,
      CHECKOUT_INTENT_MAX_ITEMS: 20,
      CHECKOUT_INTENT_MAX_QUANTITY_PER_LINE: 99,
      CHECKOUT_INTENT_MAX_UNITS: 100,
      ORDER_PAYMENT_CLAIM_LEASE_MS: 15_000,
      ORDER_PROOF_DELIVERY_CLAIM_LEASE_MS: 30_000,
    })
    // The same bindings: one definition, in protocol/limits.ts.
    expect(limits.MAX_STOCK).toBe(MAX_STOCK)
    expect(limits.PROFILE_FIELD_MAX_LENGTHS).toBe(PROFILE_FIELD_MAX_LENGTHS)
    expect(limits.CHECKOUT_INTENT_MAX_ITEMS).toBe(CHECKOUT_INTENT_MAX_ITEMS)
    expect(limits.ORDER_NOTE_MAX_LENGTH).toBe(ORDER_NOTE_MAX_LENGTH)
    // Bounds that were private literals.
    expect(limits.PRODUCT_SUMMARY_MAX_LENGTH).toBe(5000)
    expect(limits.COMMERCE_MESSAGE_MAX_LENGTH).toBe(4000)
    expect(limits.SHOPPER_PRESET_PASSWORD_MIN_CHARACTERS).toBe(16)
    expect(limits.TIP_MAX_SATS).toBe(100_000_000)
    expect(limits.BROWSE_PAGE_SIZE_MAX).toBe(100)
    expect(limits.ACCOUNT_SEARCH_CANDIDATE_MAX).toBe(24)
    expect(getShopperPresetPasswordError("x".repeat(15))).toBe(
      "Password must contain 16 or more characters."
    )
  })
})

describe("defaults", () => {
  it("are what a config that sets nothing resolves to", () => {
    const resolved = defineConduitConfig({ network })
    const picked: Record<string, unknown> = Object.fromEntries(
      Object.keys(CONDUIT_CONFIG_DEFAULTS).map((group) => [
        group,
        resolved[group as keyof typeof resolved],
      ])
    )
    expect(picked).toEqual({ ...CONDUIT_CONFIG_DEFAULTS })
    expect(Object.isFrozen(CONDUIT_CONFIG_DEFAULTS.checkout.limits)).toBe(true)
    // The resolved lists are the config's own, not the frozen defaults.
    expect(Object.isFrozen(resolved.checkout.flows)).toBe(false)
  })
})

describe("every bad key at once", () => {
  it("lists all three bad keys in one error, each in its own words", () => {
    let message = ""
    try {
      defineConduitConfig({
        network,
        checkout: { underpaymentTolerancePercent: 11 },
        browse: { pageSizes: { products: 0 } },
        tips: { lightningAddress: "not an address" },
      })
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toContain("config: 3 settings are invalid:")
    expect(message).toContain(
      "config: checkout.underpaymentTolerancePercent must be a number with at most one decimal from 0 to 10, not 11."
    )
    expect(message).toContain(
      "config: browse.pageSizes.products must be a whole number from 1 to 100, not 0."
    )
    expect(message).toContain(
      'config: tips.lightningAddress must be a Lightning address such as "tips@example.com", not "not an address".'
    )
  })

  it("reports a missing default relay with the other bad keys", () => {
    expect(() =>
      defineConduitConfig({
        network: { defaultRelay: "" },
        listing: { tags: { maxLength: 41 } },
      })
    ).toThrow(
      /network\.defaultRelay is required[\s\S]*listing\.tags\.maxLength must be a whole number from 1 to 40, not 41\./
    )
  })

  it("throws one bad key's message as it was", () => {
    expect(() =>
      defineConduitConfig({ network, inventory: { lowStockWarning: -1 } })
    ).toThrow(
      // The whole message, after the package's prefix: no list around it.
      /^\S+ config: inventory\.lowStockWarning must be a whole number from 0 to 2147483647, not -1\.$/
    )
  })
})

describe("advanced", () => {
  it("keeps core's values unless set, and validates what is set", () => {
    expect(defineConduitConfig({ network }).advanced).toEqual({
      relays: {
        publishTimeoutMs: {
          standard: 5_000,
          critical: 10_000,
          criticalRetry: 15_000,
        },
        publicRead: { connectTimeoutMs: 4_000, fetchTimeoutMs: 8_000 },
      },
      wallets: { nwcConnectTimeoutsMs: [10_000, 15_000, 20_000] },
      outbox: {
        orders: { retryDelayMs: 60_000, foregroundRetryDelayMs: 15_000 },
        listings: { retryDelayMs: 30_000, maxRetryDelayMs: 1_800_000 },
      },
      identity: { profileCacheTtlMs: 300_000, profileCacheLimit: 5_000 },
      pricing: { rateFetchTimeoutMs: 6_000 },
    })
    const resolved = defineConduitConfig({
      network,
      advanced: {
        relays: { publishTimeoutMs: { standard: 7_000 } },
        wallets: { nwcConnectTimeoutsMs: [5_000] },
      },
    })
    expect(resolved.advanced.relays.publishTimeoutMs).toEqual({
      standard: 7_000,
      critical: 10_000,
      criticalRetry: 15_000,
    })
    expect(resolved.advanced.wallets.nwcConnectTimeoutsMs).toEqual([5_000])
    expect(() =>
      defineConduitConfig({
        network,
        advanced: {
          pricing: { rateFetchTimeoutMs: 60_000 },
          identity: { profileCacheTTLMs: 1 } as never,
          wallets: { nwcConnectTimeoutsMs: [] },
          outbox: {
            listings: { retryDelayMs: 60_000, maxRetryDelayMs: 1_000 },
          },
        },
      })
    ).toThrow(
      new RegExp(
        [
          "4 settings are invalid",
          "advanced\\.wallets\\.nwcConnectTimeoutsMs must list 1 to 5 timeouts, not \\[\\]\\.",
          "advanced\\.identity\\.profileCacheTTLMs is not a setting",
          "advanced\\.pricing\\.rateFetchTimeoutMs must be a whole number from 2000 to 30000, not 60000\\.",
          "advanced\\.outbox\\.listings\\.maxRetryDelayMs must be at least advanced\\.outbox\\.listings\\.retryDelayMs \\(60000\\), not 1000\\.",
        ].join("[\\s\\S]*")
      )
    )
  })

  it("lets the critical publish timeouts only go down, so an order round fits its delivery lease (Devin, #98)", () => {
    expect(() =>
      defineConduitConfig({
        network,
        advanced: { relays: { publishTimeoutMs: { critical: 20_000 } } },
      })
    ).toThrow(
      /advanced\.relays\.publishTimeoutMs\.critical must be a whole number from 1000 to 10000, not 20000\./
    )
    expect(() =>
      defineConduitConfig({
        network,
        advanced: { relays: { publishTimeoutMs: { criticalRetry: 30_000 } } },
      })
    ).toThrow(/criticalRetry must be a whole number from 1000 to 15000/)
    expect(
      defineConduitConfig({
        network,
        advanced: { relays: { publishTimeoutMs: { critical: 8_000 } } },
      }).advanced.relays.publishTimeoutMs.critical
    ).toBe(8_000)
  })

  it("is read where it is used, after configure()", () => {
    expect(backoffRetryDelayMs(10, 30_000)).toBe(1_800_000)
    configure(
      defineConduitConfig({
        network,
        advanced: { outbox: { listings: { maxRetryDelayMs: 120_000 } } },
      })
    )
    expect(backoffRetryDelayMs(10, 30_000)).toBe(120_000)
  })
})

describe("docs/CONFIGURATION.md", () => {
  it("is up to date with every key", async () => {
    expect(await checkConfigurationDoc()).toEqual([])
  })

  it("fails the check for a key with no entry", async () => {
    const defaults = {
      ...CONDUIT_CONFIG_DEFAULTS,
      inventory: { ...CONDUIT_CONFIG_DEFAULTS.inventory, reorderPoint: 3 },
    }
    expect(configurationDocProblems(defaults, CONDUIT_CONFIG_DOCS)).toEqual([
      "inventory.reorderPoint has no entry in CONDUIT_CONFIG_DOCS (packages/core/src/config-defaults.ts).",
    ])
    expect(await checkConfigurationDoc(defaults)).toHaveLength(1)
    const docs = Object.fromEntries(
      Object.entries(CONDUIT_CONFIG_DOCS).filter(
        ([key]) => key !== "trust.verifyUrl"
      )
    )
    expect(configurationDocProblems(CONDUIT_CONFIG_DEFAULTS, docs)).toEqual([
      "trust.verifyUrl has no entry in CONDUIT_CONFIG_DOCS (packages/core/src/config-defaults.ts).",
    ])
  })

  it("fails the check when the committed document differs", async () => {
    const docs = {
      ...CONDUIT_CONFIG_DOCS,
      "app.name": { ...CONDUIT_CONFIG_DOCS["app.name"]!, what: "Changed." },
    }
    expect(await checkConfigurationDoc(CONDUIT_CONFIG_DEFAULTS, docs)).toEqual([
      "docs/CONFIGURATION.md is out of date: run `bun run config:doc`.",
    ])
  })
})
