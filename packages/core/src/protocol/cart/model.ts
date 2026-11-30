// Cart types. Types only; db/ stores the record shapes declared here.

/**
 * App-owned durable cart payload.
 *
 * Core owns only the IndexedDB transaction boundary. Market validates and
 * interprets the opaque lines so cart persistence cannot make Core depend on
 * an app package.
 */
export interface StoredShoppingCart {
  id: string
  version: number
  revision: number
  nextSequence: number
  lines: unknown[]
  /**
   * Readable rows that repeated an earlier line's id or product when a write
   * happened, kept byte for byte but never read as cart lines again.
   */
  setAside?: unknown[]
  /** The bought-batch removals already applied (their ids, most recent last). */
  appliedRemovals?: string[]
  migratedAt: number
  updatedAt: number
}
