/**
 * Known issues batch 28: the shop's home page showed "Products couldn't be
 * loaded. Retry to check again." to a signed-in buyer who follows nobody,
 * with an empty curated list, on a healthy local relay. The follow-list read
 * answered completely and found no list; the products hook
 * (`templates/shop/src/hooks/useProgressiveProducts.ts`) still marked
 * discovery stale ("no list observed"), so the page read the empty catalog
 * as degraded instead of "No product listings found yet." It also re-read
 * the follow list every 5 seconds.
 *
 * The follow list is read by core's `getFollowPubkeys` over an injected relay
 * answer; the page's own rules (`isMarketBrowseRefreshStale`,
 * `getResultPresentation`) classify the empty catalog. No relay, no IndexedDB.
 *
 * Known issues batch 33 (owner decision D10): while the curated seller list
 * is empty, the empty page also says where to add sellers.
 */
import { afterEach, describe, expect, it, spyOn } from "bun:test"
import { getPublicKey } from "nostr-tools"
import {
  __resetCommerceTestOverrides,
  __setCommerceTestOverrides,
} from "../packages/core/src/internal"
import { isMarketBrowseRefreshStale } from "../packages/core/src/engine/shop/browse-model"
import {
  getFollowPubkeys,
  type FollowListResult,
} from "../packages/core/src/engine/catalog/commerce"
import { readLatestFollowLists } from "../packages/core/src/engine/account/follows"
import { db } from "../packages/core/src/platform-web/storage-dexie/database"
import { getResultPresentation } from "../packages/ui/src/result-presentation"
import {
  getEmptyCatalogMessage,
  isFollowListDiscoveryStale,
  isFollowListUnconfirmed,
} from "../templates/shop/src/lib/marketBrowseModel"

const buyer = getPublicKey(new Uint8Array(32).fill(31))
const relay = "ws://127.0.0.1:7777"
const restores: (() => void)[] = []

afterEach(() => {
  __resetCommerceTestOverrides()
  for (const restore of restores.splice(0)) restore()
})

/** The signed-in buyer's own follow list, read from a relay that answers so. */
async function readFollowList(
  relayStatus: "success" | "failed"
): Promise<FollowListResult> {
  // The buyer has no follow list kept on this device either.
  const get = spyOn(db.ownContactListSnapshots, "get").mockResolvedValue(
    undefined
  )
  restores.push(() => get.mockRestore())
  __setCommerceTestOverrides({
    readLatestFollowLists: (input, options) =>
      readLatestFollowLists(input, {
        ...options,
        fetchEvents: (async () => ({
          events: [],
          eventSourceRelayUrls: {},
          relays: [{ relayUrl: relay, status: relayStatus, eventCount: 0 }],
        })) as never,
      }),
  })
  return getFollowPubkeys({
    readScope: "public_feed",
    pubkey: buyer,
    authenticatedPubkey: buyer,
  })
}

/** What the home page shows for an empty catalog read cleanly from the relay. */
function presentEmptyCatalog(followList: FollowListResult) {
  const discoveryStale = isFollowListDiscoveryStale({
    enabled: true,
    result: followList,
    retainedSupersedesLive: false,
  })
  const refreshStale = isMarketBrowseRefreshStale({
    catalogMeta: { stale: false, degraded: false, capped: false },
    catalogError: null,
    catalogPaused: false,
    discoveryStale,
    globalSearchEnabled: false,
    globalSearchMeta: undefined,
    globalSearchError: null,
    globalSearchPaused: false,
  })
  return getResultPresentation({
    resultCount: 0,
    reliability: refreshStale ? "degraded" : "complete",
  }).kind
}

describe("a signed-in buyer who follows nobody, on a healthy relay", () => {
  it("the relay answered and has no follow list: settled", async () => {
    const followList = await readFollowList("success")
    expect(followList.data).toEqual([])
    expect(followList.meta.eventObserved).toBe(false)
    expect(followList.meta.degraded).toBe(false)
    expect(isFollowListUnconfirmed(followList)).toBe(false)
  })

  it('the page says "No product listings found yet." (was: "Products couldn\'t be loaded")', async () => {
    expect(presentEmptyCatalog(await readFollowList("success"))).toBe(
      "complete_empty"
    )
  })
})

describe("known issues 33 (D10): the empty page's message", () => {
  const empty = { isSearching: false, isRemoteSearchEligible: false }
  it("says where to add sellers while the curated list is empty", () => {
    expect(getEmptyCatalogMessage({ ...empty, curatedListEmpty: true })).toBe(
      "No product listings found yet. Add sellers' keys to src/data/market-merchants.json to show their products."
    )
  })
  it("says only that there are none once the list has sellers", () => {
    expect(getEmptyCatalogMessage({ ...empty, curatedListEmpty: false })).toBe(
      "No product listings found yet."
    )
  })
})

describe("a follow-list read that failed", () => {
  it("is still unconfirmed, read again, and the page still warns", async () => {
    const followList = await readFollowList("failed")
    expect(followList.meta.degraded).toBe(true)
    expect(isFollowListUnconfirmed(followList)).toBe(true)
    expect(presentEmptyCatalog(followList)).toBe("degraded_empty")
  })
})
