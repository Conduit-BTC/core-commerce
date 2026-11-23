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
  migratedAt: number
  updatedAt: number
}
