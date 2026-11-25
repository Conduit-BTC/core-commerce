// Sign-in facade with mkstack's hook names, over the one stored session in
// `useAuth`. No accounts list, no switcher, no state or storage of its own.

import { useMemo } from "react"
import type { AccountSigner } from "../engine/ports/nostr-event-signer"
import type { Profile } from "../protocol/identity/model"
import { useAuth, type AuthContextValue } from "./AuthContext"
import { useProfile } from "./useProfile"

/** The signed-in account: its pubkey and the signer the session signs with. */
export interface CurrentUser {
  pubkey: string
  signer: AccountSigner
}

/** mkstack's login actions, each one call to `useAuth().connect`/`disconnect`. */
export interface LoginActions {
  /**
   * Local key (nsec). Takes the input element holding the nsec, not a
   * string: core reads and clears it so the secret never sits in app state.
   */
  nsec(input: HTMLInputElement): Promise<void>
  /** NIP-46 remote signer from a `bunker://` URI. */
  bunker(uri: string): Promise<void>
  /** NIP-07 browser extension. */
  extension(): Promise<void>
  logout(): Promise<void>
}

export function getCurrentUser(
  auth: Pick<AuthContextValue, "status" | "pubkey" | "signer">
): CurrentUser | undefined {
  if (auth.status !== "connected" || !auth.pubkey || !auth.signer) return
  return { pubkey: auth.pubkey, signer: auth.signer }
}

export function getLoginActions(
  auth: Pick<AuthContextValue, "connect" | "disconnect">
): LoginActions {
  return {
    nsec: (localKeyInput) => auth.connect({ method: "local", localKeyInput }),
    bunker: (bunkerUri) =>
      auth.connect({ method: "nip46", nip46Flow: "bunker", bunkerUri }),
    extension: () => auth.connect({ method: "nip07" }),
    logout: () => auth.disconnect(),
  }
}

/**
 * Facade over `useAuth`: the signed-in account (`user`, undefined when signed
 * out) and its kind-0 profile (`metadata`, from `useProfile`).
 */
export function useCurrentUser(): {
  user: CurrentUser | undefined
  metadata: Profile | undefined
} {
  const { status, pubkey, signer, authGeneration, isAuthGenerationCurrent } =
    useAuth()
  const user = useMemo(
    () => getCurrentUser({ status, pubkey, signer }),
    [status, pubkey, signer]
  )
  const accountPubkey = user?.pubkey ?? null
  const { data: metadata } = useProfile(accountPubkey, {
    accountPubkey,
    authenticatedPubkey: accountPubkey,
    shouldContinue: () => isAuthGenerationCurrent(authGeneration),
  })
  return { user, metadata }
}

/** Facade over `useAuth().connect` and `disconnect` with mkstack's names. */
export function useLoginActions(): LoginActions {
  const { connect, disconnect } = useAuth()
  return useMemo(
    () => getLoginActions({ connect, disconnect }),
    [connect, disconnect]
  )
}
