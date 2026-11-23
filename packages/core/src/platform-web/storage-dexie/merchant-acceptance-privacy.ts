import { sha256 } from "@noble/hashes/sha2.js"
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js"
import { db, type ConduitDB } from "./database"
import type { MerchantInventoryAcceptedOrder } from "../../protocol/orders"
import {
  CommerceInboxStore,
  type InboxCipher,
} from "../../legacy/commerce-inbox-store"
import { getProtectedReadAuthorization } from "../../engine/account/protected-read-authorization"

const FORMAT = "device-encrypted-v1" as const

const encodeMerchantPrivateCipher = (cipher: InboxCipher) => ({
  nonce: bytesToHex(cipher.nonce),
  bytes: bytesToHex(new Uint8Array(cipher.bytes)),
})
const decodeMerchantPrivateCipher = (cipher: {
  nonce: string
  bytes: string
}): InboxCipher => ({
  nonce: hexToBytes(cipher.nonce),
  bytes: Uint8Array.from(hexToBytes(cipher.bytes)).buffer,
})

/** Domain-separated exact-byte bindings; private terms never become DB indexes. */
export function merchantAcceptanceBinding(
  domain: string,
  value: string
): string {
  return `sha256:${bytesToHex(
    sha256(
      new TextEncoder().encode(
        JSON.stringify(["merchant-inventory-acceptance-v1", domain, value])
      )
    )
  )}`
}

export function merchantAcceptanceStore(
  merchantPubkey: string,
  database: ConduitDB = db
): CommerceInboxStore {
  const authorization = getProtectedReadAuthorization(merchantPubkey)
  if (!authorization)
    throw new Error(
      "Reconnect the merchant account before opening accepted order evidence."
    )
  return new CommerceInboxStore(authorization, database)
}

function evidenceKey(orderId: string): string {
  return `merchant-inventory-acceptance:${orderId}`
}

export async function sealMerchantAcceptanceEvidence(
  store: CommerceInboxStore,
  orderId: string,
  evidence: string
) {
  const cipher = await store.seal(evidence, evidenceKey(orderId))
  return {
    evidenceFormat: FORMAT,
    evidenceBinding: merchantAcceptanceBinding("evidence", evidence),
    evidence: JSON.stringify(encodeMerchantPrivateCipher(cipher)),
  }
}

/** Open the retained original bytes, fenced by both account and order identity. */
export async function openMerchantAcceptanceEvidence(
  accepted: MerchantInventoryAcceptedOrder,
  store = merchantAcceptanceStore(accepted.merchantPubkey)
): Promise<string> {
  store.assertCurrent()
  if (store.principal !== accepted.merchantPubkey)
    throw new Error("Accepted order belongs to another account.")
  if (accepted.evidenceFormat !== FORMAT)
    throw new Error("Accepted order evidence needs privacy migration.")
  const cipher = JSON.parse(accepted.evidence) as {
    nonce: string
    bytes: string
  }
  const evidence = await store.open<string>(
    decodeMerchantPrivateCipher(cipher),
    evidenceKey(accepted.orderId)
  )
  if (
    merchantAcceptanceBinding("evidence", evidence) !== accepted.evidenceBinding
  )
    throw new Error("Accepted order evidence binding is invalid.")
  return evidence
}

/**
 * Resumable account-owned repair for preview records. Never rewrites a stock
 * decision, deletes an acceptance, or needs a signer prompt. Cipher creation is
 * outside Dexie's transaction; compare-and-replace fences concurrent repairs.
 */
export async function protectMerchantAcceptanceHistory(
  store: CommerceInboxStore
): Promise<void> {
  store.assertCurrent()
  const database = store.database
  const rows = await database.merchantInventoryAcceptedOrders
    .where("merchantPubkey")
    .equals(store.principal)
    .toArray()
  for (const original of rows) {
    store.assertCurrent()
    if (original.evidenceFormat === FORMAT) continue
    const sealed = await protectMerchantAcceptanceRecord(store, original)
    await database.transaction(
      "rw",
      database.merchantInventoryAcceptedOrders,
      async () => {
        store.assertCurrent()
        const current = await database.merchantInventoryAcceptedOrders.get(
          original.orderId
        )
        if (!current)
          throw new Error("Accepted order changed during privacy migration.")
        if (JSON.stringify(current) !== JSON.stringify(original))
          throw new Error(
            "Accepted order changed during privacy migration. Retry the original order."
          )
        await database.merchantInventoryAcceptedOrders.put(sealed)
        store.assertCurrent()
      }
    )
  }
  store.assertCurrent()
}

/** Prepare before an inventory transaction; never run WebCrypto in an idle transaction. */
export async function protectMerchantAcceptanceRecord(
  store: CommerceInboxStore,
  original: MerchantInventoryAcceptedOrder
): Promise<MerchantInventoryAcceptedOrder> {
  if (original.merchantPubkey !== store.principal)
    throw new Error("Accepted order belongs to another account.")
  store.assertCurrent()
  if (original.evidenceFormat === FORMAT) return original
  return {
    ...original,
    identityBinding: merchantAcceptanceBinding(
      "identity",
      original.identityBinding
    ),
    termsBinding: merchantAcceptanceBinding("terms", original.termsBinding),
    ...(await sealMerchantAcceptanceEvidence(
      store,
      original.orderId,
      original.evidence
    )),
  }
}
