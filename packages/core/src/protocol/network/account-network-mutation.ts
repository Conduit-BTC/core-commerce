// Account network mutation: the mutation error and the initial per-relay delivery outcomes.

import type { NetworkPreferenceRelayOutcome } from "./model"

export type AccountNetworkMutationErrorCode =
  | "invalid_account"
  | "invalid_preferences"
  | "evidence_unavailable"
  | "evidence_changed"
  | "signer_mismatch"
  | "invalid_signature"
  | "no_publish_targets"
  | "missing_pending_distribution"

export class AccountNetworkMutationError extends Error {
  constructor(
    readonly code: AccountNetworkMutationErrorCode,
    message: string
  ) {
    super(message)
    this.name = "AccountNetworkMutationError"
  }
}

export function initialRelayOutcomes(
  publishRelayUrls: readonly string[]
): NetworkPreferenceRelayOutcome[] {
  return publishRelayUrls.map((relayUrl) => ({
    relayUrl,
    publishStatus: "pending",
    publishAttemptCount: 0,
    readbackStatus: "pending",
    readbackAttemptCount: 0,
  }))
}

export const MAX_ACCOUNT_NETWORK_DISTRIBUTION_RELAYS = 8

export interface AccountNetworkRelayRoles {
  url: string
  read: boolean
  publish: boolean
  privateInbox: boolean
}

/**
 * One reviewed role update. `removedRelayUrls` are whole-relay cutoffs, not
 * another desired-role representation; every removed URL must be absent from
 * all desired roles.
 */
export interface AccountNetworkSetRolesAction {
  type: "set_roles"
  relays: readonly AccountNetworkRelayRoles[]
  removedRelayUrls?: readonly string[]
}

export type AccountNetworkMutationAction = AccountNetworkSetRolesAction

export interface AccountNetworkReviewFrontier {
  eventId: string | null
  createdAt: number | null
  state: string
}

export type AccountNetworkReviewWarning =
  "single_relay_no_redundancy" | "scoped_absence_may_hide_signed_state"
