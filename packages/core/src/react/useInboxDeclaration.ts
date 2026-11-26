import { useEffect, useLayoutEffect, useMemo, useRef } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useAuth } from "./AuthContext"
import { useConduitSession } from "./ConduitSessionContext"
import { inspectOwnPrivateMessageRelayReadiness } from "../engine/messaging/private-message-primitives"
import { type OwnPrivateMessageRelayReadiness } from "../protocol/messaging/private-message"
import type { InboxDeclarationStatus } from "../protocol/messaging/inbox-declaration-resolution"
import { invalidateInboxDeclaration } from "../engine/messaging/private-message-retained-evidence"
import { subscribeRelaySettingsChanges } from "../platform-web/storage/relay-settings-store"

/**
 * Read-only NIP-17 inbox-declaration readiness.
 *
 * Account Network settings owns declaration review, signing, durable staging,
 * delivery, exact readback, retry, and redistribution. The private inbox setup
 * (checkout, product publish) may also sign a first list when none exists and
 * send a pending one again, under the same account lock. This hook exposes
 * observation only, so messaging surfaces never become a mutation door.
 */

export const INBOX_DECLARATION_QUERY_KEY = "inbox-declaration"

interface UseInboxDeclarationOptions {
  enabled?: boolean
  /** Account relay-settings scope used to refresh after a signed projection. */
  relayScope?: string | null
}

export type { InboxDeclarationStatus }

export interface UseInboxDeclarationResult {
  readiness: OwnPrivateMessageRelayReadiness | undefined
  /** Derived presentational status; lookup rejections map to lookup_unavailable. */
  status: InboxDeclarationStatus
  /** Relays in the current declaration; empty unless a declaration is usable. */
  declaredRelayUrls: string[]
  /** Last usable declaration retained only as recovery evidence. */
  retainedRelayUrls: string[]
  /** True when readiness comes from retained evidence during a degraded lookup. */
  stale: boolean
  /** A complete shared lookup permits Network settings to offer exact repair. */
  distributionRepairable: boolean
  isLoading: boolean
  isRefetching: boolean
  /** Non-null when the readiness lookup itself rejected. */
  error: string | null
  refetch: () => void
}

interface AccountReadAuthority {
  authGeneration: number
  pubkey: string | null
  relayScope: string | null
  sessionPubkey: string | null
  status: string
}

function sameAccountReadAuthority(
  current: AccountReadAuthority,
  expected: AccountReadAuthority
): boolean {
  return (
    current.authGeneration === expected.authGeneration &&
    current.pubkey === expected.pubkey &&
    current.relayScope === expected.relayScope &&
    current.sessionPubkey === expected.sessionPubkey &&
    current.status === expected.status
  )
}

/** A disabled lookup cannot present cached readiness from an earlier session. */
function selectInboxDeclarationReadiness(input: {
  enabled: boolean
  readiness: OwnPrivateMessageRelayReadiness | undefined
  isLoading: boolean
  error: unknown
}): {
  readiness: OwnPrivateMessageRelayReadiness | undefined
  status: InboxDeclarationStatus
} {
  if (!input.enabled) return { readiness: undefined, status: "loading" }
  const readiness = input.readiness
  return {
    readiness,
    status: input.isLoading
      ? "loading"
      : input.error
        ? "lookup_unavailable"
        : readiness?.state === "ready"
          ? "ready"
          : (readiness?.state ?? "loading"),
  }
}

export function useInboxDeclaration(
  pubkey: string | null | undefined,
  options: UseInboxDeclarationOptions = {}
): UseInboxDeclarationResult {
  const auth = useAuth()
  const session = useConduitSession()
  const authorityRef = useRef<AccountReadAuthority>({
    authGeneration: auth.authGeneration,
    pubkey: auth.pubkey,
    relayScope: session.relayScope,
    sessionPubkey: session.pubkey,
    status: auth.status,
  })
  const queryClient = useQueryClient()
  const enabled = !!pubkey && (options.enabled ?? true)
  const queryKey = useMemo(
    () => [INBOX_DECLARATION_QUERY_KEY, pubkey ?? "none"],
    [pubkey]
  )
  useLayoutEffect(() => {
    authorityRef.current = {
      authGeneration: auth.authGeneration,
      pubkey: auth.pubkey,
      relayScope: session.relayScope,
      sessionPubkey: session.pubkey,
      status: auth.status,
    }
  }, [
    auth.authGeneration,
    auth.pubkey,
    auth.status,
    session.pubkey,
    session.relayScope,
  ])

  const readinessQuery = useQuery({
    queryKey,
    enabled,
    queryFn: ({ signal }) => {
      const expectedAuthority: AccountReadAuthority = {
        authGeneration: auth.authGeneration,
        pubkey: auth.pubkey,
        relayScope: session.relayScope,
        sessionPubkey: session.pubkey,
        status: auth.status,
      }
      return inspectOwnPrivateMessageRelayReadiness(pubkey!, {
        authenticatedPubkey:
          expectedAuthority.status === "connected" &&
          expectedAuthority.pubkey === pubkey &&
          expectedAuthority.sessionPubkey === pubkey
            ? pubkey
            : null,
        signal,
        shouldContinue: () =>
          !signal.aborted &&
          sameAccountReadAuthority(authorityRef.current, expectedAuthority),
      })
    },
    staleTime: 30_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  })

  useEffect(() => {
    if (!pubkey || !(options.enabled ?? true)) return
    const relayScope = options.relayScope?.trim() || null
    return subscribeRelaySettingsChanges((changedScope) => {
      if (changedScope !== relayScope) return
      invalidateInboxDeclaration(pubkey)
      void queryClient.invalidateQueries({ queryKey })
    })
  }, [options.enabled, options.relayScope, pubkey, queryClient, queryKey])

  const { readiness, status } = selectInboxDeclarationReadiness({
    enabled,
    readiness: readinessQuery.data,
    isLoading: readinessQuery.isLoading,
    error: readinessQuery.error,
  })

  return {
    readiness,
    status,
    declaredRelayUrls: readiness?.state === "ready" ? readiness.relayUrls : [],
    retainedRelayUrls:
      readiness?.state === "signed_empty" || readiness?.state === "malformed"
        ? readiness.retainedRelayUrls
        : [],
    stale:
      readiness?.state === "ready" ||
      readiness?.state === "signed_empty" ||
      readiness?.state === "malformed"
        ? readiness.stale
        : false,
    distributionRepairable:
      readiness?.state === "ready" ||
      readiness?.state === "signed_empty" ||
      readiness?.state === "malformed"
        ? readiness.distributionRepairable
        : false,
    // Disabled TanStack queries are pending without being "loading". Keep the
    // public hook aligned with its own status projection so consumers cannot
    // render a not-configured state before the account projection is ready.
    isLoading: status === "loading",
    isRefetching: enabled && readinessQuery.isRefetching,
    error: !enabled
      ? null
      : readinessQuery.error instanceof Error
        ? readinessQuery.error.message
        : readinessQuery.error
          ? "Inbox declaration lookup failed"
          : null,
    refetch: () => {
      if (enabled) void readinessQuery.refetch()
    },
  }
}
