/**
 * Known issues batch 7 (item 5): when two tabs staged the same signed
 * product listing (or deletion) at once with different relay plans, the
 * loser's insert failed with the database's raw "Key already exists"
 * ConstraintError (`engine/merchant/product-listing-delivery.ts`, and the
 * same code in `product-deletion-delivery.ts`). It now gets the error a
 * plain repeat with a different plan gets: the job "already exists with a
 * different immutable intent" (or "plan"). A race with the same plan still
 * returns the saved job.
 *
 * In-memory outboxes whose insert loses the race; nothing is published.
 */
import { expect, test } from "bun:test"
import type {
  ProductDeletionDeliveryJob,
  ProductListingDeliveryJob,
} from "../packages/core/src/db"
import type { ProductDeletionOutboxRepository } from "../packages/core/src/engine/ports/product-deletion-outbox-repository"
import type { ProductListingOutboxRepository } from "../packages/core/src/engine/ports/product-listing-outbox-repository"
import {
  persistProductListingDelivery,
  prepareProductListingDeliveryJob,
} from "../packages/core/src/engine/merchant/product-listing-delivery"
import {
  persistProductDeletionDelivery,
  prepareProductDeletionDeliveryJob,
} from "../packages/core/src/engine/merchant/product-deletion-delivery"
import {
  coordinate,
  listing,
  merchant,
  merchantKey,
  plain,
} from "./support/merchant-inventory-fixture"

// Configured app write relays (scripts/support/configure_core.ts).
const relayA = "wss://relay.conduit.market"
const relayB = "wss://relay.ditto.pub"

/** Dexie's error for an insert whose key another tab has just written. */
function constraintError() {
  const error = new Error("Key already exists in the object store.")
  error.name = "ConstraintError"
  return error
}

/** The first read finds nothing; the insert then loses to `winner`. */
function losingOutbox<T>(winner: T) {
  let stored: T | undefined
  return {
    add: async () => {
      stored = structuredClone(winner)
      throw constraintError()
    },
    get: async () => structuredClone(stored),
  }
}

const widget = listing("widget")
const listingInput = (relayUrl: string) => ({
  merchantPubkey: merchant,
  signedEvents: [widget],
  relayTargets: [{ relayUrl, ownerSelected: false, appRelay: true }],
})

test("a listing insert race with a different relay plan reports the different intent", async () => {
  const winner = prepareProductListingDeliveryJob(listingInput(relayA))
  const repository = losingOutbox<ProductListingDeliveryJob>(
    winner
  ) as unknown as ProductListingOutboxRepository

  await expect(
    persistProductListingDelivery(listingInput(relayB), { repository })
  ).rejects.toThrow(
    "A product listing delivery job already exists with a different immutable intent"
  )
  // The same plan still settles on the saved job.
  const same = losingOutbox<ProductListingDeliveryJob>(
    winner
  ) as unknown as ProductListingOutboxRepository
  expect(
    (
      await persistProductListingDelivery(listingInput(relayA), {
        repository: same,
      })
    ).id
  ).toBe(winner.id)
})

test("a deletion insert race with a different relay plan reports the different plan", async () => {
  const signedEvent = plain(
    {
      kind: 5,
      created_at: 1_700_000_100,
      content: "",
      tags: [
        ["a", coordinate("widget")],
        ["k", "30402"],
      ],
    },
    merchantKey
  )
  const deletionInput = (relayUrl: string) => ({
    signedEvent,
    currentWriteRelayUrls: [],
    currentAppRelayUrls: [relayUrl],
    sourceRelayUrls: [],
    canonicalConduitRelayUrl: relayUrl,
  })
  const winner = await prepareProductDeletionDeliveryJob(deletionInput(relayA))
  const repository = losingOutbox<ProductDeletionDeliveryJob>(
    winner
  ) as unknown as ProductDeletionOutboxRepository

  await expect(
    persistProductDeletionDelivery(deletionInput(relayB), { repository })
  ).rejects.toThrow(
    "A product deletion delivery job already exists with a different immutable plan"
  )
})
