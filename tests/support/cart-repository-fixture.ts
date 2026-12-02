/**
 * The real cart repository over the real Dexie schema on in-memory IndexedDB,
 * with a minimal window (localStorage, resume listeners) so it takes its
 * persistent path. `openTab()` loads a new copy of the repository module, as
 * a page load or another tab does; the stored cart and localStorage stay.
 */
import { spyOn } from "bun:test"
import { indexedDB, IDBKeyRange } from "fake-indexeddb"
import { db } from "../../packages/core/src/platform-web/storage-dexie/database"
import { ConduitDB } from "../../packages/core/src/db"
import {
  CART_RECORD_ID,
  CART_RECORD_VERSION,
  type CartLine,
} from "../../packages/core/src/protocol/cart/cart-repository-rules"
import type * as CartRepository from "../../packages/core/src/platform-web/storage-dexie/shopping-cart-repository"

const repositoryPath =
  "../../packages/core/src/platform-web/storage-dexie/shopping-cart-repository.ts"
const globals = globalThis as Record<string, unknown>

export function cartRepositoryFixture() {
  const testDb = new ConduitDB(`cart-fixture-${crypto.randomUUID()}`, {
    indexedDB,
    IDBKeyRange,
  })
  const originalTable = db.shoppingCarts
  const storage = new Map<string, string>()
  const put = testDb.shoppingCarts.put.bind(testDb.shoppingCarts)
  let restoreTransaction = () => {}

  return {
    testDb,
    storage,
    async install() {
      await testDb.open()
      ;(db as unknown as Record<string, unknown>).shoppingCarts =
        testDb.shoppingCarts
      const transaction = spyOn(db, "transaction").mockImplementation(
        testDb.transaction.bind(testDb)
      )
      restoreTransaction = () => transaction.mockRestore()
      globals.window = {
        localStorage: {
          getItem: (key: string) => storage.get(key) ?? null,
          setItem: (key: string, value: string) => storage.set(key, value),
          removeItem: (key: string) => storage.delete(key),
        },
        addEventListener() {},
      }
      globals.document = { addEventListener() {}, visibilityState: "visible" }
    },
    async uninstall() {
      delete globals.window
      delete globals.document
      restoreTransaction()
      ;(db as unknown as Record<string, unknown>).shoppingCarts = originalTable
      await testDb.delete()
    },
    /** Replace the stored cart, as before any tab opened it. */
    async seed(lines: CartLine[], nextSequence = 10) {
      storage.clear()
      await put({
        id: CART_RECORD_ID,
        version: CART_RECORD_VERSION,
        revision: 1,
        nextSequence,
        lines,
        migratedAt: 1,
        updatedAt: 1,
      })
    },
    async stored() {
      return testDb.shoppingCarts.get(CART_RECORD_ID)
    },
    /** Every cart write fails until `storageWorks()`. */
    storageFails() {
      ;(testDb.shoppingCarts as { put: unknown }).put = () =>
        Promise.reject(new Error("The disk is full"))
    },
    storageWorks() {
      ;(testDb.shoppingCarts as { put: unknown }).put = put
    },
    /** A page load: a new copy of the repository, loaded from storage. */
    async openTab(): Promise<typeof CartRepository> {
      const path: string = `${repositoryPath}?tab=${crypto.randomUUID()}`
      const repository = (await import(path)) as typeof CartRepository
      await repository.mutateCartWithFactory(() => () => false)
      return repository
    },
  }
}
