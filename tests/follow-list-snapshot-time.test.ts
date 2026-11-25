/**
 * Known issues batch 14: when the owner's follow-list read saved the list it
 * observed (`preserveStrongestOwnFollowList` in engine/account/follows.ts),
 * the saved row's `cachedAt` came from `Date.now()`, not from the read's own
 * clock (`now`), which every other time check in that read uses.
 *
 * The stored row is read and written through spies; the relay read is
 * injected. No relay, no IndexedDB.
 */
import { afterEach, expect, spyOn, test } from "bun:test"
import { finalizeEvent, getPublicKey } from "nostr-tools"
import { readLatestFollowLists } from "../packages/core/src/engine/account/follows"
import { db } from "../packages/core/src/platform-web/storage-dexie/database"
import { EVENT_KINDS } from "../packages/core/src/protocol/kernel"

const key = new Uint8Array(32).fill(21)
const owner = getPublicKey(key)
const relay = "wss://relay.example.test"
const restores: (() => void)[] = []

afterEach(() => {
  for (const restore of restores.splice(0)) restore()
})

test("the saved owner follow list is stamped with the read's clock", async () => {
  const saved: unknown[] = []
  const get = spyOn(db.ownContactListSnapshots, "get").mockResolvedValue(
    undefined
  )
  const put = spyOn(db.ownContactListSnapshots, "put").mockImplementation(
    (async (row: unknown) => {
      saved.push(row)
      return owner
    }) as never
  )
  const transaction = spyOn(db, "transaction").mockImplementation(((
    ...args: unknown[]
  ) => (args.at(-1) as () => Promise<unknown>)()) as never)
  restores.push(
    () => get.mockRestore(),
    () => put.mockRestore(),
    () => transaction.mockRestore()
  )
  const clock = Date.now() + 90_000
  const contactList = finalizeEvent(
    {
      kind: EVENT_KINDS.CONTACT_LIST,
      created_at: Math.floor(Date.now() / 1000) - 60,
      content: "",
      tags: [["p", getPublicKey(new Uint8Array(32).fill(22))]],
    },
    key
  )

  await readLatestFollowLists(
    { pubkeys: [owner], authenticatedPubkey: owner },
    {
      now: () => clock,
      readAccountRelaySettingsPlanningSnapshot: async () => {
        throw new Error("no settings")
      },
      resolveRelayLists: async () => new Map(),
      fetchEvents: (async () => ({
        events: [contactList],
        eventSourceRelayUrls: { [contactList.id]: [relay] },
        relays: [{ relayUrl: relay, status: "success", eventCount: 1 }],
      })) as never,
    }
  )

  expect(saved).toHaveLength(1)
  expect(saved[0]).toMatchObject({ pubkey: owner, cachedAt: clock })
})
