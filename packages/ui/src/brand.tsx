// The store's brand in the component kit: the values the shared components
// show that differ from one store to another (links to outside services,
// theme names, loading lines). The kit names no company: every value has a
// neutral default (NEUTRAL_UI_BRAND), and an app supplies its own with
// <BrandProvider> (the templates read theirs from shop.config.ts /
// sell.config.ts). The store's name is not here: the components read it from
// core's configuration (`config.app.name`, the `app.name` store setting).
import { createContext, useContext, type ReactNode } from "react"
import { DEFAULT_THEME_BRAND, type ThemeBrand } from "./theme/definitions"

/** A wallet app the payment panels can open with a ready invoice. */
export type ExternalWalletLink = "cash-app"

/** The links shown about the public media server a seller's upload falls back to. */
export interface MediaFallbackLinks {
  /** The service's name, e.g. "example.com". */
  name: string
  /** The service's home page. */
  homeUrl: string
  /** The page about the upload service itself. */
  serviceUrl: string
  /** Paid plans for more uploads; null: none offered. */
  plansUrl: string | null
  termsUrl: string
  privacyUrl: string
}

export interface UiBrand {
  /**
   * Where sign-in sends someone who has no Nostr key yet ("Need a Secret
   * Key?"). null: no such link.
   */
  onboardingUrl: string | null
  /**
   * Wallet apps offered as a one-tap link next to "Open Lightning wallet"
   * when paying an invoice or a tip. Empty: none.
   */
  externalWalletLinks: readonly ExternalWalletLink[]
  /**
   * Lines shown one at a time, in a shuffled order, while checkout checks a
   * payment. Empty: one plain line.
   */
  checkoutLoadingLines: readonly string[]
  /** The theme's storage key and names. */
  theme: ThemeBrand
  /**
   * Links about the public media server a seller's image upload uses when
   * they have configured none. null: the server's address is shown without
   * links.
   */
  mediaFallbackLinks: MediaFallbackLinks | null
}

export const NEUTRAL_UI_BRAND: UiBrand = {
  onboardingUrl: null,
  externalWalletLinks: [],
  checkoutLoadingLines: [],
  theme: DEFAULT_THEME_BRAND,
  mediaFallbackLinks: null,
}

const BrandContext = createContext<UiBrand>(NEUTRAL_UI_BRAND)

/** Supplies the app's brand to the components below it. */
export function BrandProvider({
  brand,
  children,
}: {
  brand: UiBrand
  children: ReactNode
}) {
  return <BrandContext.Provider value={brand}>{children}</BrandContext.Provider>
}

/** The brand of the nearest BrandProvider, or NEUTRAL_UI_BRAND outside one. */
export function useBrand(): UiBrand {
  return useContext(BrandContext)
}

/**
 * The brand's media-provider links, only when they describe `fallbackServer`
 * (the server uploads go to): an operator may point uploads at another
 * Blossom server, whose terms the brand's links don't cover.
 */
export function getMediaFallbackLinksFor(
  links: UiBrand["mediaFallbackLinks"],
  fallbackServer: string | null
): UiBrand["mediaFallbackLinks"] {
  if (!links || !fallbackServer) return null
  try {
    return new URL(links.serviceUrl).origin === new URL(fallbackServer).origin
      ? links
      : null
  } catch {
    return null
  }
}
