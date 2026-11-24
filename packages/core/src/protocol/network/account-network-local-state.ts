// Account network local state: the account pubkey rule and the clone, timestamp and empty-state helpers.

import type { SignedPublicNostrEvent } from "../kernel"
import { HEX_64 } from "../kernel/hex"
import { createDefaultAccountNetworkRoutingPolicy } from "./account-network-routing-policy"
import type { AccountNetworkLocalState } from "./model"

export const ACCOUNT_NETWORK_LOCAL_STATE_VERSION = 2

export { HEX_64 }

declare const normalizedAccountNetworkPubkeyBrand: unique symbol
export type NormalizedAccountNetworkPubkey = string & {
  readonly [normalizedAccountNetworkPubkeyBrand]: true
}

export function cloneState(
  state: AccountNetworkLocalState
): AccountNetworkLocalState {
  return structuredClone(state)
}

export function assertTimestamp(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new Error(`${label} must be a non-negative integer timestamp`)
  }
  return value as number
}

export function normalizeAccountNetworkPubkey(
  pubkey: string
): NormalizedAccountNetworkPubkey | null {
  const normalized = pubkey.trim().toLowerCase()
  return HEX_64.test(normalized)
    ? (normalized as NormalizedAccountNetworkPubkey)
    : null
}

export function requireAccountPubkey(
  pubkey: string,
  label = "Account network local state"
): NormalizedAccountNetworkPubkey {
  const normalized = normalizeAccountNetworkPubkey(pubkey)
  if (!normalized) {
    throw new Error(`${label} requires a valid hex pubkey`)
  }
  return normalized
}

export function emptyAccountNetworkLocalState(
  pubkey: string,
  now: () => number = Date.now
): AccountNetworkLocalState {
  return {
    pubkey: requireAccountPubkey(pubkey),
    version: ACCOUNT_NETWORK_LOCAL_STATE_VERSION,
    routingPolicy: createDefaultAccountNetworkRoutingPolicy(),
    exclusions: [],
    preferredRelayOrder: [],
    relayScans: [],
    updatedAt: assertTimestamp(now(), "Account network local state updatedAt"),
  }
}

export interface AccountNetworkAuthoritativeReadds {
  relayList?: SignedPublicNostrEvent
  inboxDeclaration?: SignedPublicNostrEvent
  updatedAt?: number
}

export interface AccountNetworkRelayOperation<T> {
  relayUrl: string
  equivalenceKey: string
  value: T
}
