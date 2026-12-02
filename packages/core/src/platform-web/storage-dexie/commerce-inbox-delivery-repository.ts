import { PrivateDeliveryAlreadyStagedError } from "../../protocol/messaging/private-message-delivery"
import { assertPrivateMessageSignerSessionCurrent } from "../../protocol/messaging/private-message-signer-session"
import {
  assertInboxTransportDeliveryRow,
  isInboxTransportDeliveryRow,
  type InboxCipher,
  type InboxDeliveryRow,
  type InboxTransportDeliveryRow,
} from "../../protocol/messaging/inbox-store-model"
import type { CommerceInboxStore } from "./commerce-inbox-store"

export function getCommerceInboxDeliveryRow(
  store: CommerceInboxStore,
  id: string
) {
  return store.database.commerceInboxDeliveries.get(store.key(id))
}

export function loadRetryablePrivateDeliveryRows(
  store: CommerceInboxStore,
  principal: string,
  options: { replayAcknowledged?: boolean },
  onlyId: string | undefined
) {
  return store.database.commerceInboxDeliveries
    .where("accountPubkey")
    .equals(principal)
    .filter(
      (row) =>
        isInboxTransportDeliveryRow(row) &&
        (options.replayAcknowledged || row.state !== "accepted") &&
        (!onlyId || row.id === store.key(onlyId))
    )
    .toArray()
}

export function stagePrivateDeliveryTransaction(
  store: CommerceInboxStore,
  logicalId: string,
  value: InboxCipher
) {
  return store.database.transaction(
    "rw",
    store.database.commerceInboxDeliveries,
    async () => {
      store.assertCurrent()
      const id = store.key(logicalId)
      if (await store.database.commerceInboxDeliveries.get(id))
        throw new PrivateDeliveryAlreadyStagedError()
      await store.database.commerceInboxDeliveries.put({
        id,
        accountPubkey: store.principal,
        value,
        state: "queued",
        updatedAt: Date.now(),
        claim: { owner: crypto.randomUUID(), expiresAt: Date.now() + 60_000 },
      })
      store.assertCurrent()
    }
  )
}

/**
 * Save a leg's outcome for the claim's holder only. The claim is left as it
 * is: only its holder releases it, once its whole attempt has ended.
 */
export function recordPrivateDeliveryTransaction(
  store: CommerceInboxStore,
  row: InboxTransportDeliveryRow,
  value: InboxCipher,
  owner: string,
  job: {
    legs: ReadonlyArray<{
      relayUrls: readonly string[]
      acknowledged: readonly string[]
    }>
  }
) {
  return store.database.transaction(
    "rw",
    store.database.commerceInboxDeliveries,
    async () => {
      store.assertCurrent()
      const current = await store.database.commerceInboxDeliveries.get(row.id)
      assertInboxTransportDeliveryRow(current)
      if (!current) throw new Error("Private delivery stage is missing")
      if (current.claim?.owner !== owner)
        throw new Error(
          "Private delivery ownership changed; retry the saved delivery"
        )
      if (
        current.value.nonce.some(
          (byte, index) => byte !== row.value.nonce[index]
        )
      )
        return false
      await store.database.commerceInboxDeliveries.update(row.id, {
        value,
        state: job.legs.every((l) =>
          l.relayUrls.every((relay) => l.acknowledged.includes(relay))
        )
          ? "accepted"
          : job.legs.some((l) => l.acknowledged.length)
            ? "partial"
            : "failed",
        updatedAt: Date.now(),
      })
      store.assertCurrent()
      return true
    }
  )
}

export function holdPrivateDeliveryClaimHeartbeatTransaction(
  store: CommerceInboxStore,
  assertCurrent: () => void,
  id: string,
  owner: string
) {
  return store.database.transaction(
    "rw",
    store.database.commerceInboxDeliveries,
    async () => {
      assertCurrent()
      const current = await store.database.commerceInboxDeliveries.get(
        store.key(id)
      )
      assertInboxTransportDeliveryRow(current)
      if (current?.claim?.owner !== owner)
        throw new Error("Private delivery ownership changed")
      await store.database.commerceInboxDeliveries.update(current.id, {
        claim: { owner, expiresAt: Date.now() + 60_000 },
      })
    }
  )
}

export function holdPrivateDeliveryClaimReleaseTransaction(
  store: CommerceInboxStore,
  assertCurrent: () => void,
  id: string,
  owner: string
) {
  return store.database.transaction(
    "rw",
    store.database.commerceInboxDeliveries,
    async () => {
      assertCurrent()
      const current = await store.database.commerceInboxDeliveries.get(
        store.key(id)
      )
      assertInboxTransportDeliveryRow(current)
      if (current?.claim?.owner === owner)
        await store.database.commerceInboxDeliveries.update(current.id, {
          claim: undefined,
        })
    }
  )
}

export function retryPrivateDeliveriesClaimTransaction(
  store: CommerceInboxStore,
  row: InboxDeliveryRow,
  options: { shouldContinue: () => boolean; replayAcknowledged?: boolean },
  claimant: string
) {
  return store.database.transaction(
    "rw",
    store.database.commerceInboxDeliveries,
    async () => {
      store.assertCurrent()
      const current = await store.database.commerceInboxDeliveries.get(row.id)
      assertPrivateMessageSignerSessionCurrent(options.shouldContinue)
      store.assertCurrent()
      assertInboxTransportDeliveryRow(current)
      if (
        !current ||
        (!options.replayAcknowledged && current.state === "accepted") ||
        (current.claim && current.claim.expiresAt > Date.now())
      )
        return null
      await store.database.commerceInboxDeliveries.update(row.id, {
        claim: { owner: claimant, expiresAt: Date.now() + 60_000 },
      })
      return current
    }
  )
}

export function getPaidInvoiceConfirmationRumorTransaction(
  store: CommerceInboxStore,
  assertCurrent: () => void,
  logicalId: string,
  value: InboxCipher
) {
  return store.database.transaction(
    "rw",
    store.database.commerceInboxDeliveries,
    async () => {
      assertCurrent()
      const id = store.key(logicalId)
      const current = await store.database.commerceInboxDeliveries.get(id)
      if (current) return current
      const selected = {
        id,
        accountPubkey: store.principal,
        kind: "merchant_paid_confirmation" as const,
        value,
        updatedAt: Date.now(),
      }
      await store.database.commerceInboxDeliveries.add(selected)
      assertCurrent()
      return selected
    }
  )
}
