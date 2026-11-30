/**
 * Known issues batch 5 (item 3): the saved delivery of a private message
 * (order statuses, invoices, proofs and their own copies) is written by the
 * tab that holds its claim, and only that tab may release the claim.
 *
 * Found in the storage step: a tab that had lost the claim mid-publish still
 * wrote its outcome into the row; recording a leg with no acknowledgement
 * released the claim for the whole job unless the caller asked to hold it;
 * an exact replay that no relay acknowledged replaced the saved, acknowledged
 * outcome.
 *
 * Known issues batch 10 (item 2): the saved outcome kept every relay the
 * publisher reported, so a relay outside the leg's plan stayed in its
 * successful relays. It is now limited to the planned relays.
 *
 * Known issues batch 11 (item 3): two checks could not fire. "Belongs to
 * another account" in `retryPrivateDeliveries` came after the authority
 * check, which already refused another account's store as "authority is
 * unavailable"; it now runs first. The claim heartbeat checked its own lost
 * flag, which a failed heartbeat never leaves it to see (it stops the
 * interval); the heartbeat now checks only the account, and the run still
 * stops on the flag.
 *
 * Known issues batch 23 (Devin's review of batch 5): a retry adopted
 * whatever claim it read right after taking its own, so if its claim expired
 * in between (a frozen background tab) and another tab took it, both sent.
 * It now holds only the claim it wrote.
 *
 * The real store and retry on in-memory IndexedDB, with a signer holding a
 * throwaway key. The relay publish is a fake; nothing leaves the machine.
 */
import { afterEach, describe, expect, it, spyOn } from "bun:test"
import * as deliveryRepository from "../packages/core/src/platform-web/storage-dexie/commerce-inbox-delivery-repository"
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools"
import * as nip44 from "nostr-tools/nip44"
import { IDBKeyRange, indexedDB } from "fake-indexeddb"
import { ConduitDB } from "../packages/core/src/db"
import {
  getProtectedReadAuthorization,
  type NostrKeySigner,
} from "../packages/core/src/internal"
import { CommerceInboxStore } from "../packages/core/src/platform-web/storage-dexie/commerce-inbox-store"
import {
  getCommerceInboxDeliveryRow,
  recordPrivateDeliveryTransaction,
  stagePrivateDeliveryTransaction,
} from "../packages/core/src/platform-web/storage-dexie/commerce-inbox-delivery-repository"
import {
  installProtectedReadSigner,
  __resetProtectedReadSigner,
} from "../packages/core/src/engine/account/protected-read-authorization"
import { retryPrivateDeliveries } from "../packages/core/src/engine/messaging/private-message-delivery"
import type { PublishWithPlannerResult } from "../packages/core/src/engine/runtime/relay-publish"
import type { InboxDeclarationResolution } from "../packages/core/src/protocol/messaging/inbox-declaration-resolution"
import type { InboxTransportDeliveryRow } from "../packages/core/src/protocol/messaging/inbox-store-model"

const secret = new Uint8Array(32).fill(43)
const principal = getPublicKey(secret)
const recipient = getPublicKey(new Uint8Array(32).fill(44))
const RELAY = "wss://relay-a.invalid"
const databases: ConduitDB[] = []

afterEach(async () => {
  for (const database of databases.splice(0)) await database.delete()
  __resetProtectedReadSigner()
})

function openStore() {
  const key = (pubkey: string) => nip44.getConversationKey(secret, pubkey)
  const signer = {
    authMethod: "local",
    pubkey: principal,
    getPublicKey: async () => principal,
    signEvent: async (event) => finalizeEvent(event, secret),
    encryptNip44: async (pubkey, plaintext) =>
      nip44.encrypt(plaintext, key(pubkey)),
    decryptNip44: async (pubkey, ciphertext) =>
      nip44.decrypt(ciphertext, key(pubkey)),
    decryptLegacy: async () => {
      throw new Error("Unexpected legacy decryption")
    },
  } as NostrKeySigner
  installProtectedReadSigner(signer, principal, () => true)
  const authorization = getProtectedReadAuthorization(principal)
  if (!authorization) throw new Error("Fixture authority missing")
  const database = new ConduitDB(`delivery-claim-${crypto.randomUUID()}`, {
    indexedDB,
    IDBKeyRange,
  })
  databases.push(database)
  return { store: new CommerceInboxStore(authorization, database), database }
}

function outcome(
  status: "acked" | "timed_out",
  relayUrl = RELAY
): PublishWithPlannerResult {
  return {
    plan: {} as PublishWithPlannerResult["plan"],
    attemptedRelayUrls: [relayUrl],
    successfulRelayUrls: status === "acked" ? [relayUrl] : [],
    failedRelayUrls: status === "acked" ? [] : [relayUrl],
    relayAttempts: [{ relayUrl, attempt: 1, status }],
    relayFailureMessages: {},
  }
}

/** A saved send to `recipients` (one leg each) on RELAY, claimed by nobody now. */
async function stageSend(
  store: CommerceInboxStore,
  database: ConduitDB,
  saved: { acknowledged: boolean },
  recipients = [recipient]
) {
  const rumorId = crypto.randomUUID()
  const logicalId = `delivery:${rumorId}`
  const job = {
    rumorId,
    senderPubkey: principal,
    createdAt: 1,
    legs: recipients.map((recipientPubkey) => ({
      recipientPubkey,
      event: finalizeEvent(
        {
          kind: 1059,
          created_at: 1_800_000_000,
          tags: [["p", recipientPubkey]],
          content: "sealed",
        },
        generateSecretKey()
      ),
      relayUrls: [RELAY],
      ownerSelectedRelayUrls: [],
      compatibility: false,
      acknowledged: saved.acknowledged ? [RELAY] : [],
      failed: saved.acknowledged ? [] : [RELAY],
      ...(saved.acknowledged ? { delivery: outcome("acked") } : {}),
    })),
  }
  await stagePrivateDeliveryTransaction(
    store,
    logicalId,
    await store.seal(job, logicalId)
  )
  await database.commerceInboxDeliveries.update(store.key(logicalId), {
    state: saved.acknowledged ? "accepted" : "failed",
    claim: { owner: "an earlier attempt", expiresAt: Date.now() - 1 },
  })
  return logicalId
}

async function savedRow(store: CommerceInboxStore, logicalId: string) {
  return (await getCommerceInboxDeliveryRow(
    store,
    logicalId
  )) as InboxTransportDeliveryRow
}

async function savedLeg(store: CommerceInboxStore, logicalId: string) {
  const job = await store.open<{
    legs: Array<{ acknowledged: string[]; delivery?: PublishWithPlannerResult }>
  }>((await savedRow(store, logicalId)).value, logicalId)
  return job.legs[0]!
}

const declared = (async (pubkey: string) => ({
  pubkey,
  state: "declared",
  relayUrls: [RELAY],
  stale: false,
  fetchedAt: Date.now(),
})) as unknown as (pubkey: string) => Promise<InboxDeclarationResolution>

describe("known issues 5: the saved delivery of a private message", () => {
  it("a tab that lost the claim mid-publish writes nothing into the row (was: it wrote its job and state over the new holder's)", async () => {
    const { store, database } = openStore()
    const logicalId = await stageSend(store, database, { acknowledged: false })
    const before = await savedRow(store, logicalId)

    const retry = retryPrivateDeliveries(principal, {
      shouldContinue: () => true,
      store,
      onlyId: logicalId,
      resolveDeclaration: declared,
      publishFn: async () => {
        // Another tab takes the claim while this tab's publish is out.
        await database.commerceInboxDeliveries.update(store.key(logicalId), {
          claim: { owner: "another tab", expiresAt: Date.now() + 60_000 },
        })
        return outcome("acked")
      },
    })

    await expect(retry).rejects.toThrow("Private delivery ownership changed")
    const after = await savedRow(store, logicalId)
    expect(after.state).toBe("failed")
    expect(after.value.nonce).toEqual(before.value.nonce)
    expect(after.claim?.owner).toBe("another tab")
  })

  it("recording a leg that no relay acknowledged leaves the holder's claim (was: released for the whole job unless the caller asked to hold it)", async () => {
    const { store, database } = openStore()
    const logicalId = await stageSend(store, database, { acknowledged: false })
    const owner = "this attempt"
    await database.commerceInboxDeliveries.update(store.key(logicalId), {
      claim: { owner, expiresAt: Date.now() + 60_000 },
    })
    const row = await savedRow(store, logicalId)
    // The first of two legs, with no acknowledgement and no delivery.
    const job = {
      legs: [
        { event: { id: "first" }, relayUrls: [RELAY], acknowledged: [] },
        { event: { id: "second" }, relayUrls: [RELAY], acknowledged: [] },
      ],
    }

    const committed = await recordPrivateDeliveryTransaction(
      store,
      row,
      await store.seal(job, logicalId),
      owner,
      job
    )

    expect(committed).toBe(true)
    expect((await savedRow(store, logicalId)).claim?.owner).toBe(owner)
  })

  it("an exact replay that no relay acknowledged keeps the saved acknowledged outcome (was: it replaced it with the empty one)", async () => {
    const { store, database } = openStore()
    const logicalId = await stageSend(store, database, { acknowledged: true })

    await retryPrivateDeliveries(principal, {
      shouldContinue: () => true,
      store,
      onlyId: logicalId,
      replayAcknowledged: true,
      resolveDeclaration: declared,
      publishFn: async () => outcome("timed_out"),
    })

    const leg = await savedLeg(store, logicalId)
    expect(leg.acknowledged).toEqual([RELAY])
    expect(leg.delivery?.successfulRelayUrls).toEqual([RELAY])
    expect(leg.delivery?.relayAttempts?.[0]?.status).toBe("acked")
    const row = await savedRow(store, logicalId)
    expect(row.state).toBe("accepted")
    // The replay's claim was released by the replay itself, at its end.
    expect(row.claim).toBeUndefined()
  })
})

describe("known issues 10: the saved outcome of a private message", () => {
  it("keeps only the leg's planned relays (was: a relay outside the plan stayed in the saved successful relays)", async () => {
    const { store, database } = openStore()
    const logicalId = await stageSend(store, database, { acknowledged: false })
    const outside = "wss://outside-the-plan.invalid"

    await retryPrivateDeliveries(principal, {
      shouldContinue: () => true,
      store,
      onlyId: logicalId,
      resolveDeclaration: declared,
      publishFn: async () => ({
        plan: {} as PublishWithPlannerResult["plan"],
        attemptedRelayUrls: [RELAY, outside],
        successfulRelayUrls: [RELAY, outside],
        failedRelayUrls: [],
        relayAttempts: [
          { relayUrl: RELAY, attempt: 1, status: "acked" },
          { relayUrl: outside, attempt: 1, status: "acked" },
        ],
        relayFailureMessages: { [outside]: "note" },
      }),
    })

    const leg = await savedLeg(store, logicalId)
    expect(leg.acknowledged).toEqual([RELAY])
    expect(leg.delivery?.successfulRelayUrls).toEqual([RELAY])
    expect(leg.delivery?.attemptedRelayUrls).toEqual([RELAY])
    expect(leg.delivery?.relayAttempts?.map((a) => a.relayUrl)).toEqual([RELAY])
    expect(leg.delivery?.relayFailureMessages).toEqual({})
    expect((await savedRow(store, logicalId)).state).toBe("accepted")
  })
})

describe("known issues 11: two checks that could not fire", () => {
  it("a store for another account is refused as such (was: as 'authority is unavailable', and the check could not fire)", async () => {
    const { store, database } = openStore()
    await stageSend(store, database, { acknowledged: false })
    let published = 0

    await expect(
      retryPrivateDeliveries(recipient, {
        shouldContinue: () => true,
        store,
        resolveDeclaration: declared,
        publishFn: async () => {
          published += 1
          return outcome("acked")
        },
      })
    ).rejects.toThrow("Private delivery belongs to another account")
    expect(published).toBe(0)
  })

  it("known issues 23: a claim another tab took between this retry's claim and its first read is not adopted; nothing is sent (was: both tabs sent)", async () => {
    const { store, database } = openStore()
    const logicalId = await stageSend(store, database, { acknowledged: false })
    const claimTransaction =
      deliveryRepository.retryPrivateDeliveriesClaimTransaction
    const claimed = spyOn(
      deliveryRepository,
      "retryPrivateDeliveriesClaimTransaction"
    ).mockImplementation((async (
      ...args: Parameters<typeof claimTransaction>
    ) => {
      const won = await claimTransaction(...args)
      // This tab pauses past its claim's expiry; another tab takes it.
      await database.commerceInboxDeliveries.update(store.key(logicalId), {
        claim: { owner: "another tab", expiresAt: Date.now() + 60_000 },
      })
      return won
    }) as never)
    let published = 0
    try {
      await expect(
        retryPrivateDeliveries(principal, {
          shouldContinue: () => true,
          store,
          onlyId: logicalId,
          resolveDeclaration: declared,
          publishFn: async () => {
            published += 1
            return outcome("acked")
          },
        })
      ).rejects.toThrow("Private delivery ownership changed")
    } finally {
      claimed.mockRestore()
    }
    expect(published).toBe(0)
    expect((await savedRow(store, logicalId)).claim?.owner).toBe("another tab")
  })

  it("a heartbeat that finds the claim taken still stops the run before its next leg publishes", async () => {
    const { store, database } = openStore()
    const second = getPublicKey(new Uint8Array(32).fill(45))
    const logicalId = await stageSend(
      store,
      database,
      { acknowledged: false },
      [recipient, second]
    )
    let heartbeat: (() => void) | undefined
    const interval = spyOn(globalThis, "setInterval").mockImplementation(((
      callback: () => void
    ) => {
      heartbeat = callback
      return 0
    }) as never)
    let published = 0
    try {
      const retry = retryPrivateDeliveries(principal, {
        shouldContinue: () => true,
        store,
        onlyId: logicalId,
        resolveDeclaration: (async (pubkey: string) => {
          if (pubkey === second) {
            // Between the legs another tab takes the claim, and this tab's
            // heartbeat finds out.
            await database.commerceInboxDeliveries.update(
              store.key(logicalId),
              {
                claim: { owner: "another tab", expiresAt: Date.now() + 60_000 },
              }
            )
            heartbeat?.()
            await new Promise((resolve) => setTimeout(resolve, 20))
          }
          return declared(pubkey)
        }) as typeof declared,
        publishFn: async () => {
          published += 1
          return outcome("acked")
        },
      })
      await expect(retry).rejects.toThrow(
        "Private delivery ownership changed; retry the saved delivery"
      )
    } finally {
      interval.mockRestore()
    }
    expect(published).toBe(1)
    expect((await savedRow(store, logicalId)).claim?.owner).toBe("another tab")
  })
})
