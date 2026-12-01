import { useCallback, useEffect, useMemo, useState } from "react"
import { liveQuery } from "dexie"
import { useAuth } from "./AuthContext"
import {
  getCommerceInbox,
  readRetainedCommerceInbox,
  type CommerceInboxSnapshot,
  type CommerceInbox,
} from "../engine/messaging/commerce-inbox"
import { projectCommerceInbox } from "../engine/catalog/commerce"
import {
  deriveProtectedReadPresentationState,
  holdProtectedReadStateWhileOpening,
  isCommerceInboxFirstReadRunning,
  type ProtectedReadPresentationState,
} from "../engine/runtime/protected-read-state"

/**
 * Own browser wakeups and subscription cleanup independently of React renders.
 * A background read that completes reports `recovered`, so an earlier failure
 * stops showing; a partial one does not. When the tab is shown again the
 * inbox opens again, once, what a signer failure left unopened
 * (`CommerceInbox.recoverDecode`, which never asks a signer that declined).
 */
export function observeInbox(
  owner: CommerceInbox,
  sync: boolean,
  changed: (snapshot: CommerceInboxSnapshot) => void,
  failed: (error: unknown) => void,
  recovered: () => void
): () => void {
  let active = true
  const paint = () => {
    if (active) changed(owner.getSnapshot())
  }
  const unsubscribe = owner.subscribe(paint)
  const refresh = () => {
    void owner.syncRecent().then(
      (snapshot) => {
        if (active && snapshot.diagnostics.coverage === "complete") recovered()
      },
      (error: unknown) => {
        if (active) failed(error)
      }
    )
  }
  void owner.initialize().then(
    () => {
      paint()
      if (sync) refresh()
    },
    (error: unknown) => {
      if (active) failed(error)
    }
  )
  const timer = sync ? setInterval(refresh, 30_000) : undefined
  const resume = () => {
    if (sync && document.visibilityState !== "hidden") refresh()
  }
  const shown = () => {
    if (document.visibilityState === "visible")
      void owner.recoverDecode().catch(() => {})
  }
  window.addEventListener("online", resume)
  window.addEventListener("focus", resume)
  // The document's visibilitychange event bubbles to the window.
  window.addEventListener("visibilitychange", shown)
  return () => {
    active = false
    unsubscribe()
    if (timer !== undefined) clearInterval(timer)
    window.removeEventListener("online", resume)
    window.removeEventListener("focus", resume)
    window.removeEventListener("visibilitychange", shown)
  }
}

/** Incremental account-fenced view shared by Messages, Orders and recovery. */
export function useCommerceInbox(
  principal: string | null | undefined,
  enabled = true,
  sync = true
) {
  const { accountPubkey, authGeneration, isAccountIdentityCurrent } = useAuth()
  let owner: CommerceInbox | null = null
  let authorityError: unknown = null
  try {
    owner = principal && enabled ? getCommerceInbox(principal) : null
  } catch (error) {
    authorityError = error
  }
  const cacheScope = useMemo(
    () =>
      !owner && principal && accountPubkey === principal
        ? { principal, authGeneration }
        : null,
    [owner, principal, accountPubkey, authGeneration]
  )
  const [cached, setCached] = useState<{
    scope: NonNullable<typeof cacheScope>
    snapshot: CommerceInboxSnapshot | null
    error: unknown
    updatedAt: number
  } | null>(null)
  useEffect(() => {
    if (!cacheScope) return
    let active = true
    const isCurrent = () =>
      active && isAccountIdentityCurrent(cacheScope.principal)
    const subscription = liveQuery(() =>
      readRetainedCommerceInbox(cacheScope.principal, isCurrent)
    ).subscribe({
      next: (snapshot) => {
        if (isCurrent())
          setCached({
            scope: cacheScope,
            snapshot,
            error: null,
            updatedAt: Date.now(),
          })
      },
      error: (error: unknown) => {
        if (isCurrent())
          setCached({
            scope: cacheScope,
            snapshot: null,
            error,
            updatedAt: Date.now(),
          })
      },
    })
    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [cacheScope, isAccountIdentityCurrent])
  const [view, setView] = useState<{
    owner: CommerceInbox
    snapshot: CommerceInboxSnapshot
    updatedAt: number
  } | null>(null)
  const [failure, setFailure] = useState<{
    owner: CommerceInbox
    error: unknown
  } | null>(null)
  useEffect(() => {
    if (!owner) return
    return observeInbox(
      owner,
      sync,
      (snapshot) => setView({ owner, snapshot, updatedAt: Date.now() }),
      (error) => setFailure({ owner, error }),
      () => setFailure(null)
    )
  }, [owner, sync])
  const run = useCallback(
    async (
      action: "syncRecent" | "refreshRecent" | "loadOlder" | "retryDecode"
    ) => {
      if (!owner) return
      try {
        await owner[action]()
        setFailure(null)
      } catch (error) {
        setFailure({ owner, error })
        throw error
      }
    },
    [owner]
  )
  const syncRecent = useCallback(() => run("syncRecent"), [run])
  const refetch = useCallback(() => run("refreshRecent"), [run])
  const loadOlder = useCallback(() => run("loadOlder"), [run])
  const retry = useCallback(() => run("retryDecode"), [run])
  /**
   * A read notice's Retry: reads again and, when the notice counts messages
   * that could not be opened (`reopen`), opens them again as "Retry opening"
   * does. The press is the go-ahead to ask a signer that declined again.
   */
  const retryRead = useCallback(
    async (reopen: boolean) => {
      await Promise.all([run("refreshRecent"), reopen && run("retryDecode")])
    },
    [run]
  )
  const retained =
    cacheScope &&
    cached?.scope === cacheScope &&
    isAccountIdentityCurrent(cacheScope.principal)
      ? cached
      : null
  const snapshot =
    owner && view && view.owner === owner
      ? view.snapshot
      : (retained?.snapshot ?? null)
  const projected = useMemo(
    () =>
      snapshot && principal ? projectCommerceInbox(snapshot, principal) : null,
    [snapshot, principal]
  )
  const common = {
    refetch,
    error:
      authorityError ??
      (owner && failure?.owner === owner
        ? failure.error
        : (retained?.error ?? null)),
    isRefetching: !!snapshot?.pending,
    isFetching: !!snapshot?.pending,
    isPaused: false,
    isLoading: enabled && !snapshot,
    isPending: enabled && !snapshot,
    dataUpdatedAt: owner ? (view?.updatedAt ?? 0) : (retained?.updatedAt ?? 0),
  }
  return {
    snapshot,
    syncRecent,
    loadOlder: owner ? loadOlder : undefined,
    retry: owner ? retry : undefined,
    retryRead,
    attach: owner?.attach.bind(owner),
    retrySends: owner ? () => owner.retrySends() : undefined,
    reply: owner?.reply.bind(owner),
    associate: owner?.associate.bind(owner),
    buyer: { ...common, data: projected?.buyer },
    merchant: { ...common, data: projected?.merchant },
    direct: { ...common, data: projected?.direct },
  }
}

/**
 * The Orders pages' read state for one inbox view (buyer or seller). While the
 * session's first read runs, or the inbox opens messages it just received
 * (right after checkout, the copies of what this tab just sent), nothing is
 * missing yet: pending, or the state from before the opening. A failed read
 * shows at once (2026-11-25 paid-run finding).
 */
export function useInboxOrdersReadState({
  principal,
  signerConnected,
  snapshot,
  visibleCount,
  isPending,
  error,
  meta,
}: {
  principal: string | null
  signerConnected: boolean
  snapshot: CommerceInboxSnapshot | null
  visibleCount: number
  isPending: boolean
  error: unknown
  meta: Parameters<typeof deriveProtectedReadPresentationState>[0]["meta"]
}): ProtectedReadPresentationState {
  const current = deriveProtectedReadPresentationState({
    visibleCount,
    pending: signerConnected && isPending,
    firstReadRunning:
      signerConnected && isCommerceInboxFirstReadRunning(snapshot),
    error,
    meta,
  })
  const opening = signerConnected && !!snapshot?.pending && !error
  const [settled, setSettled] = useState<{
    principal: string | null
    state: ProtectedReadPresentationState
  } | null>(null)
  useEffect(() => {
    if (!opening) setSettled({ principal, state: current })
  }, [principal, current, opening])
  return holdProtectedReadStateWhileOpening({
    opening,
    settled: settled?.principal === principal ? settled.state : null,
    current,
  })
}
