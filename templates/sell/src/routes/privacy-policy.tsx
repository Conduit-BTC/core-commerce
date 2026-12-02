import { createFileRoute } from "@tanstack/react-router"
import { config } from "@conduit-markets/core"

// Placeholder: this store has not published its privacy policy. Before the
// store takes orders, the store owner replaces this page (this file,
// src/routes/privacy-policy.tsx) with the store's own privacy policy.
//
// The page is rendered without the seller app's header and providers (see
// isProductLegalPath in src/routes/__root.tsx and src/main.tsx), so links
// out of it are plain <a> elements that load the page afresh.
export const Route = createFileRoute("/privacy-policy")({
  component: PrivacyPolicyPlaceholder,
})

function PrivacyPolicyPlaceholder() {
  return (
    <main className="min-h-dvh bg-[var(--background)] px-4 py-12 text-[var(--text-primary)]">
      <article className="mx-auto max-w-2xl space-y-4">
        <h1 className="text-2xl font-semibold">Privacy policy</h1>
        <p className="text-[var(--text-secondary)]">
          {config.app.name} has not published its privacy policy yet.
        </p>
        <p className="text-sm text-[var(--text-muted)]">
          Store owner: replace this page with your own privacy policy. It is the
          file src/routes/privacy-policy.tsx.
        </p>
        <a href="/" className="text-[var(--link-text)] underline">
          Back to the seller app
        </a>
      </article>
    </main>
  )
}
