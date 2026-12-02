/**
 * Known issues batch 10 (item 5): a saved paid confirmation
 * (`getPaidInvoiceConfirmationRumor` in engine/merchant/merchant-order-publish.ts)
 * asked for again with another delivery mode threw the catch-all "Saved paid
 * confirmation binding changed", the same message as a corrupted record.
 *
 * Decided from the code: the mode is not legitimate to change. It follows the
 * buyer's signed order (replyable buyer: buyer and merchant; guest: merchant
 * only), so it does not change for an order, and the saved send is bound to
 * the recipients it was first staged for. Putting the mode in the intent hash
 * would sign a second paid confirmation with a new timestamp. The request is
 * still refused, now with an error that says why; the same request in the same
 * mode still returns the one saved confirmation.
 *
 * Known issues batch 13 (item 3): every other refusal of a saved paid
 * confirmation was still that catch-all message. Each now says why: unreadable,
 * another account, different tags or contents (same order, invoice and
 * amount), and so on. What is refused is unchanged.
 *
 * Known issues batch 15 (item 4): the rule that a wallet confirmation must
 * carry evidence "merchant_wallet" had no test of its own.
 *
 * Owner decision D4 (2026-12-02): a difference in the seller app's own labels
 * alone no longer refuses the saved confirmation; it is sent as saved.
 *
 * The real inbox store on in-memory IndexedDB, with a signer holding a
 * throwaway key. Nothing is published.
 */
import { afterEach, expect, test } from "bun:test"
import { finalizeEvent, getPublicKey } from "nostr-tools"
import * as nip44 from "nostr-tools/nip44"
import { IDBKeyRange, indexedDB } from "fake-indexeddb"
import { config, configure } from "../packages/core/src/config"
import { ConduitDB } from "../packages/core/src/db"
import {
  getProtectedReadAuthorization,
  type NostrKeySigner,
} from "../packages/core/src/internal"
import { CommerceInboxStore } from "../packages/core/src/platform-web/storage-dexie/commerce-inbox-store"
import {
  installProtectedReadSigner,
  __resetProtectedReadSigner,
} from "../packages/core/src/engine/account/protected-read-authorization"
import { getPaidInvoiceConfirmationRumor } from "../packages/core/src/engine/merchant/merchant-order-publish"
import type { PublishMerchantOrderMessageInput } from "../packages/core/src/protocol/orders/merchant-order-delivery"

const secret = new Uint8Array(32).fill(45)
const merchant = getPublicKey(secret)
const databases: ConduitDB[] = []

afterEach(async () => {
  for (const database of databases.splice(0)) await database.delete()
  __resetProtectedReadSigner()
})

function openStore() {
  const key = (pubkey: string) => nip44.getConversationKey(secret, pubkey)
  const signer = {
    authMethod: "local",
    pubkey: merchant,
    getPublicKey: async () => merchant,
    signEvent: async (event) => finalizeEvent(event, secret),
    encryptNip44: async (pubkey, plaintext) =>
      nip44.encrypt(plaintext, key(pubkey)),
    decryptNip44: async (pubkey, ciphertext) =>
      nip44.decrypt(ciphertext, key(pubkey)),
    decryptLegacy: async () => {
      throw new Error("Unexpected legacy decryption")
    },
  } as NostrKeySigner
  installProtectedReadSigner(signer, merchant, () => true)
  const authorization = getProtectedReadAuthorization(merchant)
  if (!authorization) throw new Error("Fixture authority missing")
  const database = new ConduitDB(`paid-confirmation-${crypto.randomUUID()}`, {
    indexedDB,
    IDBKeyRange,
  })
  databases.push(database)
  return { store: new CommerceInboxStore(authorization, database), database }
}

const confirmation = (
  delivery: PublishMerchantOrderMessageInput["delivery"]
): PublishMerchantOrderMessageInput => ({
  merchantPubkey: merchant,
  buyerPubkey: "c".repeat(64),
  orderId: "order-1",
  type: "status_update",
  tags: [["status", "paid"]],
  payload: { status: "paid", evidence: "merchant_wallet" },
  paidInvoiceConfirmation: {
    invoice: "lnbc1000n1example",
    amountMsats: 100_000,
  },
  delivery,
})

test("the same paid confirmation asked for in another delivery mode is refused with the reason, and nothing new is saved", async () => {
  const { store, database } = openStore()
  const first = await getPaidInvoiceConfirmationRumor(
    confirmation("buyer_and_self"),
    store,
    () => {}
  )
  const again = await getPaidInvoiceConfirmationRumor(
    confirmation("buyer_and_self"),
    store,
    () => {}
  )
  expect(again.id).toBe(first.id)
  const saved = await database.commerceInboxDeliveries.toArray()

  const otherMode = await getPaidInvoiceConfirmationRumor(
    confirmation("self_only"),
    store,
    () => {}
  ).then(
    () => "returned",
    (error: Error) => error.message
  )

  // Was: "Saved paid confirmation binding changed".
  expect(otherMode).toBe(
    "This order's paid update is saved for the buyer and your own records, not your own records only, so it was not sent again."
  )
  expect(await database.commerceInboxDeliveries.toArray()).toEqual(saved)
})

const refusals: [
  string,
  (database: ConduitDB) => Promise<unknown>,
  PublishMerchantOrderMessageInput,
  string,
][] = [
  [
    "different tags",
    async () => undefined,
    {
      ...confirmation("buyer_and_self"),
      tags: [
        ["status", "paid"],
        ["note", "later"],
      ],
    },
    "has different tags from this update",
  ],
  [
    "different contents",
    async () => undefined,
    {
      ...confirmation("buyer_and_self"),
      payload: { status: "paid", evidence: "merchant_wallet", note: "later" },
    },
    "has different contents from this update",
  ],
  [
    "an unreadable record",
    (database) =>
      database.commerceInboxDeliveries.toCollection().modify((row) => {
        row.value = { ...row.value, nonce: new Uint8Array(12) }
      }),
    confirmation("buyer_and_self"),
    "could not be read",
  ],
  [
    "another account's record",
    (database) =>
      database.commerceInboxDeliveries.toCollection().modify((row) => {
        row.accountPubkey = "d".repeat(64)
      }),
    confirmation("buyer_and_self"),
    "belongs to another account",
  ],
]

test.each(refusals)(
  "a saved paid confirmation refused for %s says why",
  async (_name, change, input, reason) => {
    const { store, database } = openStore()
    await getPaidInvoiceConfirmationRumor(
      confirmation("buyer_and_self"),
      store,
      () => {}
    )
    await change(database)

    const refusal = await getPaidInvoiceConfirmationRumor(
      input,
      store,
      () => {}
    ).then(
      () => "returned",
      (error: Error) => error.message
    )

    // Was: "Saved paid confirmation binding changed" for every case.
    expect(refusal).toBe(
      `This order's saved paid update ${reason}, so it was not sent again.`
    )
  }
)

test("a wallet confirmation must carry evidence merchant_wallet: the merchant's own confirmation, no evidence or an unknown value is refused before anything is saved", async () => {
  const { store, database } = openStore()
  for (const evidence of [
    "merchant_confirmation",
    undefined,
    "payment_secret",
  ]) {
    const input = confirmation("buyer_and_self")
    const refusal = await getPaidInvoiceConfirmationRumor(
      {
        ...input,
        payload: {
          status: "paid",
          ...(evidence === undefined ? {} : { evidence }),
        },
      },
      store,
      () => {}
    ).then(
      () => "returned",
      (error: Error) => error.message
    )
    expect(refusal).toBe("Invalid paid invoice confirmation intent")
    expect(await database.commerceInboxDeliveries.count()).toBe(0)
  }

  const saved = await getPaidInvoiceConfirmationRumor(
    confirmation("buyer_and_self"),
    store,
    () => {}
  )
  expect(JSON.parse(saved.content).evidence).toBe("merchant_wallet")
  expect(await database.commerceInboxDeliveries.count()).toBe(1)
})

// Owner decision D4 (2026-12-02): a saved paid update is sent exactly as it
// was saved when the only difference is the seller app's own labels, its
// NIP-89 `client` tag (the store name, the app's handler address and relay
// hint). Was refused: "has different tags from this update".
test("a saved paid update whose app labels changed since is returned as saved, once, and a real tag difference is still refused", async () => {
  const original = { ...config }
  const labelled = (name: string, nip89MerchantPubkey: string | null) =>
    configure({
      ...original,
      app: { ...original.app, name },
      nip89MerchantPubkey,
    })
  try {
    labelled("Old Shop", "e".repeat(64))
    const { store, database } = openStore()
    const first = await getPaidInvoiceConfirmationRumor(
      confirmation("buyer_and_self"),
      store,
      () => {}
    )
    expect(first.tags.filter((tag) => tag[0] === "client")).toEqual([
      [
        "client",
        "Old Shop Merchant Portal",
        `31990:${"e".repeat(64)}:conduit-merchant`,
        original.nip89RelayHint!,
      ],
    ])
    const saved = await database.commerceInboxDeliveries.toArray()

    for (const [name, pubkey] of [
      ["New Shop", "e".repeat(64)],
      ["Old Shop", "f".repeat(64)],
      ["New Shop", null],
    ] as const) {
      labelled(name, pubkey)
      const again = await getPaidInvoiceConfirmationRumor(
        confirmation("buyer_and_self"),
        store,
        () => {}
      )
      // The saved message itself: same id, old labels, no new signature.
      expect(again).toEqual(first)
      expect(await database.commerceInboxDeliveries.toArray()).toEqual(saved)
    }

    const refusal = await getPaidInvoiceConfirmationRumor(
      {
        ...confirmation("buyer_and_self"),
        tags: [
          ["status", "paid"],
          ["note", "later"],
        ],
      },
      store,
      () => {}
    ).then(
      () => "returned",
      (error: Error) => error.message
    )
    expect(refusal).toBe(
      "This order's saved paid update has different tags from this update, so it was not sent again."
    )
  } finally {
    configure(original)
  }
})
