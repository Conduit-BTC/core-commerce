import { useCallback, useLayoutEffect, useRef } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useAuth } from "./AuthContext"
import { useConduitSession } from "./ConduitSessionContext"
import {
  ensurePrivateInbox,
  type EnsurePrivateInboxOutcome,
} from "../engine/account/private-inbox-setup"
import { invalidateInboxDeclaration } from "../engine/messaging/private-message-retained-evidence"
import { INBOX_DECLARATION_QUERY_KEY } from "./useInboxDeclaration"

export interface UsePrivateInboxSetupResult {
  /**
   * Ensure the signed-in account has a private inbox declaration. Resolves
   * with a typed outcome and never rejects; at most one signer request.
   */
  ensure: (options?: {
    onSignatureRequest?: () => void
  }) => Promise<EnsurePrivateInboxOutcome>
}

/** Session binding for ensurePrivateInbox; refreshes readiness after setup. */
export function usePrivateInboxSetup(): UsePrivateInboxSetupResult {
  const auth = useAuth()
  const session = useConduitSession()
  const queryClient = useQueryClient()
  const authRef = useRef(auth)
  const refetchPreferences = session.accountNetworkPreferences.refetch

  useLayoutEffect(() => {
    authRef.current = auth
  }, [auth])

  // A list the setup staged or sent, also after its caller had the answer,
  // changes what Network settings shows: refresh its sources as Network
  // settings does after its own retry. Not awaited: the setup holds the
  // account lock while it calls this.
  const refreshNetworkView = useCallback(
    (pubkey: string) => {
      void refetchPreferences().catch(() => null)
      invalidateInboxDeclaration(pubkey)
      void queryClient
        .invalidateQueries({ queryKey: [INBOX_DECLARATION_QUERY_KEY, pubkey] })
        .catch(() => undefined)
    },
    [queryClient, refetchPreferences]
  )

  const ensure = useCallback<UsePrivateInboxSetupResult["ensure"]>(
    async (options) => {
      const captured = authRef.current
      const pubkey = captured.accountPubkey?.trim().toLowerCase() ?? null
      if (
        !pubkey ||
        !captured.signer ||
        captured.signerReadiness !== "ready" ||
        captured.pubkey?.trim().toLowerCase() !== pubkey
      ) {
        return { status: "failed", message: "No signer is connected." }
      }
      const outcome = await ensurePrivateInbox({
        pubkey,
        signer: captured.signer,
        onSignatureRequest: options?.onSignatureRequest,
        shouldContinue: () => {
          const current = authRef.current
          return (
            current.authGeneration === captured.authGeneration &&
            current.signerReadiness === "ready" &&
            current.signer === captured.signer
          )
        },
        dependencies: { mutation: { refreshRuntime: refreshNetworkView } },
      })
      if (outcome.status === "created") {
        void refetchPreferences().catch(() => null)
        await queryClient
          .invalidateQueries({
            queryKey: [INBOX_DECLARATION_QUERY_KEY, pubkey],
          })
          .catch(() => undefined)
      }
      return outcome
    },
    [queryClient, refetchPreferences, refreshNetworkView]
  )

  return { ensure }
}
