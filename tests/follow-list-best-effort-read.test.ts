/**
 * Known issues batch 9 (item 2): saving the owner's follow list as "best
 * effort" (`persistOwnContactListSnapshot` in engine/account/follows.ts with
 * `required: false`) read the stored row before its try block, so a failed
 * read rejected the whole call. The owner's follow-list read (and the save
 * after relays acknowledged a follow or unfollow) then failed although the
 * local copy was optional. The read is now inside the try block; a required
 * save still rejects.
 *
 * The stored-row read is made to fail; the relay read is injected. No relay.
 */
import { afterEach, expect, spyOn, test } from "bun:test"
import { finalizeEvent, getPublicKey } from "nostr-tools"
import { readLatestFollowLists } from "../packages/core/src/engine/account/follows"
import { db } from "../packages/core/src/platform-web/storage-dexie/database"
import { EVENT_KINDS } from "../packages/core/src/protocol/kernel"

const key = new Uint8Array(32).fill(11)
const owner = getPublicKey(key)
const relay = "wss://relay.example.test"
const restores: (() => void)[] = []

afterEach(() => {
  for (const restore of restores.splice(0)) restore()
})

test("a failed stored-row read does not fail the owner's follow-list read", async () => {
  const get = spyOn(db.ownContactListSnapshots, "get").mockRejectedValue(
    new Error("storage unavailable")
  )
  restores.push(() => get.mockRestore())
  const contactList = finalizeEvent(
    {
      kind: EVENT_KINDS.CONTACT_LIST,
      created_at: Math.floor(Date.now() / 1000) - 60,
      content: "",
      tags: [["p", getPublicKey(new Uint8Array(32).fill(12))]],
    },
    key
  )

  const result = await readLatestFollowLists(
    { pubkeys: [owner], authenticatedPubkey: owner },
    {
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

  expect(get).toHaveBeenCalled()
  expect(result.authors[0]?.event?.id).toBe(contactList.id)
})
