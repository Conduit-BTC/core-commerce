/**
 * Shared fixture for tests of merchant order acceptance and inventory: the
 * real Dexie schema over in-memory IndexedDB for the inventory, stock
 * checkpoint, tombstone and inbox-key tables, signed product listings and
 * orders, and a merchant signer for protected reads and for signing. Real
 * signatures; no relay, no browser, no React.
 */
import { afterAll, beforeAll, beforeEach, spyOn } from "bun:test"
import { indexedDB, IDBKeyRange } from "fake-indexeddb"
import { finalizeEvent, getPublicKey } from "nostr-tools"
import {
  SessionSigner,
  activateAccountSigner,
  type NostrKeySigner,
  type OrderSchema,
  type ProductSchema,
  type SignedPublicNostrEvent,
} from "../../packages/core/src/internal"
import { db } from "../../packages/core/src/platform-web/storage-dexie/database"
import { ConduitDB } from "../../packages/core/src/db"
import {
  __resetProtectedReadSigner,
  installProtectedReadSigner,
} from "../../packages/core/src/engine/account/protected-read-authorization"

export const merchantKey = new Uint8Array(32).fill(41)
export const merchant = getPublicKey(merchantKey)
export const buyer = "b".repeat(64)

type SwappedTable =
  | "merchantInventoryProducts"
  | "merchantInventoryAcceptedOrders"
  | "localProductStockCheckpoints"
  | "productTombstones"
  | "commerceInboxKeys"
  | "productListingOutbox"
  | "localProductWriteIntents"
  | "productDeletionOutbox"
  | "localProductWriteFrontiers"
  | "products"
  | "localProductShippingOutbox"
  | "profiles"
  | "profileFrontiers"
  | "orderLifecycles"
  | "commerceInboxRecords"

/**
 * Swap the inventory, stock checkpoint, tombstone and inbox-key tables (plus
 * `extraTables`, and `db.transaction`) to a fresh in-memory database for the
 * calling test file, cleared before each test. Call once at top level.
 */
export function installMerchantInventoryTestDb(
  extraTables: readonly SwappedTable[] = []
): ConduitDB {
  const testDb = new ConduitDB(`merchant-acceptance-${crypto.randomUUID()}`, {
    indexedDB,
    IDBKeyRange,
  })

  const swappedTables = [
    "merchantInventoryProducts",
    "merchantInventoryAcceptedOrders",
    "localProductStockCheckpoints",
    "productTombstones",
    "commerceInboxKeys",
    ...extraTables,
  ] as const
  const originalTables = Object.fromEntries(
    swappedTables.map((name) => [name, db[name]])
  )
  let restoreTransaction: () => void

  beforeAll(async () => {
    await testDb.open()
    for (const name of swappedTables) {
      ;(db as unknown as Record<string, unknown>)[name] = testDb[name]
    }
    const transaction = spyOn(db, "transaction").mockImplementation(
      testDb.transaction.bind(testDb)
    )
    restoreTransaction = () => transaction.mockRestore()
  })

  afterAll(async () => {
    restoreTransaction()
    for (const name of swappedTables) {
      ;(db as unknown as Record<string, unknown>)[name] = originalTables[name]
    }
    __resetProtectedReadSigner()
    await testDb.delete()
  })

  beforeEach(async () => {
    await Promise.all(swappedTables.map((name) => testDb[name].clear()))
  })

  return testDb
}

/**
 * Sign, then drop the in-memory "already verified" marker nostr-tools leaves
 * on the object, so events look like ones that arrived from a relay or disk.
 */
export function plain(
  draft: Parameters<typeof finalizeEvent>[0],
  key: Uint8Array
): SignedPublicNostrEvent {
  return JSON.parse(JSON.stringify(finalizeEvent(draft, key)))
}

export const coordinate = (name: string, pubkey = merchant) =>
  `30402:${pubkey}:${name}`

export function listing(
  name: string,
  options: {
    stock?: number
    createdAt?: number
    key?: Uint8Array
    type?: string[]
    extraTags?: string[][]
    price?: string[]
  } = {}
): SignedPublicNostrEvent {
  return plain(
    {
      kind: 30402,
      created_at: options.createdAt ?? 1_700_000_000,
      content: "A product",
      tags: [
        ["d", name],
        ["title", name],
        options.price ?? ["price", "10", "SATS"],
        options.type ?? ["type", "simple", "digital"],
        ["image", "https://images.example/product.png"],
        ...(options.stock === undefined
          ? []
          : [["stock", String(options.stock)]]),
        ...(options.extraTags ?? []),
      ],
    },
    options.key ?? merchantKey
  )
}

export function order(
  id: string,
  items: Array<{ name: string; quantity: number }>,
  overrides: Partial<OrderSchema> = {}
): OrderSchema {
  return {
    id,
    merchantPubkey: merchant,
    buyerPubkey: buyer,
    items: items.map((item) => ({
      productId: coordinate(item.name),
      quantity: item.quantity,
      priceAtPurchase: 10,
      currency: "SATS",
      format: "digital" as const,
    })),
    subtotal: items.reduce((sum, item) => sum + item.quantity * 10, 0),
    currency: "SATS",
    createdAt: 1_700_000_100,
    ...overrides,
  }
}

export const observed = (event: SignedPublicNostrEvent) =>
  ({ signedProductEvent: event }) as unknown as ProductSchema

/** A NIP-07 style signer for `key` that signs and never encrypts or decrypts. */
export function merchantSigner(key = merchantKey): NostrKeySigner {
  const pubkey = getPublicKey(key)
  return {
    authMethod: "nip07",
    pubkey,
    getPublicKey: async () => pubkey,
    signEvent: async (event) => finalizeEvent(event, key),
    encryptNip44: async () => {
      throw new Error("Unexpected encryption")
    },
    decryptNip44: async () => {
      throw new Error("Unexpected decryption")
    },
    decryptLegacy: async () => {
      throw new Error("Unexpected decryption")
    },
  }
}

/** Install `merchantSigner(key)` for protected reads while `hasAuthority()` holds. */
export function signInMerchant(
  key = merchantKey,
  hasAuthority: () => boolean = () => true
): NostrKeySigner {
  const signer = merchantSigner(key)
  installProtectedReadSigner(signer, signer.pubkey, hasAuthority)
  return signer
}

/** Make `signer` the account signer, which signs the inventory revisions. */
export function activateMerchantSigner(signer: NostrKeySigner): SessionSigner {
  const sessionSigner = new SessionSigner(signer, {
    expectedPubkey: merchant,
    revision: "test-revision",
    authMethod: "nip07",
    getCapabilities: () => ({
      signEvent: true,
      nip44: false,
      nip04Decrypt: false,
    }),
    hasAuthority: () => true,
  })
  activateAccountSigner(sessionSigner)
  return sessionSigner
}
