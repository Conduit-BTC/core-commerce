import { bytesToHex, hexToBytes } from "nostr-tools/utils"
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools"
import { v2 } from "nostr-tools/nip44"
import { GUEST_ORDER_SESSION_TTL_MS } from "../../protocol/checkout/guest-order-identity"
import { EVENT_KINDS } from "../../protocol/kernel/kinds"
import {
  clearSessionGuestOrderSigningIdentity,
  pruneExpiredGuestOrderSigners,
  pruneExpiredSessionGuestOrderSigningIdentities,
  readGuestOrderSignerRegistry,
  writeGuestOrderSignerRegistry,
} from "../../platform-web/storage/guest-order-identity-store"
import {
  getSessionStorage,
  type SessionStorageLike,
} from "../../platform-web/storage/browser-storage"
import type { NostrKeySigner } from "../ports/nostr-event-signer"

export interface GuestOrderSigningIdentity {
  kind: "guest_ephemeral"
  orderId: string
  merchantPubkey: string
  createdAt: number
  expiresAt: number
  pubkey: string
  signer: NostrKeySigner
}

/** Validate one captured capability; callers separately read the current tab registry. */
export function isCurrentGuestOrderSigningIdentity(
  identity: GuestOrderSigningIdentity | null | undefined,
  scope: { orderId: string; merchantPubkey: string; pubkey?: string },
  now = Date.now()
): identity is GuestOrderSigningIdentity {
  try {
    return Boolean(
      identity &&
      identity.kind === "guest_ephemeral" &&
      /^[0-9a-f]{64}$/.test(identity.pubkey) &&
      /^[0-9a-f]{64}$/.test(identity.merchantPubkey) &&
      identity.orderId.length > 0 &&
      identity.orderId === scope.orderId &&
      identity.merchantPubkey === scope.merchantPubkey &&
      (scope.pubkey === undefined || identity.pubkey === scope.pubkey) &&
      Number.isSafeInteger(now) &&
      Number.isSafeInteger(identity.createdAt) &&
      identity.createdAt > 0 &&
      identity.createdAt <= now &&
      Number.isSafeInteger(identity.expiresAt) &&
      identity.expiresAt === identity.createdAt + GUEST_ORDER_SESSION_TTL_MS &&
      now < identity.expiresAt &&
      identity.signer.pubkey === identity.pubkey
    )
  } catch {
    return false
  }
}

function createEphemeralOrderSigner(
  secret: Uint8Array,
  orderId: string,
  merchantPubkey: string,
  expiresAt: number
): NostrKeySigner {
  const pubkey = getPublicKey(secret)
  const assertActive = () => {
    if (Date.now() >= expiresAt) {
      throw new Error("Guest order session has expired.")
    }
  }
  return {
    get pubkey() {
      return pubkey
    },
    getPublicKey: async () => {
      assertActive()
      return pubkey
    },
    signEvent: async (event) => {
      assertActive()
      if (event.pubkey !== pubkey)
        throw new Error("Guest signer cannot sign outside its order scope.")
      if (event.kind === EVENT_KINDS.ORDER) {
        const eventOrderId = event.tags.find((tag) => tag[0] === "order")?.[1]
        const recipient = event.tags.find((tag) => tag[0] === "p")?.[1]
        const type = event.tags.find((tag) => tag[0] === "type")?.[1]
        if (
          eventOrderId !== orderId ||
          recipient !== merchantPubkey ||
          (type !== "order" && type !== "payment_proof")
        ) {
          throw new Error("Guest signer cannot sign outside its order scope.")
        }
      } else if (event.kind !== EVENT_KINDS.SEAL) {
        throw new Error("Guest signer can only sign private order envelopes.")
      }
      return finalizeEvent(event, secret)
    },
    encryptNip44: async (recipient, value) => {
      assertActive()
      return v2.encrypt(value, v2.utils.getConversationKey(secret, recipient))
    },
    decryptNip44: async () => {
      throw new Error("Guest order signer cannot decrypt inbound messages.")
    },
    decryptLegacy: async () => {
      throw new Error("Guest order signer cannot decrypt inbound messages.")
    },
  }
}

function createGuestOrderSigningIdentityFromPrivateSigner(
  secret: Uint8Array,
  orderId: string,
  merchantPubkey: string,
  createdAt: number
): GuestOrderSigningIdentity {
  const expiresAt = createdAt + GUEST_ORDER_SESSION_TTL_MS
  const signer = createEphemeralOrderSigner(
    secret,
    orderId,
    merchantPubkey,
    expiresAt
  )

  return {
    kind: "guest_ephemeral",
    orderId,
    merchantPubkey,
    createdAt,
    expiresAt,
    pubkey: signer.pubkey,
    signer,
  }
}

export function createGuestOrderSigningIdentity(
  orderId: string,
  merchantPubkey: string,
  generateSigner: () => Uint8Array = generateSecretKey
): GuestOrderSigningIdentity {
  return createGuestOrderSigningIdentityFromPrivateSigner(
    generateSigner(),
    orderId,
    merchantPubkey,
    Date.now()
  )
}

export function createSessionGuestOrderSigningIdentity(
  orderId: string,
  merchantPubkey: string,
  options: {
    storage?: SessionStorageLike | null
    nowMs?: number
    generateSigner?: () => Uint8Array
  } = {}
): GuestOrderSigningIdentity {
  const nowMs = options.nowMs ?? Date.now()
  const secret = options.generateSigner?.() ?? generateSecretKey()
  const identity = createGuestOrderSigningIdentityFromPrivateSigner(
    secret,
    orderId,
    merchantPubkey,
    nowMs
  )
  const registry = pruneExpiredGuestOrderSigners(
    readGuestOrderSignerRegistry(options.storage),
    nowMs
  )
  registry[orderId] = {
    pubkey: identity.pubkey,
    privateKey: bytesToHex(secret),
    merchantPubkey,
    createdAt: nowMs,
  }
  writeGuestOrderSignerRegistry(registry, options.storage)
  return identity
}

export function getSessionGuestOrderSigningIdentity(
  orderId: string,
  storage: SessionStorageLike | null = getSessionStorage(),
  nowMs = Date.now()
): GuestOrderSigningIdentity | null {
  pruneExpiredSessionGuestOrderSigningIdentities(storage, nowMs)
  const stored = readGuestOrderSignerRegistry(storage)[orderId]
  if (!stored?.merchantPubkey) return null
  try {
    const secret = hexToBytes(stored.privateKey)
    if (getPublicKey(secret) !== stored.pubkey) {
      clearSessionGuestOrderSigningIdentity(orderId, storage)
      return null
    }
    return createGuestOrderSigningIdentityFromPrivateSigner(
      secret,
      orderId,
      stored.merchantPubkey,
      stored.createdAt
    )
  } catch {
    clearSessionGuestOrderSigningIdentity(orderId, storage)
    return null
  }
}
