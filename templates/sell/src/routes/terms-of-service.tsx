import { createFileRoute } from "@tanstack/react-router"
import { config } from "@conduit-markets/core"

// Placeholder: this store has not published its terms of service. Before the
// store takes orders, the store owner replaces this page (this file,
// src/routes/terms-of-service.tsx) with the store's own terms of service.
//
// The page is rendered without the seller app's header and providers (see
// isProductLegalPath in src/routes/__root.tsx and src/main.tsx), so links
// out of it are plain <a> elements that load the page afresh.
export const Route = createFileRoute("/terms-of-service")({
  component: TermsOfServicePlaceholder,
})

function TermsOfServicePlaceholder() {
  return (
    <main className="min-h-dvh bg-[var(--background)] px-4 py-12 text-[var(--text-primary)]">
      <article className="mx-auto max-w-2xl space-y-4">
        <h1 className="text-2xl font-semibold">Terms of service</h1>
        <p className="text-[var(--text-secondary)]">
          {config.app.name} has not published its terms of service yet.
        </p>
        <p className="text-sm text-[var(--text-muted)]">
          Store owner: replace this page with your own terms of service. It is
          the file src/routes/terms-of-service.tsx.
        </p>
        <a href="/" className="text-[var(--link-text)] underline">
          Back to the seller app
        </a>
      </article>
    </main>
  )
}
