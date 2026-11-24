import { liveQuery } from "dexie"
import type { AccountNetworkLocalStateRepository } from "../../engine/ports/account-network-local-state-repository"
import type { AccountNetworkLocalState } from "../../protocol/network"
import {
  cloneState,
  emptyAccountNetworkLocalState,
  requireAccountPubkey,
  type NormalizedAccountNetworkPubkey,
} from "../../protocol/network/account-network-local-state"
import type { AccountNetworkRoutingPolicy } from "../../protocol/network/account-network-routing-policy"
import { db } from "./database"

export function createDexieAccountNetworkLocalStateRepository(
  helpers: {
    normalizeAccountNetworkLocalState: (
      value: unknown,
      expectedPubkey?: string
    ) => AccountNetworkLocalState
    replaceAccountNetworkRoutingPolicy: (
      state: AccountNetworkLocalState,
      routingPolicy: AccountNetworkRoutingPolicy,
      updatedAt?: number
    ) => AccountNetworkLocalState
  },
  now: () => number = Date.now
): AccountNetworkLocalStateRepository {
  const {
    normalizeAccountNetworkLocalState,
    replaceAccountNetworkRoutingPolicy,
  } = helpers
  const repository: AccountNetworkLocalStateRepository = {
    async get(pubkey) {
      const normalizedPubkey = requireAccountPubkey(pubkey)
      const record = await db.accountNetworkLocalState.get(normalizedPubkey)
      return record
        ? cloneState(
            normalizeAccountNetworkLocalState(record, normalizedPubkey)
          )
        : undefined
    },

    async replace(pubkey, state) {
      const normalizedPubkey = requireAccountPubkey(pubkey)
      const normalized = normalizeAccountNetworkLocalState(
        state,
        normalizedPubkey
      )
      await db.transaction("rw", db.accountNetworkLocalState, async () => {
        await db.accountNetworkLocalState.put(cloneState(normalized))
      })
      return cloneState(normalized)
    },

    async update(pubkey, updater) {
      const normalizedPubkey = requireAccountPubkey(pubkey)
      return await db.transaction(
        "rw",
        db.accountNetworkLocalState,
        async () => {
          const stored = await db.accountNetworkLocalState.get(normalizedPubkey)
          const current = stored
            ? normalizeAccountNetworkLocalState(stored, normalizedPubkey)
            : emptyAccountNetworkLocalState(normalizedPubkey, now)
          const next = normalizeAccountNetworkLocalState(
            updater(cloneState(current)),
            normalizedPubkey
          )
          if (next.updatedAt < current.updatedAt) {
            throw new Error("Account network updatedAt cannot move backwards")
          }
          if (!stored || JSON.stringify(stored) !== JSON.stringify(next)) {
            await db.accountNetworkLocalState.put(cloneState(next))
          }
          return cloneState(next)
        }
      )
    },

    async replaceRoutingPolicy(pubkey, routingPolicy, updatedAt = now()) {
      return await repository.update(pubkey, (current) =>
        replaceAccountNetworkRoutingPolicy(current, routingPolicy, updatedAt)
      )
    },

    async updateRoutingPolicy(pubkey, updater, updatedAt = now()) {
      return await repository.update(pubkey, (current) =>
        replaceAccountNetworkRoutingPolicy(
          current,
          updater(structuredClone(current.routingPolicy)),
          updatedAt
        )
      )
    },
  }
  return repository
}

export function observeAccountNetworkLocalStateRow(
  normalizedPubkey: NormalizedAccountNetworkPubkey
) {
  return liveQuery(() => db.accountNetworkLocalState.get(normalizedPubkey))
}
