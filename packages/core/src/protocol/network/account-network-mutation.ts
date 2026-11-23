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
