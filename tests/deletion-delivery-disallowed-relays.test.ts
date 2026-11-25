/**
 * Known issues batch 12 (item 1): a product deletion job whose relays the
 * account no longer writes to stayed due on every worker pass
 * (`engine/merchant/product-deletion-delivery.ts`): the run skipped each
 * relay without writing an outcome, so the job's retry time stayed in the
 * past, and every pass wrote a lease claim and a release. A job with no
 * allowed relay is now not due and takes no lease; allowing a relay again
 * makes it due (the relay's staged target and attempt count are kept).
 *
 * In-memory outbox, injected publisher; nothing is published.
 */
import { expect, test } from "bun:test"
import type { ProductDeletionDeliveryJob } from "../packages/core/src/db"
import type { ProductDeletionOutboxRepository } from "../packages/core/src/engine/ports/product-deletion-outbox-repository"
import { emptyAccountNetworkLocalState } from "../packages/core/src/internal"
import {
  deliverProductDeletionJob,
  getPendingProductDeletionDeliveries,
  prepareProductDeletionDeliveryJob,
  type ProductDeletionRelayPublisher,
} from "../packages/core/src/engine/merchant/product-deletion-delivery"
import {
  coordinate,
  merchant,
  merchantKey,
  plain,
} from "./support/merchant-inventory-fixture"

// A configured app write relay (scripts/support/configure_core.ts).
const appRelay = "wss://relay.conduit.market"

function memoryOutbox() {
  let stored: ProductDeletionDeliveryJob | undefined
  let writes = 0
  const repository: ProductDeletionOutboxRepository = {
    add: async (job) => {
      stored = structuredClone(job)
    },
    get: async () => structuredClone(stored),
    listUndelivered: async () => (stored ? [structuredClone(stored)] : []),
    update: async (_id, updater) => {
      const next = updater(structuredClone(stored!))
      if (JSON.stringify(next) !== JSON.stringify(stored)) writes += 1
      stored = next
      return structuredClone(stored)
    },
  }
  return {
    repository,
    read: () => structuredClone(stored!),
    writes: () => writes,
  }
}

test("a deletion job with no allowed relay is not due and takes no lease", async () => {
  const signedEvent = plain(
    {
      kind: 5,
      created_at: 1_700_000_300,
      content: "",
      tags: [
        ["a", coordinate("widget")],
        ["k", "30402"],
      ],
    },
    merchantKey
  )
  const job = await prepareProductDeletionDeliveryJob({
    signedEvent,
    currentWriteRelayUrls: [],
    currentAppRelayUrls: [appRelay],
    sourceRelayUrls: [],
    canonicalConduitRelayUrl: appRelay,
  })
  const outbox = memoryOutbox()
  await outbox.repository.add(job)

  // The merchant stops writing to the job's only relay.
  const network = emptyAccountNetworkLocalState(merchant)
  network.exclusions = [
    {
      relayUrl: appRelay,
      committedAt: 1,
      relayListFrontier: { eventId: null, createdAt: null },
      inboxDeclarationFrontier: { eventId: null, createdAt: null },
    },
  ]
  let clock = job.createdAt + 24 * 60 * 60_000
  const published: string[] = []
  const publisher: ProductDeletionRelayPublisher = async ({ relayUrl }) => {
    published.push(relayUrl)
    return { status: "acked" }
  }
  const options = {
    repository: outbox.repository,
    now: () => clock,
    deliveryLeaseOwner: "worker",
    accountNetworkLocalStateRepository: { get: async () => network },
    ownerRelayListEvidenceRepository: { get: async () => undefined },
  }
  const dueIds = async () =>
    (
      await getPendingProductDeletionDeliveries({ ...options, dueOnly: true })
    ).map(({ id }) => id)

  expect(await dueIds()).toEqual([])
  // Still listed as pending, for the seller to see.
  expect(
    (await getPendingProductDeletionDeliveries(options)).map(({ id }) => id)
  ).toEqual([job.id])

  // A scheduled run and an explicit retry write nothing, lease included.
  await deliverProductDeletionJob(job.id, publisher, {
    ...options,
    respectRejectionBackoff: true,
  })
  await deliverProductDeletionJob(job.id, publisher, {
    ...options,
    forceDeliveryLeaseRecovery: true,
  })
  expect(outbox.writes()).toBe(0)
  expect(published).toEqual([])
  expect(outbox.read().deliveryLeaseOwner).toBeUndefined()

  // Allowing the relay again makes the job due, and the run delivers it.
  network.exclusions = []
  clock += 1
  expect(await dueIds()).toEqual([job.id])
  const delivered = await deliverProductDeletionJob(job.id, publisher, {
    ...options,
    respectRejectionBackoff: true,
  })
  expect(published).toEqual([appRelay])
  expect(delivered.state).toBe("delivered")
  expect(delivered.deliveryLeaseOwner).toBeUndefined()
})
