import { useWallets } from "./useWallets"
import { migrateAccountNwcConnection } from "../engine/wallet/wallet-migration"
import {
  getMarketWalletStore,
  getMarketWalletRegistry,
} from "../platform-web/storage-dexie/wallet-storage"
import { lookupAccountReceivingInvoice } from "../engine/wallet/wallet-receiving"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { getProfilePaymentAddress } from "../protocol/identity/profile-frontier"
import { config } from "../config"
import { getWalletNetworkFromLightningConfig } from "../engine/wallet"
import { getAccountSigner } from "../engine/account/session-signer"
import { clearProtectedReadAuthenticationSuppression } from "../engine/account/protected-read-authorization"
import { getMerchantConversationList } from "../engine/catalog/commerce"
import { nwcGetInfo, type NwcGetInfoResult } from "../wallets/nwc/nwc"
import { useAuth } from "./AuthContext"
import { useProfile } from "./useProfile"
import {
  describeMerchantPaymentRefusals,
  getMerchantNwcAddressStatus,
  getMerchantPaymentVerificationCandidates,
  type MerchantNwcAddressStatus,
  type MerchantPaymentRefusal,
} from "../protocol/orders/merchant-payment-verification"
import {
  acceptMerchantOrderForWalletPayment,
  publishMerchantWalletPaymentConfirmation,
  verifyMerchantPaymentCandidates,
} from "../engine/merchant/merchant-payment-verification"
import { useBtcUsdRate } from "./useBtcUsdRate"
import { loadMerchantInvoiceReceivingAuthority } from "../engine/merchant/merchant-invoice"
import { getNwcConnectionCacheKey } from "../engine/merchant/merchant-readiness"
import { getNwcUriStorageKey } from "../protocol/checkout/merchant-readiness"
import { useNwcConnection } from "./useNwcConnection"

type VerificationRunState = {
  status: "idle" | "checking" | "complete" | "error"
  checked: number
  verified: number
  message?: string
}

export interface MerchantPaymentAutomationState {
  connection: ReturnType<typeof useNwcConnection>["connection"]
  connectionError: string | null
  setUri: (uri: string) => void
  disconnect: () => void
  info: NwcGetInfoResult | null
  infoPending: boolean
  infoError: string | null
  addressStatus: MerchantNwcAddressStatus
  canLookupInvoices: boolean
  canCreateInvoices: boolean
  canVerifyPayments: boolean
  migrationFailed: boolean
  wallets: ReturnType<typeof useWallets>
  receivingWalletId: string | null
  run: VerificationRunState
  retry: () => void
}

function merchantConnectionKey(nwc: ReturnType<typeof useNwcConnection>) {
  return nwc.connection ? getNwcConnectionCacheKey(nwc.rawUri) : "none"
}

const MerchantPaymentAutomationContext =
  createContext<MerchantPaymentAutomationState | null>(null)

export function MerchantPaymentAutomationProvider({
  children,
}: {
  children: ReactNode
}) {
  const value = useMerchantPaymentAutomationState()
  return (
    <MerchantPaymentAutomationContext.Provider value={value}>
      {children}
    </MerchantPaymentAutomationContext.Provider>
  )
}

function useMerchantPaymentAutomationState(): MerchantPaymentAutomationState {
  const { pubkey, status, authGeneration } = useAuth()
  const authGenerationRef = useRef(authGeneration)
  useLayoutEffect(() => {
    authGenerationRef.current = authGeneration
  }, [authGeneration])
  const queryClient = useQueryClient()
  const authenticatedPubkey = status === "connected" ? pubkey : null
  const profileQuery = useProfile(pubkey, {
    accountPubkey: authenticatedPubkey,
    authenticatedPubkey,
    shouldContinue: () => authGenerationRef.current === authGeneration,
  })
  const nwc = useNwcConnection()
  // Device wallets remain usable without account payment authority.
  const wallets = useWallets()
  const receivingWallet =
    wallets.wallets.find(
      (wallet) =>
        wallet.network ===
          getWalletNetworkFromLightningConfig(config.lightningNetwork) &&
        wallet.capabilities.includes("receive") &&
        wallet.defaultIntents.includes("receive")
    ) ?? null

  const confirmedEvidenceRef = useRef(new Set<string>())
  const refusedEvidenceRef = useRef(new Map<string, MerchantPaymentRefusal>())
  // The seller's current rate, for the price check of fiat-priced lines.
  const pricingRate = useBtcUsdRate().data ?? null
  const pricingRateRef = useRef(pricingRate)
  useLayoutEffect(() => {
    pricingRateRef.current = pricingRate
  }, [pricingRate])
  const runningRef = useRef(false)
  const [run, setRun] = useState<VerificationRunState>({
    status: "idle",
    checked: 0,
    verified: 0,
  })
  const signerConnected = status === "connected" && !!pubkey
  const connectionKey = merchantConnectionKey(nwc)
  const migrationKey = `${authGeneration}:${pubkey}:${connectionKey}`
  const [failedMigrationKey, setFailedMigrationKey] = useState<string | null>(
    null
  )
  const migrationFailed = failedMigrationKey === migrationKey

  const migratedConnection = useRef<{ key: string; uri: string } | null>(null)
  const retireMigratedUri = nwc.retireMigratedUri
  useEffect(() => {
    if (!nwc.rawUri) migratedConnection.current = null
    if (
      status !== "connected" ||
      !pubkey ||
      !nwc.rawUri ||
      wallets.loading ||
      migrationFailed ||
      (migratedConnection.current?.key === migrationKey &&
        migratedConnection.current.uri === nwc.rawUri)
    )
      return
    const uri = nwc.rawUri
    const storageKey = getNwcUriStorageKey(pubkey)
    const signer = getAccountSigner()
    if (signer?.pubkey !== pubkey) return
    const shouldContinue = () =>
      authGenerationRef.current === authGeneration &&
      getAccountSigner() === signer &&
      !!storageKey &&
      localStorage.getItem(storageKey) === uri
    if (!shouldContinue()) return
    const attempt = { key: migrationKey, uri }
    migratedConnection.current = attempt
    void migrateAccountNwcConnection({
      uri,
      connect: (onRegistered) =>
        wallets.connectNwc(uri, undefined, { shouldContinue, onRegistered }),
      credentialStore: getMarketWalletStore(),
      registry: getMarketWalletRegistry(),
      shouldContinue,
      retireLegacy: () => retireMigratedUri(uri),
    }).catch(() => {
      if (migratedConnection.current !== attempt || !shouldContinue()) return
      // Keep the attempt marker until explicit retry: an already queued effect
      // can still hold the previous render's migrationFailed value.
      setFailedMigrationKey(migrationKey)
    })
  }, [
    pubkey,
    nwc.rawUri,
    retireMigratedUri,
    wallets,
    status,
    migrationKey,
    migrationFailed,
    authGeneration,
  ])

  const infoQuery = useQuery({
    queryKey: ["merchant-nwc-info", pubkey ?? "none", connectionKey],
    enabled: !!pubkey && !!nwc.connection,
    queryFn: () => nwcGetInfo(nwc.connection!, 10_000, "merchant"),
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: false,
  })
  const info = infoQuery.data ?? null
  const addressStatus = getMerchantNwcAddressStatus({
    profileLud16: getProfilePaymentAddress(profileQuery.profileContext),
    connectionLud16: nwc.connection?.lud16,
    walletLud16: info?.lud16,
  })
  const canCreateInvoices = info?.methods.includes("make_invoice") ?? false
  const canLookupInvoices = info?.methods.includes("lookup_invoice") ?? false
  const canVerifyPayments =
    signerConnected &&
    (canLookupInvoices ||
      Object.values(wallets.nwcSnapshots).some((snapshot) =>
        snapshot.info?.methods.includes("lookup_invoice")
      ))

  const conversationsQuery = useQuery({
    queryKey: ["merchant-payment-verification", pubkey ?? "none"],
    enabled: signerConnected && canVerifyPayments,
    queryFn: () => getMerchantConversationList({ principalPubkey: pubkey! }),
    refetchInterval: 30_000,
  })
  const candidates = useMemo(
    () =>
      getMerchantPaymentVerificationCandidates(
        conversationsQuery.data?.data ?? []
      ),
    [conversationsQuery.data]
  )
  const conversationsReadAt = conversationsQuery.dataUpdatedAt
  const conversationReadUnavailable =
    !!conversationsQuery.error ||
    (conversationsQuery.data?.meta.degraded === true &&
      conversationsQuery.data.data.length === 0)

  useEffect(() => {
    confirmedEvidenceRef.current = new Set<string>()
    refusedEvidenceRef.current = new Map()
    setRun({ status: "idle", checked: 0, verified: 0 })
  }, [pubkey, authGeneration])

  useEffect(() => {
    if (!conversationReadUnavailable || conversationsQuery.isFetching) return
    setRun({
      status: "error",
      checked: 0,
      verified: 0,
      message:
        "Protected order updates are unavailable. Retry before checking pending invoices.",
    })
  }, [conversationReadUnavailable, conversationsQuery.isFetching])

  const verifyCandidates = useCallback(async () => {
    const initiatingSigner = getAccountSigner()
    if (
      !initiatingSigner ||
      initiatingSigner.pubkey !== pubkey ||
      !pubkey ||
      !signerConnected ||
      !canVerifyPayments ||
      conversationReadUnavailable ||
      runningRef.current
    ) {
      return
    }
    runningRef.current = true
    setRun({ status: "checking", checked: 0, verified: 0 })
    let checked = 0
    let verified = 0
    let localHistoryUnavailable = 0
    let acceptedOrders = 0
    const confirmedEvidence = confirmedEvidenceRef.current
    const pricingRate = pricingRateRef.current

    const isCurrentAuthority = () =>
      authGenerationRef.current === authGeneration &&
      getAccountSigner() === initiatingSigner
    const assertCurrentAuthority = () => {
      if (!isCurrentAuthority())
        throw new Error("The connected account changed. Check payments again.")
    }

    try {
      const result = await verifyMerchantPaymentCandidates({
        merchantPubkey: pubkey,
        candidates,
        readAt: conversationsReadAt,
        confirmedEvidence,
        refusedEvidence: refusedEvidenceRef.current,
        // A refused order is tried again once the rate changes, not each pass.
        refusalInputs: JSON.stringify(pricingRate),
        lookupInvoice: async (candidate) => {
          assertCurrentAuthority()
          const receivingWallet = await loadMerchantInvoiceReceivingAuthority({
            merchantPubkey: pubkey,
            buyerPubkey: candidate.buyerPubkey,
            orderId: candidate.orderId,
            invoice: candidate.invoice,
            amountMsats: candidate.expectedAmountMsats,
          })
          assertCurrentAuthority()
          const result = await lookupAccountReceivingInvoice({
            owner: pubkey,
            invoice: candidate.invoice,
            receivingWallet: receivingWallet ?? undefined,
          })
          assertCurrentAuthority()
          return result
        },
        acceptOrder: async (candidate) => {
          assertCurrentAuthority()
          const refusal = await acceptMerchantOrderForWalletPayment({
            merchantPubkey: pubkey,
            authenticatedPubkey: signerConnected ? pubkey : null,
            shouldContinue: isCurrentAuthority,
            order: candidate.order,
            pricingRate,
          })
          assertCurrentAuthority()
          if (refusal === null) acceptedOrders += 1
          return refusal
        },
        publishConfirmation: async (candidate) => {
          assertCurrentAuthority()
          const delivery = await publishMerchantWalletPaymentConfirmation({
            merchantPubkey: pubkey,
            candidate,
            authenticatedPubkey: signerConnected ? pubkey : null,
            shouldContinue: isCurrentAuthority,
          })
          if (delivery.localHistory === "unavailable")
            localHistoryUnavailable += 1
        },
      })
      checked = result.checked
      verified = result.verified
      if (authGenerationRef.current !== authGeneration) return

      const allLookupsFailed = result.lookupFailures > 0 && result.checked === 0
      // A failed paid update no longer stops the others; it is shown as the
      // pass's error, as before, and is tried again on the next pass.
      const [publishError] = result.publishErrors
      const refusalMessage = describeMerchantPaymentRefusals(result.refused)
      setRun({
        status:
          allLookupsFailed || result.publishErrors.length > 0
            ? "error"
            : "complete",
        checked,
        verified,
        ...(allLookupsFailed
          ? { message: "The wallet could not check pending invoices." }
          : result.publishErrors.length > 0
            ? {
                message:
                  publishError instanceof Error
                    ? publishError.message
                    : "Automatic payment verification stopped.",
              }
            : localHistoryUnavailable > 0
              ? {
                  message:
                    "Paid updates were sent, but some could not be saved on this device. Do not send them again.",
                }
              : refusalMessage
                ? { message: refusalMessage }
                : {}),
      })
      // The Orders screen's saved acceptances (not the check's own read: a
      // paid update that keeps failing would loop).
      if (acceptedOrders > 0)
        void queryClient.invalidateQueries({
          queryKey: ["merchant-accepted-inventory", pubkey],
        })
      if (verified > 0) {
        try {
          await Promise.all([
            queryClient.invalidateQueries({
              queryKey: ["merchant-conversations-live", pubkey],
            }),
            queryClient.invalidateQueries({
              queryKey: ["merchant-dashboard-live", pubkey],
            }),
            queryClient.invalidateQueries({
              queryKey: ["merchant-payment-verification", pubkey],
            }),
          ])
        } catch {
          console.warn("Could not refresh accepted payment verification")
        }
      }
    } catch (error) {
      if (authGenerationRef.current !== authGeneration) return
      setRun({
        status: "error",
        checked,
        verified,
        message:
          error instanceof Error
            ? error.message
            : "Automatic payment verification stopped.",
      })
    } finally {
      runningRef.current = false
    }
  }, [
    authGeneration,
    canVerifyPayments,
    candidates,
    conversationReadUnavailable,
    conversationsReadAt,
    pubkey,
    queryClient,
    signerConnected,
  ])

  useEffect(() => {
    if (
      candidates.length === 0 ||
      conversationReadUnavailable ||
      !signerConnected ||
      !canVerifyPayments ||
      conversationsQuery.isFetching
    ) {
      return
    }
    void verifyCandidates()
  }, [
    canVerifyPayments,
    candidates,
    conversationReadUnavailable,
    connectionKey,
    conversationsQuery.isFetching,
    signerConnected,
    verifyCandidates,
  ])

  const retry = useCallback(() => {
    if (
      failedMigrationKey === migrationKey &&
      migratedConnection.current?.key === migrationKey
    )
      migratedConnection.current = null
    setFailedMigrationKey(null)
    refusedEvidenceRef.current = new Map()
    setRun({ status: "idle", checked: 0, verified: 0 })
    if (pubkey) clearProtectedReadAuthenticationSuppression(pubkey)
    void infoQuery.refetch()
    void conversationsQuery.refetch()
  }, [conversationsQuery, failedMigrationKey, infoQuery, migrationKey, pubkey])

  const value = useMemo<MerchantPaymentAutomationState>(
    () => ({
      connection: nwc.connection,
      connectionError: nwc.error,
      setUri: nwc.setUri,
      disconnect: nwc.disconnect,
      info,
      infoPending: infoQuery.isFetching,
      infoError:
        infoQuery.error instanceof Error ? infoQuery.error.message : null,
      addressStatus,
      canLookupInvoices,
      canCreateInvoices,
      canVerifyPayments,
      migrationFailed,
      wallets,
      receivingWalletId: receivingWallet?.id ?? null,
      run,
      retry,
    }),
    [
      addressStatus,
      canLookupInvoices,
      canCreateInvoices,
      canVerifyPayments,
      migrationFailed,
      info,
      infoQuery.error,
      infoQuery.isFetching,
      nwc.connection,
      nwc.disconnect,
      nwc.error,
      nwc.setUri,
      retry,
      run,
      receivingWallet?.id,
      wallets,
    ]
  )

  return value
}

export function useMerchantPaymentAutomation(): MerchantPaymentAutomationState {
  const value = useContext(MerchantPaymentAutomationContext)
  if (!value) {
    throw new Error(
      "useMerchantPaymentAutomation must be used inside MerchantPaymentAutomationProvider"
    )
  }
  return value
}
