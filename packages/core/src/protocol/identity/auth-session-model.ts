export const AUTH_SESSION_VERSION = 1 as const

/** What every stored sign-in session records, whatever the signer. */
export interface AuthSessionMetadata {
  version: typeof AUTH_SESSION_VERSION
  userPubkey: string
  authClaim?: string
}
