import { useSyncExternalStore } from "react"
import { Button } from "./Button"
import { StatePanel } from "./StatePanel"

// Set on <html> by @conduit-markets/core (platform-web/storage-dexie/database.ts)
// when another tab changes the browser database's schema version.
const CONNECTION_ATTRIBUTE = "data-database-connection"

function readConnectionState(): string | null {
  return document.documentElement.getAttribute(CONNECTION_ATTRIBUTE)
}

function subscribeToConnectionState(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: [CONNECTION_ATTRIBUTE],
  })
  return () => observer.disconnect()
}

/**
 * Shown when another tab opened a newer version of this page: this tab has
 * closed its database and must reload. Also shown while this tab's update
 * waits for an older tab to close.
 */
export function DatabaseUpdateNotice() {
  const state = useSyncExternalStore(
    subscribeToConnectionState,
    readConnectionState,
    () => null
  )
  if (state !== "replaced" && state !== "blocked") return null
  return (
    <aside
      role="alert"
      className="fixed inset-x-4 bottom-4 z-[80] mx-auto max-w-lg rounded-[var(--radius-md)] border border-warning/35 bg-[var(--surface-dialog)] p-4 text-[var(--text-primary)] shadow-[var(--shadow-dialog)] sm:bottom-6"
    >
      {state === "replaced" ? (
        <StatePanel
          tone="error"
          title="Page updated"
          description="This page was updated in another tab. Reload to keep going."
          action={
            <Button
              type="button"
              size="sm"
              onClick={() => window.location.reload()}
            >
              Reload
            </Button>
          }
        />
      ) : (
        <StatePanel
          tone="pending"
          title="Waiting for another tab"
          description="Another tab still has the older version of this page open. Close or reload that tab to keep going."
        />
      )}
    </aside>
  )
}
