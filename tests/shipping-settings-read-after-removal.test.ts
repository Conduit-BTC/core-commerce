/**
 * Known issues batch 9 (item 1): `fetchMerchantShippingSettings`
 * (engine/merchant/merchant-shipping-settings.ts) reads the stored shipping
 * settings once before the relay read and again after it when the relays have
 * none. The second read only ever replaced the first answer when it found a
 * row, so a row removed in between (another tab, cleared site data) was still
 * reported as the retained settings. The answer now follows the second read.
 *
 * Dexie on in-memory IndexedDB, an injected relay read. No relay.
 */
import { afterAll, beforeAll, expect, test } from "bun:test"
import { IDBKeyRange, indexedDB } from "fake-indexeddb"
import { finalizeEvent, getPublicKey } from "nostr-tools"
import { ConduitDB } from "../packages/core/src/db"
import { fetchMerchantShippingSettings } from "../packages/core/src/engine/merchant/merchant-shipping-settings"
import { EVENT_KINDS } from "../packages/core/src/protocol/kernel"
import {
  MERCHANT_SHIPPING_SETTINGS_D_TAG,
  serializeMerchantShippingSettings,
} from "../packages/core/src/protocol/shipping/merchant-shipping-settings"

const key = new Uint8Array(32).fill(9)
const seller = getPublicKey(key)
const relay = "wss://relay.example.test"
const testDb = new ConduitDB(`shipping-settings-${crypto.randomUUID()}`, {
  indexedDB,
  IDBKeyRange,
})

beforeAll(async () => {
  await testDb.open()
})

afterAll(async () => {
  await testDb.delete()
})

test("a stored row removed during the relay read is not reported as retained", async () => {
  const settings = finalizeEvent(
    {
      kind: EVENT_KINDS.APPLICATION_DATA,
      created_at: 1_700_000_000,
      content: serializeMerchantShippingSettings({
        countries: [],
        shipsFrom: null,
      }),
      tags: [["d", MERCHANT_SHIPPING_SETTINGS_D_TAG]],
    },
    key
  )
  await testDb.merchantShippingSettingsEvidence.put({
    pubkey: seller,
    signedEvent: settings,
  })

  const result = await fetchMerchantShippingSettings(seller, {
    evidenceDb: testDb,
    readRelayUrls: [relay],
    readRelayTargets: [],
    fetchEvents: (async () => {
      // Another tab removes the row while the relays are asked.
      await testDb.merchantShippingSettingsEvidence.delete(seller)
      return {
        events: [],
        relays: [{ url: relay, status: "success" }],
      }
    }) as never,
  })

  expect(await testDb.merchantShippingSettingsEvidence.get(seller)).toBe(
    undefined
  )
  expect(result).toEqual({ state: "not_found" })
})
