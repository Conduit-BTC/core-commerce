// A checkout link opened in Market: the staged intent read once, its
// products prepared from current signed listings, the purchase installed in
// the cart (or a conflict with the buyer's own purchase for that merchant),
// the referral bound or cleared, and the navigation to checkout.
//
// The checkout route calls this hook with the router's navigate; tests call
// `useCheckoutIntentImportWith` with the session, cart and product read.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { bindCheckoutReferral } from "../engine/shop/checkout-referral"
import { prepareCheckoutIntent } from "../engine/shop/checkout-intent-import"
import {
  clearStagedCheckoutIntent,
  getStagedCheckoutIntent,
} from "../platform-web/storage/checkout-intent-stage-store"
import { checkoutReferralSessionFence } from "../platform-web/storage/checkout-referral-session-store"
import { clearCheckoutReferral } from "../platform-web/storage/checkout-referral-store"
import { getCartRepositorySnapshot } from "../platform-web/storage-dexie/shopping-cart-repository"
import type {
  CheckoutImportError,
  CheckoutImportPreparation,
} from "../protocol/checkout/checkout-intent-import"
import { pubkeyToNpub } from "../protocol/kernel/format"
import { useAuth } from "./AuthContext"
import {
  useConduitSession,
  type ConduitSessionContextValue,
} from "./ConduitSessionContext"
import { useCart } from "./useCart"

/** The router's navigate, as the link import calls it to open checkout. */
type CheckoutIntentNavigate = (options: {
  to: "/checkout"
  search: { merchant: string; purchase: string }
  replace: true
}) => Promise<void>

type CheckoutIntentGateState =
  | { status: "idle" }
  | { status: "loading" }
  | {
      status: "error"
      error:
        | CheckoutImportError
        | "invalid_intent"
        | "unsupported_version"
        | "cart_changed"
        | "navigation_failed"
        | "session_changed"
        | "storage_unavailable"
    }
  | {
      status: "conflict"
      prepared: Extract<CheckoutImportPreparation, { status: "ready" }>
      authGeneration: number
    }

/** The cart's revision now, not the one rendered. */
const latestCartRevision = () => getCartRepositorySnapshot().revision

export function useCheckoutIntentImport(navigate: CheckoutIntentNavigate) {
  const { authGeneration, signerReadiness, restorePendingPubkey } = useAuth()
  const { hydrated, installCheckoutIntentPurchase } = useCart()
  return useCheckoutIntentImportWith({
    navigate,
    cart: { hydrated, installCheckoutIntentPurchase, latestCartRevision },
    session: useConduitSession(),
    authGeneration,
    authPending: signerReadiness === "pending" || restorePendingPubkey !== null,
  })
}

/** What the link import reads; `useCheckoutIntentImport` passes the app's. */
export interface CheckoutIntentImportInput {
  navigate: CheckoutIntentNavigate
  cart: Pick<
    ReturnType<typeof useCart>,
    "hydrated" | "installCheckoutIntentPurchase"
  > & { latestCartRevision: () => number }
  session: Pick<ConduitSessionContextValue, "mode" | "pubkey">
  authGeneration: number
  /** The signer or a restored session is still settling. */
  authPending: boolean
  /** Reads the linked products from relays by default. */
  prepare?: typeof prepareCheckoutIntent
}

export function useCheckoutIntentImportWith(input: CheckoutIntentImportInput) {
  const { navigate, session, authGeneration, authPending } = input
  const { hydrated, installCheckoutIntentPurchase, latestCartRevision } =
    input.cart
  const prepare = input.prepare ?? prepareCheckoutIntent
  const [stage, setStage] = useState(getStagedCheckoutIntent)
  const [state, setState] = useState<CheckoutIntentGateState>(
    stage ? { status: "loading" } : { status: "idle" }
  )
  const started = useRef<string | null>(null)
  const stageAuthGeneration = useRef<number | null>(null)
  const authGenerationRef = useRef(authGeneration)
  useLayoutEffect(() => {
    authGenerationRef.current = authGeneration
  }, [authGeneration])

  const finish = useCallback(
    async (merchantPubkey: string, purchaseId: string) => {
      const sessionScope = checkoutReferralSessionFence.getScope(
        session.pubkey ?? null,
        authGenerationRef.current
      )
      if (stage?.result.status === "valid" && sessionScope)
        bindCheckoutReferral(
          stage.result.intent,
          merchantPubkey,
          purchaseId,
          sessionScope,
          stage.createdAt
        )
      else clearCheckoutReferral()
      try {
        await navigate({
          to: "/checkout",
          search: {
            merchant: pubkeyToNpub(merchantPubkey),
            purchase: purchaseId,
          },
          replace: true,
        })

        clearStagedCheckoutIntent()
        setStage(null)
        setState({ status: "idle" })
      } catch {
        clearCheckoutReferral()
        setState({ status: "error", error: "navigation_failed" })
      }
    },
    [navigate, stage, session.pubkey]
  )

  const attempt = useCallback(async () => {
    if (!stage || !hydrated || authPending) return
    if (
      getStagedCheckoutIntent()?.id !== stage.id ||
      (stageAuthGeneration.current !== null &&
        stageAuthGeneration.current !== authGenerationRef.current)
    ) {
      clearStagedCheckoutIntent()
      clearCheckoutReferral()
      setState({ status: "error", error: "session_changed" })
      return
    }
    stageAuthGeneration.current = authGenerationRef.current
    if (stage.result.status === "invalid") {
      setState({ status: "error", error: stage.result.error })
      return
    }
    setState({ status: "loading" })
    const expectedRevision = latestCartRevision()
    const startedAuthGeneration = authGenerationRef.current
    const shouldContinue = () =>
      authGenerationRef.current === startedAuthGeneration &&
      getStagedCheckoutIntent()?.id === stage.id
    const prepared = await prepare(stage.result.intent, {
      authenticatedPubkey: session.mode === "signed_in" ? session.pubkey : null,
      shouldContinue,
    })
    if (!shouldContinue()) {
      clearStagedCheckoutIntent()
      clearCheckoutReferral()
      setState({ status: "error", error: "session_changed" })
      return
    }
    if (prepared.status === "error") {
      setState({ status: "error", error: prepared.error })
      return
    }

    if (!shouldContinue()) return
    const result = await installCheckoutIntentPurchase(
      prepared.items,
      expectedRevision,
      false
    )
    if (!shouldContinue()) {
      clearStagedCheckoutIntent()
      clearCheckoutReferral()
      setState({ status: "error", error: "session_changed" })
      return
    }
    if (result.status === "cart_conflict") {
      setState({
        status: "conflict",
        prepared,
        authGeneration: startedAuthGeneration,
      })
    } else if (result.status === "revision_conflict")
      setState({ status: "error", error: "cart_changed" })
    else if (result.status === "storage_unavailable")
      setState({ status: "error", error: "storage_unavailable" })
    else if (result.status === "invalid_purchase")
      setState({ status: "error", error: "incompatible_checkout" })
    else if ("purchaseId" in result)
      await finish(prepared.merchantPubkey, result.purchaseId)
  }, [
    stage,
    hydrated,
    authPending,
    installCheckoutIntentPurchase,
    latestCartRevision,
    prepare,
    session.mode,
    session.pubkey,
    finish,
  ])

  useEffect(() => {
    if (!stage || !hydrated || authPending || started.current === stage.id)
      return
    started.current = stage.id
    void attempt()
  }, [stage, hydrated, authPending, attempt])

  const retry = useCallback(() => {
    void attempt()
  }, [attempt])
  const keepCart = useCallback(() => {
    clearStagedCheckoutIntent()
    clearCheckoutReferral()
    setStage(null)
    setState({ status: "idle" })
  }, [])
  const useLinkedItems = useCallback(async () => {
    if (state.status !== "conflict" || !stage) return
    const startedAuthGeneration = authGenerationRef.current
    if (
      getStagedCheckoutIntent()?.id !== stage.id ||
      state.authGeneration !== startedAuthGeneration
    ) {
      clearStagedCheckoutIntent()
      clearCheckoutReferral()
      setState({ status: "error", error: "session_changed" })
      return
    }
    setState({ status: "loading" })
    const result = await installCheckoutIntentPurchase(
      state.prepared.items,
      latestCartRevision(),
      true
    )
    if (
      authGenerationRef.current !== startedAuthGeneration ||
      getStagedCheckoutIntent()?.id !== stage.id
    ) {
      clearStagedCheckoutIntent()
      clearCheckoutReferral()
      setState({ status: "error", error: "session_changed" })
      return
    }
    if (result.status === "revision_conflict")
      setState({ status: "error", error: "cart_changed" })
    else if (result.status === "storage_unavailable")
      setState({ status: "error", error: "storage_unavailable" })
    else if (result.status === "invalid_purchase")
      setState({ status: "error", error: "incompatible_checkout" })
    else if (result.status === "cart_conflict")
      setState({ status: "error", error: "cart_changed" })
    else if ("purchaseId" in result)
      await finish(state.prepared.merchantPubkey, result.purchaseId)
  }, [state, stage, installCheckoutIntentPurchase, latestCartRevision, finish])

  return { state, retry, keepCart, useLinkedItems }
}
