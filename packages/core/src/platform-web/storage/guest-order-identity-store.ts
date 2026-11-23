import { GUEST_ORDER_SESSION_TTL_MS } from "../../protocol/checkout/guest-order-identity"

const GUEST_ORDER_SIGNER_STORAGE_KEY = "conduit:guest-order-signers:v1"

type StoredGuestOrderSigner = {
  pubkey: string
  privateKey: string
  merchantPubkey: string
  createdAt: number
}

type GuestOrderSignerRegistry = Record<string, StoredGuestOrderSigner>

export type SessionStorageLike = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem"
>

let inMemoryGuestOrderSignerRegistry: GuestOrderSignerRegistry = {}

function isStoredGuestOrderSigner(
  value: unknown
): value is StoredGuestOrderSigner {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const stored = value as Partial<StoredGuestOrderSigner>
  return (
    typeof stored.pubkey === "string" &&
    stored.pubkey.length > 0 &&
    typeof stored.privateKey === "string" &&
    stored.privateKey.length > 0 &&
    typeof stored.merchantPubkey === "string" &&
    stored.merchantPubkey.length > 0 &&
    Number.isFinite(stored.createdAt) &&
    (stored.createdAt ?? 0) > 0
  )
}

export function getSessionStorage(): SessionStorageLike | null {
  if (typeof window === "undefined") return null
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

export function readGuestOrderSignerRegistry(
  storage: SessionStorageLike | null = getSessionStorage()
): GuestOrderSignerRegistry {
  if (!storage) return { ...inMemoryGuestOrderSignerRegistry }
  try {
    const raw = storage.getItem(GUEST_ORDER_SIGNER_STORAGE_KEY)
    if (!raw) return { ...inMemoryGuestOrderSignerRegistry }
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      storage.removeItem(GUEST_ORDER_SIGNER_STORAGE_KEY)
      return { ...inMemoryGuestOrderSignerRegistry }
    }
    const entries = Object.entries(parsed)
    const persisted = Object.fromEntries(
      entries.filter(([, value]) => isStoredGuestOrderSigner(value))
    ) as GuestOrderSignerRegistry
    if (Object.keys(persisted).length !== entries.length) {
      if (Object.keys(persisted).length === 0) {
        storage.removeItem(GUEST_ORDER_SIGNER_STORAGE_KEY)
      } else {
        storage.setItem(
          GUEST_ORDER_SIGNER_STORAGE_KEY,
          JSON.stringify(persisted)
        )
      }
    }
    return { ...inMemoryGuestOrderSignerRegistry, ...persisted }
  } catch {
    return { ...inMemoryGuestOrderSignerRegistry }
  }
}

export function writeGuestOrderSignerRegistry(
  registry: GuestOrderSignerRegistry,
  storage: SessionStorageLike | null = getSessionStorage()
): void {
  inMemoryGuestOrderSignerRegistry = { ...registry }
  if (!storage) return
  try {
    storage.setItem(GUEST_ORDER_SIGNER_STORAGE_KEY, JSON.stringify(registry))
  } catch {
    // Guest keys stay in memory for the active flow if session storage is unavailable.
  }
}

export function pruneExpiredGuestOrderSigners(
  registry: GuestOrderSignerRegistry,
  nowMs: number
): GuestOrderSignerRegistry {
  return Object.fromEntries(
    Object.entries(registry).filter(([, stored]) => {
      return (
        Number.isFinite(stored.createdAt) &&
        stored.createdAt > 0 &&
        stored.createdAt <= nowMs &&
        nowMs - stored.createdAt < GUEST_ORDER_SESSION_TTL_MS
      )
    })
  )
}

export function pruneExpiredSessionGuestOrderSigningIdentities(
  storage: SessionStorageLike | null = getSessionStorage(),
  nowMs = Date.now()
): number {
  const registry = readGuestOrderSignerRegistry(storage)
  const pruned = pruneExpiredGuestOrderSigners(registry, nowMs)
  const removed = Object.keys(registry).length - Object.keys(pruned).length
  if (removed === 0) return 0

  if (Object.keys(pruned).length === 0) {
    inMemoryGuestOrderSignerRegistry = {}
    try {
      storage?.removeItem(GUEST_ORDER_SIGNER_STORAGE_KEY)
    } catch {
      // ignore
    }
  } else {
    writeGuestOrderSignerRegistry(pruned, storage)
  }
  return removed
}

/** Only opaque order locators leave the same-tab guest signer registry. */
export function listSessionGuestOrderIds(
  storage: SessionStorageLike | null = getSessionStorage(),
  nowMs = Date.now()
): string[] {
  pruneExpiredSessionGuestOrderSigningIdentities(storage, nowMs)
  return Object.keys(readGuestOrderSignerRegistry(storage))
}

export function clearSessionGuestOrderSigningIdentity(
  orderId: string,
  storage: SessionStorageLike | null = getSessionStorage()
): void {
  const registry = readGuestOrderSignerRegistry(storage)
  if (!registry[orderId]) return
  delete registry[orderId]
  inMemoryGuestOrderSignerRegistry = { ...registry }
  if (Object.keys(registry).length === 0) {
    try {
      storage?.removeItem(GUEST_ORDER_SIGNER_STORAGE_KEY)
    } catch {
      // ignore
    }
    return
  }
  writeGuestOrderSignerRegistry(registry, storage)
}
