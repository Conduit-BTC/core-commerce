/**
 * Known issues batch 10 (item 6): restaging the inbox declaration's
 * redistribution (`applyInboxDeclarationDistributionRestage` in
 * engine/messaging/inbox-declaration-evidence.ts) with no secure publish
 * target threw a plain Error. Callers that report Network changes recognise
 * `AccountNetworkMutationError` and show its message; a plain Error became the
 * generic failure. It now throws the typed `no_publish_targets` error, as
 * batch 9 did for the relay list.
 *
 * Pure function over a record from the in-memory repository, ordinary signed
 * event. No relay, no storage.
 */
import { expect, test } from "bun:test"
import { finalizeEvent } from "nostr-tools"
import {
  applyInboxDeclarationDistributionRestage,
  createInMemoryInboxDeclarationEvidenceRepository,
} from "../packages/core/src/engine/messaging/inbox-declaration-evidence"
import { EVENT_KINDS } from "../packages/core/src/protocol/kernel"
import { AccountNetworkMutationError } from "../packages/core/src/protocol/network/account-network-mutation"
import { admitFixture } from "./helpers/public-event"

test("a restage with no secure publish target throws the typed no_publish_targets error", async () => {
  const declaration = await admitFixture(
    finalizeEvent(
      {
        kind: EVENT_KINDS.PRIVATE_MESSAGE_RELAYS,
        created_at: 1_700_000_000,
        content: "",
        tags: [["relay", "wss://inbox.example.test"]],
      },
      new Uint8Array(32).fill(17)
    )
  )
  const record = await createInMemoryInboxDeclarationEvidenceRepository(
    [],
    () => 1_700_000_000_000
  ).merge({
    pubkey: declaration.pubkey,
    signedEvent: declaration,
    sourceRelayUrls: ["wss://inbox.example.test"],
    observedAt: 1_700_000_000_000,
    cachedAt: 1_700_000_000_000,
  })
  let thrown: unknown
  try {
    applyInboxDeclarationDistributionRestage(record, {
      pubkey: declaration.pubkey,
      signedEvent: declaration,
      expectedPublishRelayUrls: [],
      // Not a secure relay, so no publish target is left.
      publishRelayUrls: ["ws://inbox.example.test"],
      stagedAt: 1_700_000_000_000,
    })
  } catch (error) {
    thrown = error
  }
  expect(thrown).toBeInstanceOf(AccountNetworkMutationError)
  expect((thrown as AccountNetworkMutationError).code).toBe(
    "no_publish_targets"
  )
})
