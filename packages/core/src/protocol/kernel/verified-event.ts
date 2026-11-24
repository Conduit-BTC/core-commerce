// Signed public events that have passed the signature check. Parsers ask
// `isVerifiedNostrEvent` before trusting an event; only the admission owner
// (platform-web/relay/public-event-verification.ts) can make one.
export {
  isVerifiedNostrEvent,
  sameSignedPublicEvent,
  signedPublicEventChars,
  signedPublicEventProofKey,
  snapshotSignedPublicEvent,
  type VerifiedNostrEvent,
} from "./verified-event-table"
