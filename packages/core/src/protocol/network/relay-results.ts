// What a relay read or write reports. The transports in platform-web/relay
// produce these results, engine passes them on, and protocol rules read them.
import type { VerifiedNostrEvent } from "../kernel"
import type { RelayWritePlan } from "./relay-plan"

export type ExactRelayWriteStatus =
  | "acked"
  | "rejected"
  | "timed_out"
  | "auth_required"
  | "cancelled"
  | "policy_blocked"
  | "error"

export interface PublishWithPlannerResult {
  plan: RelayWritePlan
  /** URLs the event was actually attempted on (primary + broadcast). */
  attemptedRelayUrls: string[]
  /** URLs that acknowledged this exact event. */
  successfulRelayUrls: string[]
  /** Targets that did not acknowledge; see relayAttempts for terminal outcomes. */
  failedRelayUrls: string[]
  /** Failed URLs that explicitly rejected the event rather than timing out. */
  rejectedRelayUrls?: string[]
  admittedRelayUrls?: string[]
  relayAttempts?: ProgressiveRelayPublishAttempt[]
  /** Content-free failure descriptions. */
  relayFailureMessages: Record<string, string>
}

export interface ProgressiveRelayPublishAttempt {
  relayUrl: string
  eventId?: string
  attempt: number
  status: ExactRelayWriteStatus
}

export type PublicRelayReadOutcome =
  | "eose"
  | "closed"
  | "auth_required"
  | "rejected"
  | "rate_limited"
  | "disconnected"
  | "connect_timeout"
  | "timeout"
  | "cancelled"
  | "malformed"
  | "resource_limit"
  | "verification_failed"
  | "unavailable"

export interface PublicRelayReadSourceStatus {
  /** False for a required source omitted before I/O; attempt sets stay factual. */
  attempted?: false
  relayUrl: string
  status: "success" | "partial" | "failed"
  /** Distinct verified event ids selected from this source; copies are counted separately. */
  eventCount: number
  /** Structurally matching events rejected by id or signature verification. */
  rejectedEventCount?: number
  malformedEventCount?: number
  duplicateEventCount?: number
  unusableEventCount?: number
  eoseReceived?: boolean
  outcome?: PublicRelayReadOutcome
  /** Content-free rejection category; never retain the relay message. */
  failureReason?: "rate_limited"
}

export interface PublicRelayReadResult {
  events: VerifiedNostrEvent[]
  relays: PublicRelayReadSourceStatus[]
  eventSourceRelayUrls?: Record<string, string[]>
  /** Actual I/O attempts, distinct from policy/health-suppressed candidates. */
  attemptedRelayUrls?: string[]
  requestedRelayUrls?: string[]
  readCoverage?: "complete" | "partial" | "unavailable" | "cancelled"
  phase?: "progressive" | "terminal"
  startedAt?: number
  observedAt?: number
  /** Fresh within this operation only; domain caches decide stale/conflicting. */
  freshness?: "current"
  /** A bounded relay plan never establishes global absence. */
  globalAbsence?: false
  /**
   * Exact relays that passed final source-policy admission and consumed this
   * completed read's bounded attempt budget. Older injected adapters may omit
   * this field; coverage callers must then fall back to their requested plan.
   */
  admittedRelayUrls?: string[]
  /**
   * True only when every returned event completed id and Schnorr verification
   * through this module's bounded worker-backed pipeline.
   */
}

export interface PublicRelayReadDiagnosticsResult extends Partial<PublicRelayReadResult> {
  events: VerifiedNostrEvent[]
  attemptedRelayUrls: string[]
  successfulRelayUrls: string[]
  failedRelayUrls: string[]
  /** Relays whose response reached the filter limit and may be truncated. */
  cappedRelayUrls?: string[]
}
