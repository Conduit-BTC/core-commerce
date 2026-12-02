// The paths of the two legal pages, and the check the apps use to render them
// without the product shell. The pages themselves are the app's own
// (src/routes/privacy-policy.tsx, src/routes/terms-of-service.tsx).
export const PRODUCT_PRIVACY_PATH = "/privacy-policy" as const
export const PRODUCT_TERMS_PATH = "/terms-of-service" as const

const PRODUCT_LEGAL_PATHS = new Set<string>([
  PRODUCT_PRIVACY_PATH,
  PRODUCT_TERMS_PATH,
])

export function isProductLegalPath(pathname: string): boolean {
  // TanStack Router's default `trailingSlash: "never"` treats trailing-slash
  // variants as the same route. Match that behavior before app startup so a
  // direct legal load cannot boot product providers while the router still
  // renders a legal document.
  const routerPathname =
    pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname
  return PRODUCT_LEGAL_PATHS.has(routerPathname)
}
