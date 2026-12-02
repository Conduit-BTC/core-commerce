// Must stay the first import: it configures @conduit-markets/core before anything
// below calls it.
import "./env"
import { StrictMode } from "react"
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { RouterProvider, createRouter } from "@tanstack/react-router"
import {
  QueryClient,
  QueryClientProvider,
  useQueryClient,
} from "@tanstack/react-query"
import { ReactQueryDevtools } from "@tanstack/react-query-devtools"
import {
  deleteRetiredBrowserDatabases,
  AuthProvider,
  ConduitSessionProvider,
  pruneCommerceCaches,
  pruneExpiredGuestOrderData,
  resumePendingOrderRelayDeliveries,
  useAuth,
  useBtcUsdRate,
  useConduitSession,
  captureCheckoutIntentFragment,
  checkoutReferralSessionFence,
  pruneExpiredCheckoutShippingSession,
  pruneExpiredSessionGuestOrderSigningIdentities,
  ShopperPresetsProvider,
} from "@conduit-markets/core"
import {
  BrandProvider,
  DatabaseUpdateNotice,
  isProductLegalPath,
} from "@conduit-markets/ui"
import { initializeTheme } from "@conduit-markets/ui/theme"
import poppinsMediumUrl from "../../../packages/ui/src/assets/fonts/poppins-latin-500.woff2?url"
import poppinsRegularUrl from "../../../packages/ui/src/assets/fonts/poppins-latin-400.woff2?url"
import poppinsSemiBoldUrl from "../../../packages/ui/src/assets/fonts/poppins-latin-600.woff2?url"
import { brand } from "../shop.config"
import { routeTree } from "./routeTree.gen"
import "@conduit-markets/ui/styles/site.css"
import "./styles/index.css"

captureCheckoutIntentFragment()
initializeTheme(brand.theme)

const queryClient = new QueryClient()

const router = createRouter({ routeTree })
const SHOW_DEVTOOLS =
  import.meta.env.DEV && import.meta.env.VITE_DISABLE_DEVTOOLS !== "true"
const criticalMarketFontUrls = [
  poppinsRegularUrl,
  poppinsMediumUrl,
  poppinsSemiBoldUrl,
]
const isProductLegalEntry = isProductLegalPath(window.location.pathname)

function preloadCriticalMarketFonts() {
  for (const url of criticalMarketFontUrls) {
    if (document.head.querySelector(`link[href="${url}"]`)) continue

    const link = document.createElement("link")
    link.rel = "preload"
    link.as = "font"
    link.href = url
    link.type = "font/woff2"
    link.crossOrigin = "anonymous"
    document.head.appendChild(link)
  }
}

function MarketAuthQueryBoundary({ children }: { children: ReactNode }) {
  const session = useConduitSession()
  const {
    accountPubkey,
    authGeneration,
    signerReadiness,
    restorePendingPubkey,
  } = useAuth()
  const authPending =
    signerReadiness === "pending" || restorePendingPubkey !== null
  useLayoutEffect(() => {
    checkoutReferralSessionFence.synchronize({
      accountPubkey,
      authGeneration,
      pending: authPending,
    })
  }, [accountPubkey, authGeneration, authPending])
  const queryClient = useQueryClient()
  const identityRef = useRef<string | null>(null)
  const identity =
    session.mode === "signed_in" && session.pubkey
      ? `connected:${session.pubkey}`
      : "anonymous"

  useLayoutEffect(() => {
    const previous = identityRef.current
    identityRef.current = identity
    if (previous === null || previous === identity) return

    queryClient.removeQueries({
      predicate: (query) => {
        const root = query.queryKey[0]
        return (
          root === "progressive-products" ||
          root === "market-global-product-search" ||
          root === "market-perspective-follows" ||
          root === "visible-product-card-profiles"
        )
      },
    })
  }, [identity, queryClient])

  useEffect(() => {
    if (session.mode !== "signed_in" || !session.pubkey) return
    const buyerPubkey = session.pubkey
    let active = false
    const resume = () => {
      if (active) return
      active = true
      void resumePendingOrderRelayDeliveries(buyerPubkey, {
        shouldContinue: () =>
          identityRef.current === `connected:${buyerPubkey}`,
      }).finally(() => {
        active = false
      })
    }
    const resumeWhenVisible = () => {
      if (document.visibilityState === "visible") resume()
    }

    resume()
    const interval = window.setInterval(resumeWhenVisible, 60_000)
    window.addEventListener("online", resume)
    window.addEventListener("focus", resume)
    document.addEventListener("visibilitychange", resumeWhenVisible)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener("online", resume)
      window.removeEventListener("focus", resume)
      document.removeEventListener("visibilitychange", resumeWhenVisible)
    }
  }, [session.mode, session.pubkey])

  return <>{children}</>
}

function MarketPricingWarmup() {
  useBtcUsdRate()
  return null
}

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router
  }
}

function pruneGuestRecoveryState() {
  pruneExpiredSessionGuestOrderSigningIdentities()
  pruneExpiredCheckoutShippingSession()
  void pruneExpiredGuestOrderData().catch(() => {})
}

const root = createRoot(document.getElementById("root")!)

if (isProductLegalEntry) {
  root.render(
    <StrictMode>
      <BrandProvider brand={brand}>
        <RouterProvider router={router} />
        <DatabaseUpdateNotice />
      </BrandProvider>
    </StrictMode>
  )
} else {
  void deleteRetiredBrowserDatabases()
  void pruneCommerceCaches()
  pruneGuestRecoveryState()
  window.addEventListener("focus", pruneGuestRecoveryState)
  window.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") pruneGuestRecoveryState()
  })
  preloadCriticalMarketFonts()

  root.render(
    <StrictMode>
      <BrandProvider brand={brand}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider signerClientIcon="/pwa-192x192.png">
            <ConduitSessionProvider appId="market">
              <MarketAuthQueryBoundary>
                <ShopperPresetsProvider>
                  <MarketPricingWarmup />
                  <RouterProvider router={router} />
                </ShopperPresetsProvider>
              </MarketAuthQueryBoundary>
            </ConduitSessionProvider>
          </AuthProvider>
          {SHOW_DEVTOOLS && <ReactQueryDevtools />}
        </QueryClientProvider>
        <DatabaseUpdateNotice />
      </BrandProvider>
    </StrictMode>
  )
}
