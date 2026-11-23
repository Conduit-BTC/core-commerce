import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import type { ConduitAppId } from "../protocol/kernel"
import {
  disconnectRelaySession,
  refreshRelaySessionSettings,
  refreshRelaySessionSettingsWhenIdle,
} from "../platform-web/relay/relay-session"
import {
  getActiveRelaySettingsScope,
  subscribeRelaySettingsChanges,
  setActiveRelaySettingsScope,
} from "../platform-web/storage/relay-settings-store"
import { isAccountRelaySettingsScope } from "../protocol/network"
import { closeAllProtectedRelayConnections } from "../platform-web/relay/relay-executor"
import {
  isConduitRelaySettingsReady,
  resolveConduitSession,
  shouldCloseProtectedConnectionsForScopeTransition,
  type ConduitSession,
} from "../engine/account/session"
import type { Profile } from "../protocol/identity"
import {
  useAccountNetworkPreferences,
  type UseAccountNetworkPreferencesResult,
} from "./useAccountNetworkPreferences"
import { useProfile } from "./useProfile"
import { useAuth } from "../context/AuthContext"

export interface ConduitSessionContextValue extends ConduitSession {
  identityReady: boolean
  relaySettingsReady: boolean
  accountNetworkPreferences: UseAccountNetworkPreferencesResult
}

export interface ConduitSessionProviderProps {
  appId: ConduitAppId
  allowGuest?: boolean
  children: ReactNode
}

const ConduitSessionContext = createContext<ConduitSessionContextValue | null>(
  null
)

function hasProfileName(profile: Profile | undefined): boolean {
  return !!(profile?.displayName?.trim() || profile?.name?.trim())
}

export function ConduitSessionProvider({
  appId,
  allowGuest = appId === "market",
  children,
}: ConduitSessionProviderProps) {
  const {
    accountPubkey,
    authGeneration,
    capabilities,
    pubkey,
    signer,
    signerReadiness,
    status,
  } = useAuth()
  const signedInPubkey = accountPubkey
  const canAuthenticateAccountReads =
    status === "connected" &&
    !!accountPubkey &&
    pubkey === accountPubkey &&
    !!signer &&
    capabilities.signEvent
  const profileAuthorityRef = useRef({
    authGeneration,
    pubkey: signedInPubkey,
    signerReadiness,
  })
  useLayoutEffect(() => {
    profileAuthorityRef.current = {
      authGeneration,
      pubkey: signedInPubkey,
      signerReadiness,
    }
  }, [authGeneration, signedInPubkey, signerReadiness])
  const session = useMemo(
    () =>
      resolveConduitSession({
        appId,
        pubkey: signedInPubkey,
        allowGuest,
      }),
    [allowGuest, appId, signedInPubkey]
  )
  const profileQuery = useProfile(
    session.mode === "signed_in" ? session.pubkey : null,
    {
      accountPubkey: session.mode === "signed_in" ? session.pubkey : null,
      authenticatedPubkey:
        session.mode === "signed_in" && canAuthenticateAccountReads
          ? session.pubkey
          : null,
      shouldContinue: () =>
        profileAuthorityRef.current.authGeneration === authGeneration &&
        profileAuthorityRef.current.pubkey === signedInPubkey &&
        profileAuthorityRef.current.signerReadiness === signerReadiness,
    }
  )
  const identityReady =
    session.mode === "guest" ||
    hasProfileName(profileQuery.data) ||
    !profileQuery.isLoading

  const [activatedRelayScope, setActivatedRelayScope] = useState<string | null>(
    null
  )
  const accountNetworkPreferencesEnabled =
    session.mode === "signed_in" && !!session.relayScope
  const accountNetworkPreferences = useAccountNetworkPreferences(
    session.pubkey,
    accountNetworkPreferencesEnabled,
    accountNetworkPreferencesEnabled &&
      activatedRelayScope === session.relayScope &&
      canAuthenticateAccountReads,
    authGeneration
  )
  const localRelayAuthorityReady =
    session.mode === "guest" || accountNetworkPreferences.localReady
  const relaySettingsReady = isConduitRelaySettingsReady({
    mode: session.mode,
    identityReady,
    localAuthorityReady: localRelayAuthorityReady,
    relayScope: session.relayScope,
    activatedRelayScope,
  })

  const activeScopeRef = useRef<string | null>(null)
  const profileRelayScopeRef = useRef<string | null>(null)
  const profileRefreshReadyRef = useRef(false)
  const refetchProfile = profileQuery.refetch
  profileRefreshReadyRef.current =
    session.mode === "signed_in" && relaySettingsReady

  useEffect(() => {
    if (!session.relayScope) {
      if (
        shouldCloseProtectedConnectionsForScopeTransition(
          activeScopeRef.current,
          null
        )
      ) {
        closeAllProtectedRelayConnections()
      }
      activeScopeRef.current = null
      setActivatedRelayScope(null)
      setActiveRelaySettingsScope(null)
      disconnectRelaySession()
      return
    }

    if (!identityReady || !localRelayAuthorityReady) {
      if (
        shouldCloseProtectedConnectionsForScopeTransition(
          activeScopeRef.current,
          session.relayScope
        )
      ) {
        setActiveRelaySettingsScope(null)
        closeAllProtectedRelayConnections()
        disconnectRelaySession()
      }
      activeScopeRef.current = null
      setActivatedRelayScope(null)
      return
    }

    if (
      shouldCloseProtectedConnectionsForScopeTransition(
        activeScopeRef.current,
        session.relayScope
      )
    ) {
      closeAllProtectedRelayConnections()
    }

    const runtimeScope = getActiveRelaySettingsScope()
    if (runtimeScope !== session.relayScope) {
      // Child route effects can begin their first read before this parent
      // activation effect runs. With no prior runtime scope to revoke, defer
      // connection retirement so cold-start hydration cannot interrupt that
      // otherwise valid work. Real identity transitions were revoked above.
      if (activeScopeRef.current === null && runtimeScope === null) {
        refreshRelaySessionSettingsWhenIdle(session.relayScope)
      } else {
        refreshRelaySessionSettings(session.relayScope)
      }
    }

    activeScopeRef.current = session.relayScope
    setActivatedRelayScope(session.relayScope)
  }, [identityReady, localRelayAuthorityReady, session.relayScope])

  useEffect(() => {
    const profileScope =
      session.mode === "signed_in" && session.relayScope
        ? `${session.pubkey}:${session.relayScope}`
        : null
    if (!profileScope) {
      profileRelayScopeRef.current = null
      return
    }
    if (!relaySettingsReady || profileRelayScopeRef.current === profileScope)
      return
    profileRelayScopeRef.current = profileScope
    void refetchProfile()
  }, [
    refetchProfile,
    relaySettingsReady,
    session.mode,
    session.pubkey,
    session.relayScope,
  ])

  useEffect(() => {
    return subscribeRelaySettingsChanges((scope) => {
      if (!scope || scope !== activeScopeRef.current) return
      if (isAccountRelaySettingsScope(scope)) return
      refreshRelaySessionSettings(scope)
      if (profileRefreshReadyRef.current) void refetchProfile()
    })
  }, [refetchProfile])

  const value = useMemo<ConduitSessionContextValue>(
    () => ({
      ...session,
      identityReady,
      relaySettingsReady,
      accountNetworkPreferences,
    }),
    [accountNetworkPreferences, identityReady, relaySettingsReady, session]
  )

  return (
    <ConduitSessionContext.Provider value={value}>
      {children}
    </ConduitSessionContext.Provider>
  )
}

export function useConduitSession(): ConduitSessionContextValue {
  const ctx = useContext(ConduitSessionContext)
  if (!ctx) {
    throw new Error(
      "useConduitSession must be used within a ConduitSessionProvider"
    )
  }
  return ctx
}
