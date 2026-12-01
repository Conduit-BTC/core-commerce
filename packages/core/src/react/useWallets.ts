import {
  lockedWalletRuntime as lockedRuntime,
  type WalletRuntimeState,
} from "../engine/wallet/wallet-runtime"
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { config } from "../config"
import { useAuth } from "./AuthContext"
import { getAccountSigner } from "../engine/account/session-signer"
import {
  getWalletDefaultReplacement,
  getWalletNetworkFromLightningConfig,
  type WalletDescriptor,
} from "../engine/wallet/index"
import { parseNwcUri } from "../wallets/nwc/nwc"
import { subscribeToWalletDescriptorChanges } from "../db/index"

import {
  closeBuyerNwcSession,
  getBuyerNwcSession,
  getBuyerNwcSessionSnapshots,
  type NwcSessionSnapshot,
} from "../wallets/nwc/buyer-nwc-session"
import {
  getNwcWalletRegistrationDetails,
  type NwcWalletRegistration,
  migrateLegacyNwcWallet,
  reconcileNwcWalletRegistration,
} from "../engine/wallet/wallet-migration"
import {
  getMarketWalletRegistry,
  getMarketWalletStore,
  registerNwcWalletAtomically,
} from "../platform-web/storage-dexie/wallet-storage"
import {
  getRemovedWalletIdsForProvider,
  LatestWalletReloadCoordinator,
  reconcileWalletSynchronizationError,
  WALLET_STORAGE_INITIALIZATION_ERROR,
  WalletDescriptorSubscriptionCoordinator,
  WalletInitializationCoordinator,
} from "../engine/wallet/wallet-initialization"
import {
  notifyWalletChangeFallback,
  subscribeToWalletChangeFallback,
} from "../platform-web/storage/wallet-change-fallback"

/**
 * Reuse a recent live NWC probe and balance read across sequential route
 * mounts. Explicit connects, refreshes and payment attempts still ask the
 * wallet themselves.
 */
const NWC_MOUNT_WARM_MAX_AGE_MS = 30_000

export type { WalletRuntimeState } from "../engine/wallet/wallet-runtime"

export interface UseWalletsReturn {
  wallets: WalletDescriptor[]
  connectedWallets: WalletDescriptor[]
  runtime: Record<string, WalletRuntimeState>
  nwcSnapshots: Record<string, NwcSessionSnapshot>
  loading: boolean
  initializationError: string | null
  renameWallet(walletId: string, label: string): Promise<void>
  connectNwc(
    uri: string,
    label?: string,
    options?: {
      shouldContinue?: () => boolean
      onRegistered?: (registration: NwcWalletRegistration) => void
    }
  ): Promise<WalletDescriptor>
  refreshBalance(walletId: string): Promise<void>
  setDefaultPaymentWallet(walletId: string): Promise<void>
  setReceivingWallet(walletId: string): Promise<void>
  removeWallet(walletId: string): Promise<void>
  retryInitialization(): Promise<void>
}

const walletInitialization = new WalletInitializationCoordinator()

export function useWallets(
  options: { enabled?: boolean } = {}
): UseWalletsReturn {
  const auth = useAuth()
  const ownerRef = useRef(auth.accountPubkey)
  useLayoutEffect(() => {
    ownerRef.current = auth.accountPubkey
  }, [auth.accountPubkey])
  const enabled = options.enabled ?? true
  const enabledRef = useRef(enabled)
  useLayoutEffect(() => {
    enabledRef.current = enabled
  }, [enabled])
  const registry = getMarketWalletRegistry()
  const store = getMarketWalletStore()
  const [wallets, setWallets] = useState<WalletDescriptor[]>([])
  const [loadedOwner, setLoadedOwner] = useState(auth.accountPubkey)
  const walletsRef = useRef<WalletDescriptor[]>([])
  const [reloadCoordinator] = useState(
    () => new LatestWalletReloadCoordinator()
  )
  const [subscriptionCoordinator] = useState(
    () => new WalletDescriptorSubscriptionCoordinator()
  )
  const [runtime, setRuntime] = useState<Record<string, WalletRuntimeState>>({})
  const [nwcSnapshots, setNwcSnapshots] = useState<
    Record<string, NwcSessionSnapshot>
  >({})
  const [loading, setLoading] = useState(enabled)
  const [initializationError, setInitializationError] = useState<string | null>(
    null
  )
  const [walletSubscriptionEpoch, setWalletSubscriptionEpoch] = useState(0)
  const initializationAttemptRef = useRef(0)
  const balanceRefreshes = useRef(new Map<string, Promise<void>>())

  const reload = useCallback(
    async (shouldApply: () => boolean = () => true) => {
      await reloadCoordinator.run(
        async () => {
          const ownerPubkey = ownerRef.current
          const nextWallets = await store.listVisible(ownerPubkey)
          return { nextWallets, ownerPubkey }
        },
        ({ nextWallets, ownerPubkey }) => {
          if (
            !enabledRef.current ||
            !shouldApply() ||
            ownerRef.current !== ownerPubkey
          )
            return
          for (const walletId of getRemovedWalletIdsForProvider(
            walletsRef.current,
            nextWallets,
            "nwc"
          )) {
            closeBuyerNwcSession(walletId)
          }
          walletsRef.current = nextWallets
          setWallets(nextWallets)
          setLoadedOwner(ownerPubkey)
          const nextNwcWalletIds = nextWallets
            .filter((wallet) => wallet.providerId === "nwc")
            .map((wallet) => wallet.id)
          const nextNwcSnapshots = getBuyerNwcSessionSnapshots(nextNwcWalletIds)
          setNwcSnapshots(nextNwcSnapshots)
          setRuntime((current) => {
            const next = { ...current }
            for (const wallet of nextWallets) {
              if (wallet.providerId === "nwc") {
                next[wallet.id] = getNwcRuntimeState(
                  nextNwcSnapshots[wallet.id]
                )
              } else {
                next[wallet.id] ??= lockedRuntime()
              }
            }
            for (const walletId of Object.keys(next)) {
              if (!nextWallets.some((wallet) => wallet.id === walletId)) {
                delete next[walletId]
              }
            }
            return next
          })
        }
      )
      await reloadCoordinator.waitForLatest()
    },
    [reloadCoordinator, store]
  )

  const refreshAfterCommittedWalletMutation = useCallback(async () => {
    notifyWalletChangeFallback()
    let outcome: "succeeded" | "failed"
    try {
      await reload()
      outcome = "succeeded"
    } catch {
      outcome = "failed"
    }
    if (subscriptionCoordinator.acceptsCurrent(outcome)) {
      setInitializationError((current) =>
        reconcileWalletSynchronizationError(current, outcome)
      )
    }
  }, [reload, subscriptionCoordinator])

  const retryInitialization = useCallback(async () => {
    const attempt = initializationAttemptRef.current + 1
    initializationAttemptRef.current = attempt
    const isCurrentAttempt = () =>
      enabledRef.current && initializationAttemptRef.current === attempt
    setLoading(true)
    setInitializationError(null)
    try {
      await walletInitialization.run(initializeWalletStorage)
      if (!isCurrentAttempt()) return
      await reload(isCurrentAttempt)
      if (!isCurrentAttempt()) return
      setWalletSubscriptionEpoch(subscriptionCoordinator.start())
    } catch {
      if (isCurrentAttempt()) {
        setInitializationError(WALLET_STORAGE_INITIALIZATION_ERROR)
      }
    } finally {
      if (initializationAttemptRef.current === attempt) {
        setLoading(false)
      }
    }
  }, [reload, subscriptionCoordinator])

  useEffect(() => {
    if (!enabled) {
      initializationAttemptRef.current += 1
      walletsRef.current = []
      setWallets([])
      setRuntime({})
      setNwcSnapshots({})
      setWalletSubscriptionEpoch(0)
      setInitializationError(null)
      setLoading(false)
      return
    }
    void retryInitialization()
  }, [enabled, auth.accountPubkey, retryInitialization])

  useEffect(() => {
    if (!enabled || walletSubscriptionEpoch === 0) return

    let active = true
    const reportSynchronization = (outcome: "succeeded" | "failed") => {
      if (
        !active ||
        !subscriptionCoordinator.accepts(walletSubscriptionEpoch, outcome)
      ) {
        return
      }
      setInitializationError((current) =>
        reconcileWalletSynchronizationError(current, outcome)
      )
    }
    const reloadFromSubscription = () => {
      void reload().then(
        () => reportSynchronization("succeeded"),
        () => reportSynchronization("failed")
      )
    }
    const unsubscribeDescriptorChanges = subscribeToWalletDescriptorChanges({
      onChange: reloadFromSubscription,
      onError() {
        if (
          !active ||
          !subscriptionCoordinator.markFailed(walletSubscriptionEpoch)
        ) {
          return
        }
        reportSynchronization("failed")
      },
    })
    const unsubscribeFallback = subscribeToWalletChangeFallback(
      reloadFromSubscription
    )

    return () => {
      active = false
      unsubscribeDescriptorChanges()
      unsubscribeFallback()
    }
  }, [enabled, reload, subscriptionCoordinator, walletSubscriptionEpoch])

  useEffect(() => {
    if (!enabled) return
    const unsubscribes: Array<() => void> = []
    let active = true
    const owner = ownerRef.current
    const signer = getAccountSigner()
    const generation = auth.authGeneration
    const current = () =>
      active &&
      enabledRef.current &&
      ownerRef.current === owner &&
      getAccountSigner() === signer &&
      auth.isAuthGenerationCurrent(generation)

    for (const wallet of wallets) {
      if (wallet.providerId !== "nwc") {
        continue
      }
      const session = getBuyerNwcSession(wallet.id)
      const unsubscribe = session.subscribe((snapshot) => {
        if (current()) {
          setNwcSnapshots((current) => ({
            ...current,
            [wallet.id]: snapshot,
          }))
          setRuntime((current) => ({
            ...current,
            [wallet.id]: getNwcRuntimeState(snapshot),
          }))
        }
      })
      unsubscribes.push(unsubscribe)
      void store
        .getNwcCredential(wallet.id)
        .then(async (uri) => {
          if (!current() || !uri) {
            return
          }
          session.setConnection(parseNwcUri(uri))
          const snapshot = await session.ensureWarm(NWC_MOUNT_WARM_MAX_AGE_MS)
          if (!current() || !snapshot.info) {
            return
          }
          const changed = await reconcileNwcWalletRegistration({
            walletId: wallet.id,
            ownerPubkey: owner,
            info: snapshot.info,
            store,
            shouldContinue: current,
          })
          // A balance read in the last 30 s (another route) is reused.
          if (current())
            await session.refreshBalanceIfStale(NWC_MOUNT_WARM_MAX_AGE_MS)
          if (changed && current()) {
            await refreshAfterCommittedWalletMutation()
          }
        })
        .catch(() => {
          if (current()) {
            setRuntime((current) => ({
              ...current,
              [wallet.id]: {
                status: "error",
                balanceMsats: null,
                error: "Could not open this Connected Wallet.",
              },
            }))
          }
        })
    }

    return () => {
      active = false
      for (const unsubscribe of unsubscribes) {
        unsubscribe()
      }
    }
  }, [
    enabled,
    refreshAfterCommittedWalletMutation,
    store,
    wallets,
    auth.authGeneration,
    auth.isAuthGenerationCurrent,
  ])

  const ensureDefault = useCallback(
    async (wallet: WalletDescriptor) => {
      if (!wallet.capabilities.includes("pay_invoice")) {
        return
      }
      const eligible = (await store.listVisible(ownerRef.current)).filter(
        (candidate) =>
          candidate.network === wallet.network &&
          candidate.capabilities.includes("pay_invoice")
      )
      if (
        !eligible.some((candidate) =>
          candidate.defaultIntents.includes("pay_invoice")
        )
      ) {
        await registry.setDefault(wallet.id, "pay_invoice")
      }
    },
    [registry, store]
  )

  const connectNwc = useCallback(
    async (
      uri: string,
      label?: string,
      options?: {
        shouldContinue?: () => boolean
        onRegistered?: (registration: NwcWalletRegistration) => void
      }
    ) => {
      const signer = getAccountSigner()
      const shouldContinue = () =>
        getAccountSigner() === signer && options?.shouldContinue?.() !== false
      const connection = parseNwcUri(uri)
      const temporaryWalletId = `pending-${crypto.randomUUID()}`
      const temporarySession = getBuyerNwcSession(temporaryWalletId)
      try {
        temporarySession.setConnection(connection)
        const snapshot = await temporarySession.warm()
        const info = snapshot.info
        const registration = getNwcWalletRegistrationDetails(
          info,
          getWalletNetworkFromLightningConfig(config.lightningNetwork)
        )
        const result = await registerNwcWalletAtomically({
          store,
          uri,
          listWallets: () => registry.list(),
          register: () =>
            registry.add({
              kind: "connected",
              providerId: "nwc",
              label: label?.trim() || info?.alias?.trim() || "Connected wallet",
              network: registration.network,
              capabilities: registration.capabilities,
            }),
          ensureDefault,
          shouldContinue,
        })
        options?.onRegistered?.(result)
        const connectedWallet = result.wallet
        if (!shouldContinue()) throw new Error("Wallet sign-in changed.")
        const session = getBuyerNwcSession(connectedWallet.id)
        session.setConnection(connection)
        void session.warm()
        await refreshAfterCommittedWalletMutation()
        return connectedWallet
      } finally {
        closeBuyerNwcSession(temporaryWalletId)
      }
    },
    [ensureDefault, refreshAfterCommittedWalletMutation, registry, store]
  )

  const refreshBalance = useCallback(
    (walletId: string): Promise<void> => {
      const owner = ownerRef.current
      const generation = auth.authGeneration
      const signer = getAccountSigner()
      const key = `${owner}:${generation}:${walletId}`
      const existing = balanceRefreshes.current.get(key)
      if (existing) return existing
      const wallet = walletsRef.current.find(
        (candidate) => candidate.id === walletId
      )
      if (!wallet) {
        return Promise.reject(new Error("Wallet not found."))
      }
      const current = () =>
        enabledRef.current &&
        ownerRef.current === owner &&
        auth.isAuthGenerationCurrent(generation) &&
        getAccountSigner() === signer &&
        walletsRef.current.some((candidate) => candidate.id === walletId)
      const operation = (async () => {
        if (!current()) return
        if (wallet.providerId === "nwc") {
          const session = getBuyerNwcSession(walletId)
          await session.ensureWarm(NWC_MOUNT_WARM_MAX_AGE_MS)
          if (current()) await session.refreshBalance()
        }
      })().finally(() => balanceRefreshes.current.delete(key))
      balanceRefreshes.current.set(key, operation)
      return operation
    },
    [auth.authGeneration, auth.isAuthGenerationCurrent]
  )

  const setDefaultPaymentWallet = useCallback(
    async (walletId: string) => {
      const owner = ownerRef.current
      const signer = getAccountSigner()
      if (ownerRef.current !== owner) throw new Error("Wallet sign-in changed.")
      if (getAccountSigner() !== signer)
        throw new Error("Wallet sign-in changed.")
      await registry.setDefault(walletId, "pay_invoice")
      await refreshAfterCommittedWalletMutation()
    },
    [refreshAfterCommittedWalletMutation, registry]
  )

  const removeWallet = useCallback(
    async (walletId: string) => {
      const requestedWallet = (await store.listVisible(ownerRef.current)).find(
        (candidate) => candidate.id === walletId
      )
      if (!requestedWallet) {
        return
      }

      const removeCurrentRegistration = async (): Promise<boolean> => {
        const wallet = (await registry.list()).find(
          (candidate) => candidate.id === walletId
        )
        if (
          !wallet ||
          wallet.providerId !== requestedWallet.providerId ||
          wallet.createdAt !== requestedWallet.createdAt
        ) {
          return false
        }
        const remainingBefore = (
          await store.listVisible(ownerRef.current)
        ).filter(
          (candidate) =>
            candidate.id !== wallet.id && candidate.network === wallet.network
        )
        const replacement = getWalletDefaultReplacement(remainingBefore, {
          network: wallet.network,
          intent: "pay_invoice",
        })
        if (wallet.providerId === "nwc") {
          closeBuyerNwcSession(wallet.id)
        }
        await store.transaction(async () => {
          await registry.remove(wallet.id)
          if (replacement) {
            await registry.setDefault(replacement.id, "pay_invoice")
          }
        })
        return true
      }

      const removed = await removeCurrentRegistration()
      if (removed) {
        await refreshAfterCommittedWalletMutation()
      }
    },
    [refreshAfterCommittedWalletMutation, registry, store]
  )

  const setReceivingWallet = useCallback(
    async (walletId: string) => {
      const owner = ownerRef.current
      const signer = getAccountSigner()
      if (
        !owner ||
        !(await store.listVisible(owner)).some(
          (wallet) =>
            wallet.id === walletId && wallet.capabilities.includes("receive")
        )
      )
        throw new Error("Choose an available receiving wallet.")
      if (ownerRef.current !== owner)
        throw new Error("Your Nostr sign-in changed.")
      if (getAccountSigner() !== signer)
        throw new Error("Your Nostr sign-in changed.")
      await registry.setDefault(walletId, "receive")
      await refreshAfterCommittedWalletMutation()
    },
    [registry, store, refreshAfterCommittedWalletMutation]
  )

  const renameWallet = useCallback(
    async (walletId: string, label: string) => {
      const name = requireWalletLabel(label)
      const wallet = (await store.listVisible(ownerRef.current)).find(
        (w) => w.id === walletId
      )
      if (!wallet) throw new Error("Wallet is unavailable.")
      await store.rename(walletId, name)
      await refreshAfterCommittedWalletMutation()
    },
    [store, refreshAfterCommittedWalletMutation]
  )

  const connectedWallets = useMemo(
    () => wallets.filter((wallet) => wallet.kind === "connected"),
    [wallets]
  )

  return {
    wallets: loadedOwner === auth.accountPubkey ? wallets : [],
    connectedWallets:
      loadedOwner === auth.accountPubkey ? connectedWallets : [],
    runtime: loadedOwner === auth.accountPubkey ? runtime : {},
    nwcSnapshots,
    loading: loading || loadedOwner !== auth.accountPubkey,
    initializationError,
    renameWallet,
    connectNwc,
    refreshBalance,
    setDefaultPaymentWallet,
    setReceivingWallet,
    removeWallet,
    retryInitialization,
  }
}

/** Automatic balance reads belong to the visible Wallets route, not every consumer. */
export function useWalletBalanceUpdates(wallets: UseWalletsReturn): void {
  const controller = useRef(wallets)
  useLayoutEffect(() => {
    controller.current = wallets
  }, [wallets])
  const balanceWalletIds = wallets.wallets
    .filter((wallet) => wallet.providerId === "nwc")
    .map((wallet) => wallet.id)
    .join(",")
  const refreshBalance = wallets.refreshBalance
  const attemptedAt = useMemo(() => new Map<string, number>(), [refreshBalance])
  useEffect(() => {
    if (typeof document === "undefined") return
    const ids = balanceWalletIds ? balanceWalletIds.split(",") : []
    if (ids.length === 0) return
    const update = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine) return
      for (const id of ids) {
        if (!controller.current.wallets.some((wallet) => wallet.id === id))
          continue
        if (Date.now() - (attemptedAt.get(id) ?? 0) < 5_000) continue
        attemptedAt.set(id, Date.now())
        void refreshBalance(id).catch(() => {
          // Provider/runtime state carries the error; no sensitive diagnostics.
        })
      }
    }
    update()
    const interval = window.setInterval(update, 30_000)
    window.addEventListener("focus", update)
    window.addEventListener("online", update)
    document.addEventListener("visibilitychange", update)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener("focus", update)
      window.removeEventListener("online", update)
      document.removeEventListener("visibilitychange", update)
    }
  }, [balanceWalletIds, refreshBalance, attemptedAt])
}

function getNwcRuntimeState(snapshot: NwcSessionSnapshot): WalletRuntimeState {
  if (snapshot.status === "warming") {
    return { status: "connecting", balanceMsats: null, error: null }
  }
  if (snapshot.status === "unreachable" || snapshot.status === "unsupported") {
    return {
      status: "unavailable",
      balanceMsats: snapshot.balance.balanceMsats,
      error:
        snapshot.error ??
        (snapshot.status === "unsupported"
          ? "Connected Wallet cannot pay invoices."
          : "Connected Wallet is unreachable."),
    }
  }
  if (snapshot.status === "error") {
    return {
      status: "error",
      balanceMsats: snapshot.balance.balanceMsats,
      error: snapshot.error ?? "Connected Wallet error.",
    }
  }
  if (snapshot.status === "disconnected") {
    return {
      status: "unavailable",
      balanceMsats: null,
      error: "Connected Wallet is disconnected.",
    }
  }
  return {
    status: "ready",
    balanceMsats: snapshot.balance.balanceMsats,
    error: null,
  }
}

function requireWalletLabel(label: string): string {
  const normalized = label.trim()
  if (!normalized) {
    throw new Error("Enter a wallet label.")
  }
  if (normalized.length > 80)
    throw new Error("Use at most 80 characters for the wallet name.")
  return normalized
}

async function initializeWalletStorage(): Promise<void> {
  if (typeof window === "undefined") {
    return
  }
  await migrateLegacyNwcWallet({
    legacyStorage: window.localStorage,
    registry: getMarketWalletRegistry(),
    credentialStore: getMarketWalletStore(),
    fallbackNetwork: getWalletNetworkFromLightningConfig(
      config.lightningNetwork
    ),
  })
}
