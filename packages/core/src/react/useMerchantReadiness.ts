import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { useQuery } from "@tanstack/react-query"
import { getMerchantShippingPolicyCoordinate } from "../protocol/shipping/shipping-policy-model"
import { getShippingOptionAddress } from "../protocol/shipping/shipping-option"
import { getShippingOptionsByCoordinates } from "../engine/catalog/shipping"
import { useAuth } from "./AuthContext"
import { useConduitSession } from "./ConduitSessionContext"
import { useInboxDeclaration } from "./useInboxDeclaration"
import { useProfile } from "./useProfile"
import {
  getNwcUriStorageKey,
  getShippingStorageKey,
  isStoredShippingConfigAuthoritative,
  MERCHANT_READINESS_STORAGE_EVENT,
  parseShippingConfig,
  selectConduitShippingOption,
  shippingOptionToConfig,
  shouldHydrateShippingConfig,
  isPaymentsComplete,
  isProfileComplete,
} from "../protocol/checkout/merchant-readiness"
import {
  getMerchantSetupReadiness,
  hasNwcConfigured,
  isNetworkComplete,
} from "../engine/merchant/merchant-readiness"
import { saveShippingConfig } from "../platform-web/storage/merchant-readiness-store"

const EMPTY_STORAGE_SNAPSHOT = JSON.stringify([null, null])
const PROFILE_READINESS_POLL_MS = 2_500
const PROFILE_READINESS_GRACE_MS = 10_000

function getMerchantReadinessStorageSnapshot(
  nwcStorageKey: string | null,
  shippingStorageKey: string
): string {
  if (typeof window === "undefined") return EMPTY_STORAGE_SNAPSHOT

  try {
    return JSON.stringify([
      window.localStorage.getItem(shippingStorageKey),
      nwcStorageKey ? window.localStorage.getItem(nwcStorageKey) : null,
    ])
  } catch {
    return EMPTY_STORAGE_SNAPSHOT
  }
}

function parseMerchantReadinessStorageSnapshot(
  snapshot: string
): readonly [string | null, string | null] {
  try {
    const parsed = JSON.parse(snapshot) as unknown
    if (!Array.isArray(parsed)) return [null, null]

    const [shippingConfig, nwcUri] = parsed
    return [
      typeof shippingConfig === "string" ? shippingConfig : null,
      typeof nwcUri === "string" ? nwcUri : null,
    ]
  } catch {
    return [null, null]
  }
}

function subscribeToMerchantReadinessStorage(
  onStoreChange: () => void,
  nwcStorageKey: string | null,
  shippingStorageKey: string
) {
  if (typeof window === "undefined") return () => {}

  function handleStorageChange(event: StorageEvent): void {
    if (
      event.key &&
      event.key !== shippingStorageKey &&
      event.key !== nwcStorageKey
    ) {
      return
    }

    onStoreChange()
  }

  window.addEventListener("storage", handleStorageChange)
  window.addEventListener(MERCHANT_READINESS_STORAGE_EVENT, onStoreChange)

  return () => {
    window.removeEventListener("storage", handleStorageChange)
    window.removeEventListener(MERCHANT_READINESS_STORAGE_EVENT, onStoreChange)
  }
}

export function useMerchantReadiness() {
  const { pubkey, status: authStatus, authGeneration } = useAuth()
  const authGenerationRef = useRef(authGeneration)
  useLayoutEffect(() => {
    authGenerationRef.current = authGeneration
  }, [authGeneration])
  const session = useConduitSession()
  const authenticatedPubkey = authStatus === "connected" ? pubkey : null
  const profileQuery = useProfile(pubkey, {
    accountPubkey: authenticatedPubkey,
    authenticatedPubkey,
    shouldContinue: () => authGenerationRef.current === authGeneration,
    skipCache: true,
    staleTime: PROFILE_READINESS_POLL_MS,
    refetchUnresolvedMs: PROFILE_READINESS_POLL_MS,
    readPolicy: {
      maxRelays: 16,
      connectTimeoutMs: 2_000,
      fetchTimeoutMs: 8_000,
    },
  })
  const profile = profileQuery.data
  const refetchProfile = profileQuery.refetch
  const privateInboxCheckEnabled = !!pubkey && session.relaySettingsReady
  const privateInbox = useInboxDeclaration(pubkey, {
    enabled: privateInboxCheckEnabled,
    relayScope: session.relayScope,
  })
  const [profileCheckExpired, setProfileCheckExpired] = useState(false)
  const nwcStorageKey = useMemo(() => getNwcUriStorageKey(pubkey), [pubkey])
  const shippingStorageKey = useMemo(
    () => getShippingStorageKey(pubkey),
    [pubkey]
  )
  const subscribeToStorage = useCallback(
    (onStoreChange: () => void) =>
      subscribeToMerchantReadinessStorage(
        onStoreChange,
        nwcStorageKey,
        shippingStorageKey
      ),
    [nwcStorageKey, shippingStorageKey]
  )
  const getStorageSnapshot = useCallback(
    () =>
      getMerchantReadinessStorageSnapshot(nwcStorageKey, shippingStorageKey),
    [nwcStorageKey, shippingStorageKey]
  )
  const storageSnapshot = useSyncExternalStore(
    subscribeToStorage,
    getStorageSnapshot,
    () => EMPTY_STORAGE_SNAPSHOT
  )
  const [rawShippingConfig, rawNwcUri] = useMemo(
    () => parseMerchantReadinessStorageSnapshot(storageSnapshot),
    [storageSnapshot]
  )
  const shippingConfig = useMemo(
    () => parseShippingConfig(rawShippingConfig),
    [rawShippingConfig]
  )
  const hasAuthoritativeStoredShipping =
    isStoredShippingConfigAuthoritative(rawShippingConfig)
  const remoteShippingQuery = useQuery({
    queryKey: ["merchant-shipping-options", pubkey ?? "none", authStatus],
    enabled:
      !!pubkey &&
      (authStatus === "connected" || !hasAuthoritativeStoredShipping),
    queryFn: ({ signal }) =>
      getShippingOptionsByCoordinates(
        [
          getShippingOptionAddress(pubkey!),
          getMerchantShippingPolicyCoordinate(pubkey!),
        ],
        {
          accountPubkey: pubkey,
          authenticatedPubkey: authStatus === "connected" ? pubkey : null,
          signal,
          shouldContinue: () =>
            !signal.aborted && authGenerationRef.current === authGeneration,
        }
      ),
    staleTime: 30_000,
  })
  const shippingPolicyReady =
    authStatus === "connected" &&
    !!remoteShippingQuery.data?.some(
      (option) =>
        option.id === getMerchantShippingPolicyCoordinate(pubkey!) &&
        !!option.shippingPolicy
    )
  const remoteShippingConfig = useMemo(() => {
    const latest = selectConduitShippingOption(remoteShippingQuery.data)
    return latest ? shippingOptionToConfig(latest) : null
  }, [remoteShippingQuery.data])
  const shouldHydrateRemoteShipping = shouldHydrateShippingConfig(
    rawShippingConfig,
    remoteShippingConfig
  )
  const effectiveShippingConfig = shouldHydrateRemoteShipping
    ? remoteShippingConfig
    : shippingConfig
  const hasNwc = useMemo(() => hasNwcConfigured(rawNwcUri), [rawNwcUri])
  const profileComplete = isProfileComplete(profile)
  const paymentsComplete = isPaymentsComplete(
    profileQuery.profileContext?.profile
  )
  const shippingCheckPending =
    !!pubkey && !shippingPolicyReady && remoteShippingQuery.isFetching
  const networkComplete = isNetworkComplete(
    session.accountNetworkPreferences.reconciliation?.projection.rows ?? []
  )

  useEffect(() => {
    if (!pubkey || !shouldHydrateRemoteShipping) return

    saveShippingConfig(remoteShippingConfig, pubkey)
  }, [pubkey, remoteShippingConfig, shouldHydrateRemoteShipping])

  useEffect(() => {
    setProfileCheckExpired(false)
  }, [pubkey])

  useEffect(() => {
    if (profileComplete) {
      setProfileCheckExpired(false)
      return
    }
    if (!pubkey || profileCheckExpired) return

    const timeoutId = window.setTimeout(
      () => setProfileCheckExpired(true),
      PROFILE_READINESS_GRACE_MS
    )
    const intervalId = window.setInterval(() => {
      void refetchProfile()
    }, PROFILE_READINESS_POLL_MS)

    return () => {
      window.clearTimeout(timeoutId)
      window.clearInterval(intervalId)
    }
  }, [profileCheckExpired, profileComplete, pubkey, refetchProfile])

  const profileCheckPending =
    !!pubkey && !profileComplete && !profileCheckExpired
  const paymentsCheckPending =
    !!pubkey && !paymentsComplete && !profileComplete && !profileCheckExpired

  return getMerchantSetupReadiness({
    profile,
    shippingConfig: effectiveShippingConfig,
    shippingPolicyReady,
    networkComplete,
    hasNwc,
    profileCheckPending,
    paymentsCheckPending,
    shippingCheckPending,
    privateInboxStatus: privateInbox.status,
    privateInboxStale: privateInbox.stale,
    privateInboxCheckEnabled,
  })
}
