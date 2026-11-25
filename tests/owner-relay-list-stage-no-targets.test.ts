/**
 * Known issues batch 9 (item 4): staging an owner relay list
 * (`applyOwnerRelayListDistributionStage` in
 * engine/runtime/owner-relay-list-evidence-store.ts) with no usable publish
 * target threw a plain Error. Callers that report Network changes (for
 * example private inbox setup) recognise `AccountNetworkMutationError` and
 * show its message; a plain Error became the generic "could not be set up".
 * It now throws the typed `no_publish_targets` error.
 *
 * Pure function, ordinary signed event. No relay, no storage.
 */
import { expect, test } from "bun:test"
import { finalizeEvent, getPublicKey } from "nostr-tools"
import { applyOwnerRelayListDistributionStage } from "../packages/core/src/engine/runtime/owner-relay-list-evidence-store"
import { EVENT_KINDS } from "../packages/core/src/protocol/kernel"
import { AccountNetworkMutationError } from "../packages/core/src/protocol/network/account-network-mutation"
import { admitFixture } from "./helpers/public-event"

const key = new Uint8Array(32).fill(14)
const owner = getPublicKey(key)

test("a stage with no publish targets throws the typed no_publish_targets error", async () => {
  const relayList = await admitFixture(
    finalizeEvent(
      {
        kind: EVENT_KINDS.RELAY_LIST,
        created_at: 1_700_000_000,
        content: "",
        tags: [["r", "wss://relay.example.test"]],
      },
      key
    )
  )
  let thrown: unknown
  try {
    applyOwnerRelayListDistributionStage(
      undefined,
      {
        pubkey: owner,
        signedEvent: relayList,
        publishRelayUrls: [],
        relayOutcomes: [],
        expectedCurrentEventId: null,
        stagedAt: 1_700_000_000_000,
      },
      () => 1_700_000_000_000
    )
  } catch (error) {
    thrown = error
  }
  expect(thrown).toBeInstanceOf(AccountNetworkMutationError)
  expect((thrown as AccountNetworkMutationError).code).toBe(
    "no_publish_targets"
  )
})
