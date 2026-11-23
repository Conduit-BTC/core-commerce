// Compatibility entry for the old module path. The table of verified events
// is in protocol/kernel/verified-event.ts and the admission API (with its
// Worker) in platform-web/relay/public-event-verification.ts.
export {
  isVerifiedNostrEvent,
  sameSignedPublicEvent,
  signedPublicEventChars,
  signedPublicEventProofKey,
  snapshotSignedPublicEvent,
  type VerifiedNostrEvent,
} from "../protocol/kernel/verified-event"
export {
  __resetPublicEventVerificationForTests,
  __setPublicEventVerifyTimeoutMsForTests,
  admitPublicEvent,
  PublicEventVerificationUnavailableError,
  verifySignedEvents,
  type PublicEventAdmission,
  type VerifySignedPublicNostrEventsOptions,
  type VerifySignedPublicNostrEventsResult,
} from "../platform-web/relay/public-event-verification"
