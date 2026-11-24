// Browser databases left behind by older builds.
//
// The schema restarted at version 1 under the name "conduit-commerce" on
// 2026-11-23. Builds before that used the database "conduit", which can still
// hold wallet connections, orders and messages. The owner ruled the same day
// that it is deleted on first load if present. Only exact names listed here
// are touched: "conduit-commerce" and the local key store "conduit-local-key"
// never are.
export const RETIRED_DATABASE_NAMES: readonly string[] = ["conduit"]

function deleteDatabase(factory: IDBFactory, name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = factory.deleteDatabase(name)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
    // A tab still running an older build may hold the database open; the
    // request then waits ("blocked") and completes once that tab closes it.
  })
}

/**
 * Delete each retired database that exists in this browser. Returns the names
 * deleted. Where the browser cannot list its databases, each retired name is
 * deleted anyway (deleting a database that does not exist does nothing).
 * Never throws: a failure is left for the next load.
 */
export async function deleteRetiredBrowserDatabases(
  factory: IDBFactory | undefined = typeof indexedDB === "undefined"
    ? undefined
    : indexedDB
): Promise<string[]> {
  if (!factory) return []
  let existing: Set<string> | null = null
  try {
    if (typeof factory.databases === "function") {
      existing = new Set(
        (await factory.databases()).map((database) => database.name ?? "")
      )
    }
  } catch {
    existing = null
  }
  const deleted: string[] = []
  for (const name of RETIRED_DATABASE_NAMES) {
    if (existing && !existing.has(name)) continue
    try {
      await deleteDatabase(factory, name)
      deleted.push(name)
    } catch {
      // Left for the next load.
    }
  }
  return deleted
}
