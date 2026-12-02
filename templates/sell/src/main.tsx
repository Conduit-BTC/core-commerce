// Must stay the first import: it configures @conduit-markets/core before anything
// below calls it.
import "./env"
import { StrictMode, useLayoutEffect } from "react"
import { createRoot } from "react-dom/client"
import { RouterProvider, createRouter } from "@tanstack/react-router"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { ReactQueryDevtools } from "@tanstack/react-query-devtools"
import {
  deleteRetiredBrowserDatabases,
  AuthProvider,
  ConduitSessionProvider,
  pruneShopperTrustSnapshots,
  useAuth,
  startProductDeletionDeliveryWorker,
  startProductListingDeliveryWorker,
} from "@conduit-markets/core"
import {
  BrandProvider,
  DatabaseUpdateNotice,
  isProductLegalPath,
} from "@conduit-markets/ui"
import { initializeTheme } from "@conduit-markets/ui/theme"
import { brand } from "../sell.config"
import { routeTree } from "./routeTree.gen"
import { isMerchantPublicAboutPath } from "./lib/publicRoutes"
import "@conduit-markets/ui/styles/site.css"
import "./styles/index.css"

initializeTheme(brand.theme)

const queryClient = new QueryClient()

const router = createRouter({ routeTree })
const SHOW_DEVTOOLS =
  import.meta.env.DEV && import.meta.env.VITE_DISABLE_DEVTOOLS !== "true"
const isPublicEntry =
  isProductLegalPath(window.location.pathname) ||
  isMerchantPublicAboutPath(window.location.pathname)

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router
  }
}

function ProductDeliveryWorkers(): null {
  const { pubkey, status } = useAuth()
  const authenticatedPubkey = status === "connected" ? pubkey : null

  useLayoutEffect(() => {
    const stopListingWorker =
      startProductListingDeliveryWorker(authenticatedPubkey)
    const stopDeletionWorker =
      startProductDeletionDeliveryWorker(authenticatedPubkey)
    return () => {
      stopListingWorker()
      stopDeletionWorker()
    }
  }, [authenticatedPubkey])
  return null
}

const root = createRoot(document.getElementById("root")!)

if (isPublicEntry) {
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
  void pruneShopperTrustSnapshots()

  root.render(
    <StrictMode>
      <BrandProvider brand={brand}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider signerClientIcon="/merchant-icon-192.png">
            <ProductDeliveryWorkers />
            <ConduitSessionProvider appId="merchant" allowGuest={false}>
              <RouterProvider router={router} />
            </ConduitSessionProvider>
          </AuthProvider>
          {SHOW_DEVTOOLS && <ReactQueryDevtools />}
        </QueryClientProvider>
        <DatabaseUpdateNotice />
      </BrandProvider>
    </StrictMode>
  )
}
