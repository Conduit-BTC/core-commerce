// The seller's inbox lookup (their kind-10050 inbox list) for checkout. It
// starts when checkout opens, so sending an order rarely waits for it; a send
// that does wait shows "Finding the seller's inbox…" (`findingSellerInbox`).
// The order publish looks up the same list and reuses what this lookup
// cached when the seller declared an inbox. One lookup per seller per cache
// period (`INBOX_DECLARATION_FRESHNESS_MS`, as long as core keeps a declared
// inbox); the lookup keeps its own limit of about 9 s (3 s to connect, 6 s
// to read).
import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { resolveInboxDeclaration } from "../engine/messaging/private-message-routing"
import {
  currentEvidenceWasObservedAt,
  INBOX_DECLARATION_FRESHNESS_MS,
  type InboxDeclarationResolution,
} from "../protocol/messaging/inbox-declaration-resolution"

export function useSellerInboxLookup(input: {
  merchantPubkey: string | null | undefined
  /** The signed-in buyer the order is sent as; null for a guest. */
  buyerPubkey: string | null
  relayScope: string | null | undefined
  shouldContinue: () => boolean
  /** Test seam; core's inbox lookup otherwise. */
  lookUp?: typeof resolveInboxDeclaration
}) {
  const queryClient = useQueryClient()
  const [findingSellerInbox, setFindingSellerInbox] = useState(false)
  const { merchantPubkey, buyerPubkey, shouldContinue } = input
  const lookUp = input.lookUp ?? resolveInboxDeclaration
  const lookup = {
    queryKey: [
      "checkout-seller-inbox",
      input.relayScope ?? "no-relay-scope",
      merchantPubkey ?? null,
      buyerPubkey ?? "guest",
    ],
    queryFn: () =>
      lookUp(merchantPubkey!, {
        requestingAccountPubkey: buyerPubkey,
        authenticatedPubkey: buyerPubkey,
        shouldContinue,
      }),
    staleTime: INBOX_DECLARATION_FRESHNESS_MS,
    gcTime: INBOX_DECLARATION_FRESHNESS_MS,
    retry: false,
  }
  useQuery({
    ...lookup,
    enabled: !!merchantPubkey,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })

  /**
   * Waits for this lookup (started on open); never throws. The result's age
   * is measured as core's lookup measures it, from when relays returned it
   * (`currentEvidenceWasObservedAt`), not from when it was cached here: one
   * the publish would read again is read again here, saying so.
   */
  const waitForSellerInbox = async (): Promise<void> => {
    if (!merchantPubkey) return
    const state = queryClient.getQueryState<InboxDeclarationResolution>(
      lookup.queryKey
    )
    if (
      state?.status === "success" &&
      state.data &&
      Date.now() - currentEvidenceWasObservedAt(state.data) < lookup.staleTime
    )
      return
    setFindingSellerInbox(true)
    try {
      // staleTime 0: a result cached here recently but observed long ago is
      // read again, not returned from the cache.
      await queryClient.fetchQuery({ ...lookup, staleTime: 0 })
    } catch {
      // The order publish looks the inbox up itself.
    } finally {
      setFindingSellerInbox(false)
    }
  }
  return { findingSellerInbox, waitForSellerInbox }
}
