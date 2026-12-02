import { pubkeyToNpub } from "@conduit-markets/core"

let recentRelayHints: {
  pubkey: string
  relayHints: string[]
  expiresAt: number
} | null = null

/** Carry an nprofile's discovery hints through a same-page canonical URL replace. */
export function rememberProfileRelayHints(
  pubkey: string,
  relayHints: readonly string[]
): void {
  if (relayHints.length === 0) return
  recentRelayHints = {
    pubkey,
    relayHints: [...relayHints],
    expiresAt: Date.now() + 60_000,
  }
}

export function getRememberedProfileRelayHints(pubkey: string): string[] {
  return recentRelayHints?.pubkey === pubkey &&
    recentRelayHints.expiresAt > Date.now()
    ? recentRelayHints.relayHints
    : []
}

export function getIdentityPath(pubkey: string): string {
  return `/${pubkeyToNpub(pubkey)}`
}
