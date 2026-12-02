/**
 * Characterisation tests: merchant order acceptance and inventory.
 *
 * These pin what the code does today, ahead of the restructure (map step 0d).
 * They describe current behaviour; they do not judge it. Where a behaviour
 * looks surprising the test name says so and the assertion still records the
 * present result, so that a later change is a visible, deliberate one.
 *
 * Storage is the real Dexie schema over in-memory IndexedDB. Signatures are
 * real. No relay, no browser, no React.
 */
import { beforeEach, describe, expect, it, spyOn } from "bun:test"
import { getPublicKey } from "nostr-tools"
import {
  SessionSigner,
  acceptMerchantInventoryOrder,
  acceptMerchantOrder,
  admitPublicEvent,
  commitMerchantInventoryStockEdit,
  getMerchantInventoryAcceptedOrder,
  getMerchantInventoryProduct,
  initializeMerchantInventoryProduct,
  matchesMerchantOrderAcceptance,
  orderSchema,
  parseProductEvent,
  readMerchantAcceptedOrder,
  readMerchantInventoryAvailability,
  recoverMerchantInventoryProduct,
  resumeMerchantInventoryPublication,
  resumeMerchantOrderAcceptancePublication,
  retireAccountSigner,
  suggestOrderInvoiceAmountSats,
  type MerchantInventoryOrderItem,
  type OrderSchema,
  type SignedPublicNostrEvent,
} from "../src/internal"
import { __resetProtectedReadSigner } from "../src/engine/account/protected-read-authorization"
import { merchantOrderAcceptanceBindings } from "../src/protocol/orders/merchant-order-acceptance-bindings"
import { merchantAcceptanceBinding } from "../src/protocol/orders/merchant-order-acceptance-binding"
import {
  merchantAcceptanceStore,
  openMerchantAcceptanceEvidence,
} from "../src/platform-web/storage-dexie/merchant-acceptance-privacy"
import {
  activateMerchantSigner,
  buyer,
  coordinate,
  installMerchantInventoryTestDb,
  listing,
  merchant,
  merchantKey,
  observed,
  order,
  plain,
  signInMerchant,
} from "../../../tests/support/merchant-inventory-fixture"

const testDb = installMerchantInventoryTestDb()
/** The seller's price checks at the default store settings. */
const POLICY = { underpaymentTolerancePercent: 10, rateMaxAgeMs: 300_000 }

const otherKey = new Uint8Array(32).fill(42)
const otherMerchant = getPublicKey(otherKey)

const sha = (character: string) => `sha256:${character.repeat(64)}`

function inventoryItem(
  name: string,
  quantity: number,
  event: SignedPublicNostrEvent
): MerchantInventoryOrderItem {
  return {
    productCoordinate: coordinate(name),
    method: "ordinary",
    quantity,
    admission: {
      kind: "validated-ordinary-product",
      productEventId: event.id,
      productTermsEventId: event.id,
    },
  }
}

async function seed(name: string, stock?: number) {
  const event = listing(name, { stock })
  await initializeMerchantInventoryProduct({
    db: testDb,
    productCoordinate: coordinate(name),
    merchantPubkey: merchant,
    stock,
    signedProductEvent: event,
  })
  return event
}

describe("merchant inventory: initializing a product", () => {
  it("stores the signed event as both source and current revision, at revision 0", async () => {
    const event = listing("widget", { stock: 5 })
    const created = await initializeMerchantInventoryProduct({
      db: testDb,
      productCoordinate: coordinate("widget"),
      merchantPubkey: merchant,
      stock: 5,
      signedProductEvent: event,
    })
    expect(created).toEqual({
      coordinate: coordinate("widget"),
      merchantPubkey: merchant,
      stock: 5,
      revision: 0,
      sourceProductEvent: event,
      signedProductEvent: event,
      publicationJobs: [],
    })
    expect(
      await getMerchantInventoryProduct(testDb, coordinate("widget"))
    ).toEqual(created)
  })

  it("is insert-only: a second call returns the committed row and ignores the new event", async () => {
    const first = await seed("widget", 5)
    const newer = listing("widget", { stock: 9, createdAt: 1_700_000_500 })
    const result = await initializeMerchantInventoryProduct({
      db: testDb,
      productCoordinate: coordinate("widget"),
      merchantPubkey: merchant,
      stock: 9,
      signedProductEvent: newer,
    })
    expect(result.stock).toBe(5)
    expect(result.signedProductEvent.id).toBe(first.id)
  })

  it("requires the stock argument to equal the event's single stock tag", async () => {
    const init = (stock: number | undefined, event: SignedPublicNostrEvent) =>
      initializeMerchantInventoryProduct({
        db: testDb,
        productCoordinate: coordinate("widget"),
        merchantPubkey: merchant,
        stock,
        signedProductEvent: event,
      })
    await expect(init(4, listing("widget", { stock: 5 }))).rejects.toThrow(
      "Committed stock must match the exact signed product"
    )
    await expect(
      init(undefined, listing("widget", { stock: 5 }))
    ).rejects.toThrow("Committed stock must match the exact signed product")
    await expect(init(5, listing("widget"))).rejects.toThrow(
      "Committed stock must match the exact signed product"
    )
    await expect(init(-1, listing("widget"))).rejects.toThrow("Invalid stock")
    await expect(init(1.5, listing("widget"))).rejects.toThrow("Invalid stock")
  })

  it("rejects another merchant's event, a different d tag, and variable products", async () => {
    await expect(
      initializeMerchantInventoryProduct({
        db: testDb,
        productCoordinate: coordinate("widget"),
        merchantPubkey: merchant,
        signedProductEvent: listing("widget", { key: otherKey }),
      })
    ).rejects.toThrow("Product source does not match the merchant coordinate")
    await expect(
      initializeMerchantInventoryProduct({
        db: testDb,
        productCoordinate: coordinate("widget"),
        merchantPubkey: merchant,
        signedProductEvent: listing("gadget"),
      })
    ).rejects.toThrow("Product source does not match the merchant coordinate")
    await expect(
      initializeMerchantInventoryProduct({
        db: testDb,
        productCoordinate: coordinate("widget"),
        merchantPubkey: merchant,
        signedProductEvent: listing("widget", {
          type: ["type", "variable", "digital"],
        }),
      })
    ).rejects.toThrow("Only sellable products have inventory")
  })

  it("an untracked product (no stock tag) has undefined stock, not zero", async () => {
    await seed("untracked")
    const availability = await readMerchantInventoryAvailability(
      testDb,
      coordinate("untracked")
    )
    expect(availability.ordinaryAvailable).toBeUndefined()
    expect(availability.product.stock).toBeUndefined()
    await expect(
      readMerchantInventoryAvailability(testDb, coordinate("missing"))
    ).rejects.toThrow("Product inventory is not initialized")
  })
})

describe("merchant inventory: accepting an order (acceptMerchantInventoryOrder)", () => {
  const accept = (
    orderId: string,
    items: MerchantInventoryOrderItem[],
    overrides: Partial<Parameters<typeof acceptMerchantInventoryOrder>[0]> = {}
  ) =>
    acceptMerchantInventoryOrder({
      db: testDb,
      orderId,
      merchantPubkey: merchant,
      identityBinding: "identity-1",
      termsBinding: "terms-1",
      evidence: "evidence-1",
      items,
      acceptedAt: 1_700_000_200_000,
      ...overrides,
    })

  it("debits stock exactly once and records the decision with the remaining stock", async () => {
    const event = await seed("widget", 5)
    const result = await accept("order-1", [inventoryItem("widget", 2, event)])

    expect(result).toEqual({
      replayed: false,
      order: {
        orderId: "order-1",
        merchantPubkey: merchant,
        identityBinding: "identity-1",
        termsBinding: "terms-1",
        evidence: "evidence-1",
        items: [
          {
            productCoordinate: coordinate("widget"),
            method: "ordinary",
            quantity: 2,
            remainingStock: 3,
          },
        ],
        acceptedAt: 1_700_000_200_000,
      },
    })
    const product = await getMerchantInventoryProduct(
      testDb,
      coordinate("widget")
    )
    expect(product?.stock).toBe(3)
    expect(product?.revision).toBe(1)
    expect(product?.signedProductEvent.id).toBe(event.id)
    expect(product?.publicationJobs).toEqual([
      {
        id: `order-1:product:${coordinate("widget")}`,
        revision: 1,
        createdAt: 1_700_000_200_000,
        state: "awaiting_signature",
        productStock: 3,
      },
    ])
    expect(
      await getMerchantInventoryAcceptedOrder(testDb, merchant, "order-1")
    ).toEqual(result.order)
  })

  it("replaying the same order is reported as a replay and does not debit again", async () => {
    const event = await seed("widget", 5)
    const first = await accept("order-1", [inventoryItem("widget", 2, event)])
    const second = await accept(
      "order-1",
      [inventoryItem("widget", 2, event)],
      {
        acceptedAt: 1_700_000_999_000,
      }
    )

    expect(second.replayed).toBe(true)
    expect(second.order).toEqual(first.order)
    const product = await getMerchantInventoryProduct(
      testDb,
      coordinate("widget")
    )
    expect(product?.stock).toBe(3)
    expect(product?.revision).toBe(1)
    expect(product?.publicationJobs).toHaveLength(1)
    expect(await testDb.merchantInventoryAcceptedOrders.count()).toBe(1)
  })

  it("two concurrent acceptances of the same order debit once", async () => {
    const event = await seed("widget", 5)
    const results = await Promise.all([
      accept("order-1", [inventoryItem("widget", 2, event)]),
      accept("order-1", [inventoryItem("widget", 2, event)]),
    ])
    expect(results.map((result) => result.replayed).sort()).toEqual([
      false,
      true,
    ])
    expect(
      (await getMerchantInventoryProduct(testDb, coordinate("widget")))?.stock
    ).toBe(3)
  })

  it("a replay with different identity, terms, evidence or items throws instead of replaying", async () => {
    const event = await seed("widget", 5)
    await accept("order-1", [inventoryItem("widget", 2, event)])
    const conflict = "Order ID is bound to different identity or terms"

    await expect(
      accept("order-1", [inventoryItem("widget", 2, event)], {
        identityBinding: "identity-2",
      })
    ).rejects.toThrow(conflict)
    await expect(
      accept("order-1", [inventoryItem("widget", 2, event)], {
        termsBinding: "terms-2",
      })
    ).rejects.toThrow(conflict)
    await expect(
      accept("order-1", [inventoryItem("widget", 2, event)], {
        evidence: "evidence-2",
      })
    ).rejects.toThrow(conflict)
    await expect(
      accept("order-1", [inventoryItem("widget", 3, event)])
    ).rejects.toThrow(conflict)
    await expect(
      accept("order-1", [inventoryItem("widget", 2, event)], {
        merchantPubkey: otherMerchant,
      })
    ).rejects.toThrow(conflict)
    expect(
      (await getMerchantInventoryProduct(testDb, coordinate("widget")))?.stock
    ).toBe(3)
  })

  it("refuses when stock is insufficient and writes nothing", async () => {
    const event = await seed("widget", 1)
    await expect(
      accept("order-1", [inventoryItem("widget", 2, event)])
    ).rejects.toThrow("Insufficient ordinary stock")

    const product = await getMerchantInventoryProduct(
      testDb,
      coordinate("widget")
    )
    expect(product?.stock).toBe(1)
    expect(product?.revision).toBe(0)
    expect(product?.publicationJobs).toEqual([])
    expect(await testDb.merchantInventoryAcceptedOrders.count()).toBe(0)
  })

  it("rolls back an earlier line's debit when a later line is short", async () => {
    const widget = await seed("widget", 5)
    const gadget = await seed("gadget", 0)
    await expect(
      accept("order-1", [
        inventoryItem("widget", 2, widget),
        inventoryItem("gadget", 1, gadget),
      ])
    ).rejects.toThrow("Insufficient ordinary stock")
    expect(
      (await getMerchantInventoryProduct(testDb, coordinate("widget")))?.stock
    ).toBe(5)
    expect(await testDb.merchantInventoryAcceptedOrders.count()).toBe(0)
  })

  it("accepting down to exactly zero is allowed; the next order is refused", async () => {
    const event = await seed("widget", 2)
    const first = await accept("order-1", [inventoryItem("widget", 2, event)])
    expect(first.order.items[0]?.remainingStock).toBe(0)
    await expect(
      accept("order-2", [inventoryItem("widget", 1, event)])
    ).rejects.toThrow("Insufficient ordinary stock")
  })

  it("two lines for the same product debit the sum and record a running remainder", async () => {
    const event = await seed("widget", 5)
    const result = await accept("order-1", [
      inventoryItem("widget", 2, event),
      inventoryItem("widget", 1, event),
    ])
    expect(result.order.items.map((item) => item.remainingStock)).toEqual([
      3, 2,
    ])
    const product = await getMerchantInventoryProduct(
      testDb,
      coordinate("widget")
    )
    expect(product?.stock).toBe(2)
    expect(product?.revision).toBe(1)
    expect(product?.publicationJobs).toHaveLength(1)
    expect(product?.publicationJobs[0]?.productStock).toBe(2)
  })

  it("money-path 36: an untracked product is accepted in any quantity (stock not tracked) without a debit, a publication job or a revision change (was: its revision still advanced)", async () => {
    const event = await seed("untracked")
    const result = await accept("order-1", [
      inventoryItem("untracked", 1_000, event),
    ])
    expect(result.replayed).toBe(false)
    expect(result.order.items[0]).toEqual({
      productCoordinate: coordinate("untracked"),
      method: "ordinary",
      quantity: 1_000,
      remainingStock: undefined,
    })
    const product = await getMerchantInventoryProduct(
      testDb,
      coordinate("untracked")
    )
    expect(product?.stock).toBeUndefined()
    expect(product?.revision).toBe(0)
    expect(product?.publicationJobs).toEqual([])
  })

  it("refuses a product that is not committed, belongs to another merchant, or whose terms event changed", async () => {
    const event = listing("widget", { stock: 5 })
    await expect(
      accept("order-1", [inventoryItem("widget", 1, event)])
    ).rejects.toThrow("Committed merchant product unavailable")

    await seed("widget", 5)
    await expect(
      accept("order-1", [inventoryItem("widget", 1, event)], {
        merchantPubkey: otherMerchant,
      })
    ).rejects.toThrow("Committed merchant product unavailable")

    const item = inventoryItem("widget", 1, event)
    item.admission.productTermsEventId = "f".repeat(64)
    await expect(accept("order-1", [item])).rejects.toThrow(
      "The product changed during acceptance. Review it and try again."
    )
  })

  it("skips the terms check when productTermsEventId is absent", async () => {
    const event = await seed("widget", 5)
    const item = inventoryItem("widget", 1, event)
    item.admission = {
      kind: "validated-ordinary-product",
      productEventId: "e".repeat(64),
    }
    expect((await accept("order-1", [item])).replayed).toBe(false)
  })

  it("validates its input before opening a transaction", async () => {
    const event = await seed("widget", 5)
    const invalid = "Invalid accepted order"
    await expect(
      accept("", [inventoryItem("widget", 1, event)])
    ).rejects.toThrow(invalid)
    await expect(accept("order-1", [])).rejects.toThrow(invalid)
    await expect(
      accept("order-1", [inventoryItem("widget", 1, event)], { evidence: "" })
    ).rejects.toThrow(invalid)
    await expect(
      accept("order-1", [inventoryItem("widget", 1, event)], {
        acceptedAt: 1.5,
      })
    ).rejects.toThrow(invalid)
    // With an evidence format, all three bindings must be sha256:<64 hex>.
    await expect(
      accept("order-1", [inventoryItem("widget", 1, event)], {
        evidenceFormat: "device-encrypted-v1",
        evidenceBinding: sha("c"),
      })
    ).rejects.toThrow(invalid)
    await expect(
      accept("order-1", [inventoryItem("widget", 0, event)])
    ).rejects.toThrow("Invalid order quantity")
    await expect(
      accept("order-1", [inventoryItem("widget", 1.5, event)])
    ).rejects.toThrow("Invalid order quantity")
    const badEvidence = inventoryItem("widget", 1, event)
    badEvidence.admission.productEventId = "not-hex"
    await expect(accept("order-1", [badEvidence])).rejects.toThrow(
      "Invalid order evidence"
    )
    expect(
      (await getMerchantInventoryProduct(testDb, coordinate("widget")))?.stock
    ).toBe(5)
  })

  it("stores the evidence format and binding only when a format is given", async () => {
    const event = await seed("widget", 5)
    const result = await accept(
      "order-1",
      [inventoryItem("widget", 1, event)],
      {
        identityBinding: sha("a"),
        termsBinding: sha("b"),
        evidenceFormat: "device-encrypted-v1",
        evidenceBinding: sha("c"),
        evidence: "ciphertext-1",
      }
    )
    expect(result.order.evidenceFormat).toBe("device-encrypted-v1")
    expect(result.order.evidenceBinding).toBe(sha("c"))

    // A replay compares the binding, not the ciphertext, when a binding exists.
    const replay = await accept(
      "order-1",
      [inventoryItem("widget", 1, event)],
      {
        identityBinding: sha("a"),
        termsBinding: sha("b"),
        evidenceFormat: "device-encrypted-v1",
        evidenceBinding: sha("c"),
        evidence: "ciphertext-2",
      }
    )
    expect(replay.replayed).toBe(true)
    expect(replay.order.evidence).toBe("ciphertext-1")
  })

  it("calls assertCurrent before, during and after the commit; a throw aborts the debit", async () => {
    const event = await seed("widget", 5)
    let calls = 0
    await accept("order-1", [inventoryItem("widget", 1, event)], {
      assertCurrent: () => {
        calls += 1
      },
    })
    expect(calls).toBe(3)

    let second = 0
    await expect(
      accept("order-2", [inventoryItem("widget", 1, event)], {
        assertCurrent: () => {
          second += 1
          if (second === 3) throw new Error("account changed")
        },
      })
    ).rejects.toThrow("account changed")
    expect(
      (await getMerchantInventoryProduct(testDb, coordinate("widget")))?.stock
    ).toBe(4)
    expect(
      await getMerchantInventoryAcceptedOrder(testDb, merchant, "order-2")
    ).toBeUndefined()
  })

  describe("prior stock adjustments for the same order", () => {
    it("credits a prior full debit so acceptance does not debit again, queues no publication and leaves the revision (money-path 36; was: revision advanced)", async () => {
      const event = await seed("widget", 5)
      const result = await accept(
        "order-1",
        [inventoryItem("widget", 2, event)],
        {
          priorStockAdjustments: [
            {
              productCoordinate: coordinate("widget"),
              quantity: 2,
              shortfall: 0,
            },
          ],
        }
      )
      expect(result.order.items[0]?.remainingStock).toBe(5)
      const product = await getMerchantInventoryProduct(
        testDb,
        coordinate("widget")
      )
      expect(product?.stock).toBe(5)
      expect(product?.revision).toBe(0)
      expect(product?.publicationJobs).toEqual([])
    })

    it("debits only the shortfall of a prior partial debit", async () => {
      const event = await seed("widget", 5)
      const result = await accept(
        "order-1",
        [inventoryItem("widget", 3, event)],
        {
          priorStockAdjustments: [
            {
              productCoordinate: coordinate("widget"),
              quantity: 3,
              shortfall: 1,
            },
          ],
        }
      )
      expect(result.order.items[0]?.remainingStock).toBe(4)
    })

    it("treats a custom-target adjustment as fully consumed whatever its shortfall", async () => {
      const event = await seed("widget", 5)
      const result = await accept(
        "order-1",
        [inventoryItem("widget", 3, event)],
        {
          priorStockAdjustments: [
            {
              productCoordinate: coordinate("widget"),
              quantity: 3,
              shortfall: 3,
              targetMode: "custom",
            },
          ],
        }
      )
      expect(result.order.items[0]?.remainingStock).toBe(5)
    })

    it("reads adjustments from stored stock checkpoints for the same order and merchant", async () => {
      const event = await seed("widget", 5)
      await testDb.localProductStockCheckpoints.put({
        id: "checkpoint-1",
        merchantPubkey: merchant,
        orderId: "order-1",
        productAddressId: coordinate("widget"),
        sourceEventId: event.id,
        signedEventId: event.id,
        adjustment: {
          key: "k",
          addressId: coordinate("widget"),
          sourceEventId: event.id,
          title: "widget",
          quantity: 2,
          currentStock: 7,
          nextStock: 5,
          shortfall: 0,
        },
        state: "applied",
        committedAt: 1,
      })
      const result = await accept("order-1", [
        inventoryItem("widget", 2, event),
      ])
      expect(result.order.items[0]?.remainingStock).toBe(5)
    })

    it("refuses an adjustment whose quantity differs or whose decisions conflict", async () => {
      const event = await seed("widget", 5)
      await expect(
        accept("order-1", [inventoryItem("widget", 2, event)], {
          priorStockAdjustments: [
            {
              productCoordinate: coordinate("widget"),
              quantity: 3,
              shortfall: 0,
            },
          ],
        })
      ).rejects.toThrow("Existing order stock decision needs reconciliation")
      await expect(
        accept("order-1", [inventoryItem("widget", 2, event)], {
          priorStockAdjustments: [
            {
              productCoordinate: coordinate("widget"),
              quantity: 2,
              shortfall: 0,
            },
            {
              productCoordinate: coordinate("widget"),
              quantity: 2,
              shortfall: 1,
            },
          ],
        })
      ).rejects.toThrow("Conflicting order stock decisions need reconciliation")
    })
  })

  it("getMerchantInventoryAcceptedOrder hides another merchant's acceptance", async () => {
    const event = await seed("widget", 5)
    await accept("order-1", [inventoryItem("widget", 1, event)])
    expect(
      await getMerchantInventoryAcceptedOrder(testDb, otherMerchant, "order-1")
    ).toBeUndefined()
  })
})

describe("merchant inventory: manual stock edits", () => {
  it("advances the revision, queues a publication, and is idempotent by mutation id", async () => {
    await seed("widget", 5)
    const edit = (
      overrides: Partial<Parameters<typeof commitMerchantInventoryStockEdit>[0]>
    ) =>
      commitMerchantInventoryStockEdit({
        db: testDb,
        productCoordinate: coordinate("widget"),
        expectedRevision: 0,
        stock: 8,
        mutationId: "edit-1",
        nowMs: 1_700_000_300_000,
        ...overrides,
      })

    const edited = await edit({})
    expect(edited.stock).toBe(8)
    expect(edited.revision).toBe(1)
    expect(edited.publicationJobs).toEqual([
      {
        id: "edit-1",
        revision: 1,
        createdAt: 1_700_000_300_000,
        state: "awaiting_signature",
        productStock: 8,
      },
    ])

    // Same id and stock: returned unchanged even though expectedRevision is stale.
    expect((await edit({})).revision).toBe(1)
    await expect(edit({ stock: 9 })).rejects.toThrow(
      "Stock mutation ID is bound to different stock"
    )
    await expect(edit({ mutationId: "edit-2" })).rejects.toThrow(
      "Stale product stock edit"
    )
    await expect(
      edit({ productCoordinate: coordinate("missing") })
    ).rejects.toThrow("Product inventory is not initialized")
    await expect(edit({ mutationId: "" })).rejects.toThrow("Invalid stock edit")
  })

  it("an edit to undefined makes the product untracked", async () => {
    await seed("widget", 5)
    const edited = await commitMerchantInventoryStockEdit({
      db: testDb,
      productCoordinate: coordinate("widget"),
      expectedRevision: 0,
      stock: undefined,
      mutationId: "untrack",
    })
    expect(edited.stock).toBeUndefined()
    expect(edited.publicationJobs[0]?.productStock).toBeUndefined()
  })
})

describe("merchant inventory: resuming publication", () => {
  const sign = async (draft: {
    kind: number
    created_at: number
    tags: string[][]
    content: string
  }) => plain(draft, merchantKey)

  async function acceptedWidget() {
    const event = await seed("widget", 5)
    await acceptMerchantInventoryOrder({
      db: testDb,
      orderId: "order-1",
      merchantPubkey: merchant,
      identityBinding: "identity-1",
      termsBinding: "terms-1",
      evidence: "evidence-1",
      items: [inventoryItem("widget", 2, event)],
      acceptedAt: 1_700_000_200_000,
    })
    return event
  }

  it("signs a draft that replaces only the stock tag, hands it to publish, and marks it delivered", async () => {
    const event = await acceptedWidget()
    const drafts: unknown[] = []
    const published: SignedPublicNostrEvent[] = []
    const result = await resumeMerchantInventoryPublication({
      db: testDb,
      merchantPubkey: merchant,
      sign: async (draft) => {
        drafts.push(structuredClone(draft))
        return sign(draft)
      },
      publish: async (signed) => {
        published.push(signed)
        return true
      },
    })

    expect(result).toEqual({ signed: 1, delivered: 1, pending: 0 })
    expect(drafts).toEqual([
      {
        pubkey: merchant,
        kind: 30402,
        // max(floor(acceptedAt / 1000), predecessor.created_at + 1)
        created_at: 1_700_000_200,
        tags: [
          ...event.tags.filter((tag) => tag[0] !== "stock"),
          ["stock", "3"],
        ],
        content: event.content,
      },
    ])
    expect(published).toHaveLength(1)
    const product = await getMerchantInventoryProduct(
      testDb,
      coordinate("widget")
    )
    expect(product?.signedProductEvent.id).toBe(published[0]!.id)
    // The terms baseline is not moved by this writer's own stock projection.
    expect(product?.sourceProductEvent.id).toBe(event.id)
    expect(product?.publicationJobs[0]?.state).toBe("delivered")
    expect(product?.publicationJobs[0]?.signedEvent?.id).toBe(published[0]!.id)
  })

  it("uses predecessor.created_at + 1 when the acceptance clock is not later than the listing", async () => {
    const event = listing("widget", { stock: 5, createdAt: 1_800_000_000 })
    await initializeMerchantInventoryProduct({
      db: testDb,
      productCoordinate: coordinate("widget"),
      merchantPubkey: merchant,
      stock: 5,
      signedProductEvent: event,
    })
    await acceptMerchantInventoryOrder({
      db: testDb,
      orderId: "order-1",
      merchantPubkey: merchant,
      identityBinding: "i",
      termsBinding: "t",
      evidence: "e",
      items: [inventoryItem("widget", 1, event)],
      acceptedAt: 1_700_000_200_000,
    })
    let createdAt = 0
    await resumeMerchantInventoryPublication({
      db: testDb,
      merchantPubkey: merchant,
      sign: async (draft) => {
        createdAt = draft.created_at
        return sign(draft)
      },
      publish: async () => true,
    })
    expect(createdAt).toBe(1_800_000_001)
  })

  it("keeps a signed job for retry when publish returns false or throws, and re-publishes the same event", async () => {
    await acceptedWidget()
    let signCalls = 0
    const signer = async (draft: Parameters<typeof sign>[0]) => {
      signCalls += 1
      return sign(draft)
    }
    const first = await resumeMerchantInventoryPublication({
      db: testDb,
      merchantPubkey: merchant,
      sign: signer,
      publish: async () => false,
    })
    expect(first).toEqual({ signed: 1, delivered: 0, pending: 1 })
    const signedId = (
      await getMerchantInventoryProduct(testDb, coordinate("widget"))
    )?.publicationJobs[0]?.signedEvent?.id

    const second = await resumeMerchantInventoryPublication({
      db: testDb,
      merchantPubkey: merchant,
      sign: signer,
      publish: async () => {
        throw new Error("relay down")
      },
    })
    expect(second).toEqual({
      signed: 0,
      delivered: 0,
      pending: 1,
      error: "Publishing the listing update failed: relay down",
    })

    const published: string[] = []
    const third = await resumeMerchantInventoryPublication({
      db: testDb,
      merchantPubkey: merchant,
      sign: signer,
      publish: async (event) => {
        published.push(event.id)
        return true
      },
    })
    expect(third).toEqual({ signed: 0, delivered: 1, pending: 0 })
    expect(published).toEqual([signedId!])
    expect(signCalls).toBe(1)
  })

  it("money-path 36: a sign failure is reported (was: swallowed); nothing is published and the job stays pending with its draft retained for a retry", async () => {
    await acceptedWidget()
    let publishCalls = 0
    const result = await resumeMerchantInventoryPublication({
      db: testDb,
      merchantPubkey: merchant,
      sign: async () => {
        throw new Error("user rejected")
      },
      publish: async () => {
        publishCalls += 1
        return true
      },
    })
    expect(result).toEqual({
      signed: 0,
      delivered: 0,
      pending: 1,
      error: "Signing the listing update failed: user rejected",
    })
    expect(publishCalls).toBe(0)
    const job = (
      await getMerchantInventoryProduct(testDb, coordinate("widget"))
    )?.publicationJobs[0]
    expect(job?.state).toBe("awaiting_signature")
    expect(job?.draft?.created_at).toBe(1_700_000_200)

    // The retry signs the retained draft and publishes it.
    const retry = await resumeMerchantInventoryPublication({
      db: testDb,
      merchantPubkey: merchant,
      sign,
      publish: async () => {
        publishCalls += 1
        return true
      },
    })
    expect(retry).toEqual({ signed: 1, delivered: 1, pending: 0 })
    expect(publishCalls).toBe(1)
  })

  it("throws when the signer returns an event that differs from the retained draft", async () => {
    await acceptedWidget()
    await expect(
      resumeMerchantInventoryPublication({
        db: testDb,
        merchantPubkey: merchant,
        sign: async (draft) => sign({ ...draft, content: "tampered" }),
        publish: async () => true,
      })
    ).rejects.toThrow("Signed publication does not match retained draft")
  })

  it("'superseded' closes the job without counting it as delivered", async () => {
    await acceptedWidget()
    const result = await resumeMerchantInventoryPublication({
      db: testDb,
      merchantPubkey: merchant,
      sign,
      publish: async () => "superseded",
    })
    expect(result).toEqual({ signed: 1, delivered: 0, pending: 0 })
    expect(
      (await getMerchantInventoryProduct(testDb, coordinate("widget")))
        ?.publicationJobs[0]?.state
    ).toBe("superseded")
  })

  it("signs two queued revisions in order, each built on the previous signed event", async () => {
    const event = await acceptedWidget()
    await acceptMerchantInventoryOrder({
      db: testDb,
      orderId: "order-2",
      merchantPubkey: merchant,
      identityBinding: "i",
      termsBinding: "t",
      evidence: "e",
      items: [inventoryItem("widget", 1, event)],
      acceptedAt: 1_700_000_200_000,
    })
    const stocks: Array<string | undefined> = []
    const createdAts: number[] = []
    const result = await resumeMerchantInventoryPublication({
      db: testDb,
      merchantPubkey: merchant,
      sign: async (draft) => {
        stocks.push(draft.tags.find((tag) => tag[0] === "stock")?.[1])
        createdAts.push(draft.created_at)
        return sign(draft)
      },
      publish: async () => true,
    })
    expect(result).toEqual({ signed: 2, delivered: 2, pending: 0 })
    expect(stocks).toEqual(["3", "2"])
    expect(createdAts).toEqual([1_700_000_200, 1_700_000_201])
  })

  it("limits work to the given coordinates but still counts all pending jobs", async () => {
    await acceptedWidget()
    const gadget = await seed("gadget", 4)
    await acceptMerchantInventoryOrder({
      db: testDb,
      orderId: "order-2",
      merchantPubkey: merchant,
      identityBinding: "i",
      termsBinding: "t",
      evidence: "e",
      items: [inventoryItem("gadget", 1, gadget)],
      acceptedAt: 1_700_000_200_000,
    })
    const result = await resumeMerchantInventoryPublication({
      db: testDb,
      merchantPubkey: merchant,
      coordinates: [coordinate("gadget")],
      sign,
      publish: async () => true,
    })
    expect(result).toEqual({ signed: 1, delivered: 1, pending: 1 })
  })
})

describe("merchant inventory: first-use recovery (recoverMerchantInventoryProduct)", () => {
  const recover = (
    event: SignedPublicNostrEvent,
    overrides: Partial<
      Parameters<typeof recoverMerchantInventoryProduct>[0]
    > = {}
  ) =>
    recoverMerchantInventoryProduct({
      db: testDb,
      merchantPubkey: merchant,
      productCoordinate: coordinate("widget"),
      signedProductEvent: event,
      ...overrides,
    })

  it("creates inventory from the signed product's stock tag on first use", async () => {
    const event = listing("widget", { stock: 7 })
    const result = await recover(event)
    expect(result).toEqual({
      state: "ready",
      coverage: "complete",
      alreadyCommitted: false,
      product: {
        coordinate: coordinate("widget"),
        merchantPubkey: merchant,
        stock: 7,
        revision: 0,
        sourceProductEvent: event,
        signedProductEvent: event,
        publicationJobs: [],
      },
    })
  })

  it("returns committed inventory unchanged, without validating the event it was given", async () => {
    await seed("widget", 5)
    const result = await recover(
      listing("widget", { stock: 99, key: otherKey }),
      { authenticatedPubkey: otherMerchant, shouldContinue: () => false }
    )
    expect(result.state).toBe("ready")
    if (result.state !== "ready") throw new Error("unreachable")
    expect(result.alreadyCommitted).toBe(true)
    expect(result.product.stock).toBe(5)
  })

  it("reports unsafe_conflict for a bad signature, another author, a variable product or a wrong coordinate", async () => {
    const conflict = {
      state: "unsafe_conflict",
      coverage: "unavailable",
      reason: "invalid_product",
    } as const
    const valid = listing("widget", { stock: 1 })
    expect(await recover({ ...valid, sig: "0".repeat(128) })).toEqual(conflict)
    expect(await recover(listing("widget", { key: otherKey }))).toEqual(
      conflict
    )
    expect(
      await recover(
        listing("widget", { type: ["type", "variable", "digital"] })
      )
    ).toEqual(conflict)
    expect(await recover(listing("gadget"))).toEqual(conflict)
    expect(await testDb.merchantInventoryProducts.count()).toBe(0)
  })

  it("throws when the session changed before a new row is written", async () => {
    const event = listing("widget", { stock: 1 })
    await expect(
      recover(event, { shouldContinue: () => false })
    ).rejects.toThrow("Merchant recovery session changed")
    await expect(
      recover(event, { authenticatedPubkey: otherMerchant })
    ).rejects.toThrow("Merchant recovery session changed")
    await expect(
      recover(event, { signal: AbortSignal.abort() })
    ).rejects.toThrow("Merchant recovery session changed")
    // A null authenticated pubkey is not treated as a mismatch here.
    expect((await recover(event, { authenticatedPubkey: null })).state).toBe(
      "ready"
    )
  })
})

describe("merchant order acceptance (acceptMerchantOrder)", () => {
  let authority = true
  let sessionSigner: SessionSigner | undefined

  function signIn(key = merchantKey) {
    authority = true
    return signInMerchant(key, () => authority)
  }

  beforeEach(() => {
    if (sessionSigner) retireAccountSigner(sessionSigner)
    sessionSigner = undefined
    __resetProtectedReadSigner()
    signIn()
  })

  const session = (overrides: Record<string, unknown> = {}) => ({
    merchantPubkey: merchant,
    authenticatedPubkey: merchant as string | null,
    shouldContinue: () => true,
    ...overrides,
  })

  it("accepts an ordinary order from an observed signed listing: creates inventory, debits once, seals the order as evidence", async () => {
    const event = listing("widget", { stock: 5 })
    const placed = order("order-1", [{ name: "widget", quantity: 2 }])
    const result = await acceptMerchantOrder({
      ...session(),
      order: placed,
      products: [observed(event)],
    })

    expect(result.replayed).toBe(false)
    // Bindings and evidence are taken from the schema-parsed order (defaults
    // applied, keys in schema order), not from the caller's object.
    const parsed = orderSchema.parse(placed)
    const bindings = merchantOrderAcceptanceBindings(parsed)
    expect(result.order.orderId).toBe("order-1")
    expect(result.order.merchantPubkey).toBe(merchant)
    expect(result.order.identityBinding).toBe(bindings.identityBinding)
    expect(result.order.termsBinding).toBe(bindings.termsBinding)
    expect(result.order.evidenceFormat).toBe("device-encrypted-v1")
    expect(result.order.evidenceBinding).toBe(
      merchantAcceptanceBinding("evidence", JSON.stringify(parsed))
    )
    expect(result.order.items).toEqual([
      {
        productCoordinate: coordinate("widget"),
        method: "ordinary",
        quantity: 2,
        remainingStock: 3,
      },
    ])
    // Evidence at rest is ciphertext, and opens back to the exact order JSON.
    expect(result.order.evidence).not.toContain(buyer)
    expect(
      await openMerchantAcceptanceEvidence(
        result.order,
        merchantAcceptanceStore(merchant)
      )
    ).toBe(JSON.stringify(parsed))

    const product = await getMerchantInventoryProduct(
      testDb,
      coordinate("widget")
    )
    expect(product?.stock).toBe(3)
    expect(product?.revision).toBe(1)
    expect(product?.sourceProductEvent.id).toBe(event.id)
    expect(product?.publicationJobs).toHaveLength(1)
    expect(product?.publicationJobs[0]?.id).toBe(
      `order-1:product:${coordinate("widget")}`
    )
    expect(product?.publicationJobs[0]?.productStock).toBe(3)
  })

  it("replaying acceptance of the same order reports a replay and does not debit again", async () => {
    const event = listing("widget", { stock: 5 })
    const placed = order("order-1", [{ name: "widget", quantity: 2 }])
    const first = await acceptMerchantOrder({
      ...session(),
      order: placed,
      products: [observed(event)],
    })
    const second = await acceptMerchantOrder({
      ...session(),
      order: placed,
      // A replay does not need the product at all.
      products: [],
    })
    expect(second).toEqual({ replayed: true, order: first.order })
    const product = await getMerchantInventoryProduct(
      testDb,
      coordinate("widget")
    )
    expect(product?.stock).toBe(3)
    expect(product?.publicationJobs).toHaveLength(1)
  })

  it("the bindings cover the whole order JSON: any changed field or key order under the same id is a conflict", async () => {
    const event = listing("widget", { stock: 5 })
    const placed = order("order-1", [{ name: "widget", quantity: 2 }])
    await acceptMerchantOrder({
      ...session(),
      order: placed,
      products: [observed(event)],
    })
    await expect(
      acceptMerchantOrder({
        ...session(),
        order: { ...placed, note: "please hurry" },
        products: [observed(event)],
      })
    ).rejects.toThrow("Order ID has conflicting accepted terms.")
    await expect(
      acceptMerchantOrder({
        ...session(),
        order: order("order-1", [{ name: "widget", quantity: 3 }]),
        products: [observed(event)],
      })
    ).rejects.toThrow("Order ID has conflicting accepted terms.")
    expect(
      (await getMerchantInventoryProduct(testDb, coordinate("widget")))?.stock
    ).toBe(3)
  })

  it("refuses an order quoting less than the signed product price, and never suggests the buyer's quote as the invoice", async () => {
    const event = listing("camera", {
      stock: 5,
      price: ["price", "500000", "SATS"],
    })
    const lowball = order("order-1", [{ name: "camera", quantity: 1 }], {
      subtotal: 1,
    })
    lowball.items[0]!.priceAtPurchase = 1
    await expect(
      acceptMerchantOrder({
        ...session(),
        order: lowball,
        products: [observed(event)],
      })
    ).rejects.toThrow("Order line quotes less than the signed product price.")
    lowball.items[0]!.sourcePrice = {
      amount: 1,
      currency: "SATS",
      normalizedCurrency: "SATS",
    }
    await expect(
      acceptMerchantOrder({
        ...session(),
        order: lowball,
        products: [observed(event)],
      })
    ).rejects.toThrow("Order line quotes less than the signed product price.")
    expect(await testDb.merchantInventoryAcceptedOrders.count()).toBe(0)
    expect(
      await getMerchantInventoryProduct(testDb, coordinate("camera"))
    ).toBeUndefined()

    const admission = await admitPublicEvent(event)
    if (admission.status !== "verified") throw new Error("fixture")
    const suggestion = suggestOrderInvoiceAmountSats(
      orderSchema.parse(lowball),
      [parseProductEvent(admission.event)],
      null,
      POLICY
    )
    expect(suggestion.status).toBe("below_listing")
    expect("amountSats" in suggestion).toBe(false)
    expect(
      suggestOrderInvoiceAmountSats(
        orderSchema.parse(lowball),
        [],
        null,
        POLICY
      ).status
    ).toBe("unverified")

    const honest = order("order-2", [{ name: "camera", quantity: 1 }], {
      subtotal: 500_000,
    })
    honest.items[0]!.priceAtPurchase = 500_000
    expect(
      suggestOrderInvoiceAmountSats(
        orderSchema.parse(honest),
        [parseProductEvent(admission.event)],
        null,
        POLICY
      )
    ).toEqual({ status: "bound", amountSats: 500_000 })
    const shortTotal = { ...honest, subtotal: 1 }
    await expect(
      acceptMerchantOrder({
        ...session(),
        order: shortTotal,
        products: [observed(event)],
      })
    ).rejects.toThrow("Order total is less than its items plus shipping.")
    expect(
      suggestOrderInvoiceAmountSats(
        orderSchema.parse(shortTotal),
        [parseProductEvent(admission.event)],
        null,
        POLICY
      ).status
    ).toBe("below_listing")
  })

  it("refuses a fiat order whose source price is missing or below the listing, or whose sats quote trails the current rate", async () => {
    const event = listing("camera", {
      stock: 5,
      price: ["price", "100", "USD"],
    })
    const placed = order("order-1", [{ name: "camera", quantity: 1 }])
    placed.items[0]!.sourcePrice = {
      amount: 1,
      currency: "USD",
      normalizedCurrency: "USD",
    }
    await expect(
      acceptMerchantOrder({
        ...session(),
        order: placed,
        products: [observed(event)],
      })
    ).rejects.toThrow("Order line quotes less than the signed product price.")
    delete placed.items[0]!.sourcePrice
    await expect(
      acceptMerchantOrder({
        ...session(),
        order: placed,
        products: [observed(event)],
      })
    ).rejects.toThrow(
      "Order line is missing the signed product's source price."
    )
    placed.items[0]!.sourcePrice = {
      amount: 100,
      currency: "USD",
      normalizedCurrency: "USD",
    }
    // At 100,000 USD/BTC the listing is 100,000 sats.
    await expect(
      acceptMerchantOrder({
        ...session(),
        order: placed,
        products: [observed(event)],
      })
    ).rejects.toThrow(
      "Refresh exchange rates before accepting this fiat-priced order."
    )
    placed.items[0]!.priceAtPurchase = 1
    placed.subtotal = 1
    await expect(
      acceptMerchantOrder({
        ...session(),
        order: placed,
        products: [observed(event)],
        pricingRate: 100_000,
      })
    ).rejects.toThrow("Order line quotes less than the signed product price.")
    expect(await testDb.merchantInventoryAcceptedOrders.count()).toBe(0)
    placed.items[0]!.priceAtPurchase = 95_000
    placed.subtotal = 95_000
    expect(
      (
        await acceptMerchantOrder({
          ...session(),
          order: placed,
          products: [observed(event)],
          pricingRate: 100_000,
        })
      ).replayed
    ).toBe(false)

    // After the rate falls, an accepted order still suggests its own total.
    const admission = await admitPublicEvent(event)
    if (admission.status !== "verified") throw new Error("fixture")
    const products = [parseProductEvent(admission.event)]
    const parsed = orderSchema.parse(placed)
    expect(
      suggestOrderInvoiceAmountSats(parsed, products, 80_000, POLICY).status
    ).toBe("below_listing")
    expect(
      suggestOrderInvoiceAmountSats(parsed, products, 80_000, POLICY, {
        fiatQuoteAccepted: true,
      })
    ).toEqual({ status: "bound", amountSats: 95_000 })
  })

  it("accepts a quote below the listing only when the merchant accepts the buyer's price, and still requires a well-formed order", async () => {
    const event = listing("camera", {
      stock: 5,
      price: ["price", "20", "SATS"],
    })
    const placed = order("order-1", [{ name: "camera", quantity: 1 }])
    await expect(
      acceptMerchantOrder({
        ...session(),
        order: placed,
        products: [observed(event)],
      })
    ).rejects.toThrow("Order line quotes less than the signed product price.")
    await expect(
      acceptMerchantOrder({
        ...session(),
        order: { ...placed, subtotal: 1 },
        products: [observed(event)],
        buyerQuoteAccepted: true,
      })
    ).rejects.toThrow("Order total is less than its items plus shipping.")
    const mismatched = structuredClone(placed)
    mismatched.items[0]!.sourcePrice = {
      amount: 10,
      currency: "USD",
      normalizedCurrency: "USD",
    }
    await expect(
      acceptMerchantOrder({
        ...session(),
        order: mismatched,
        products: [observed(event)],
        buyerQuoteAccepted: true,
      })
    ).rejects.toThrow(
      "Order line currency does not match the signed product price."
    )
    expect(await testDb.merchantInventoryAcceptedOrders.count()).toBe(0)

    // The override is offered only when the buyer's price is all it fixes.
    const admission = await admitPublicEvent(event)
    if (admission.status !== "verified") throw new Error("fixture")
    const products = [parseProductEvent(admission.event)]
    const override = { buyerQuoteAccepted: true }
    expect(
      suggestOrderInvoiceAmountSats(
        orderSchema.parse(placed),
        products,
        null,
        POLICY
      ).status
    ).toBe("below_listing")
    expect(
      suggestOrderInvoiceAmountSats(
        orderSchema.parse(placed),
        products,
        null,
        POLICY,
        override
      )
    ).toEqual({ status: "bound", amountSats: 10 })
    expect(
      suggestOrderInvoiceAmountSats(
        orderSchema.parse(mismatched),
        products,
        null,
        POLICY,
        override
      ).status
    ).toBe("below_listing")

    expect(
      (
        await acceptMerchantOrder({
          ...session(),
          order: placed,
          products: [observed(event)],
          buyerQuoteAccepted: true,
        })
      ).replayed
    ).toBe(false)
  })

  it("refuses a free line for a fiat listing worth one sat", async () => {
    const event = listing("sticker", {
      stock: 5,
      price: ["price", "0.01", "USD"],
    })
    const placed = order("order-1", [{ name: "sticker", quantity: 1 }], {
      subtotal: 0,
    })
    placed.items[0]!.priceAtPurchase = 0
    placed.items[0]!.sourcePrice = {
      amount: 0.01,
      currency: "USD",
      normalizedCurrency: "USD",
    }
    // At 1,000,000 USD/BTC the listing is 1 sat.
    await expect(
      acceptMerchantOrder({
        ...session(),
        order: placed,
        products: [observed(event)],
        pricingRate: 1_000_000,
      })
    ).rejects.toThrow("Order line quotes less than the signed product price.")
    placed.items[0]!.priceAtPurchase = 1
    placed.subtotal = 1
    expect(
      (
        await acceptMerchantOrder({
          ...session(),
          order: placed,
          products: [observed(event)],
          pricingRate: 1_000_000,
        })
      ).replayed
    ).toBe(false)
  })

  it("money-path 36: refuses when stock is insufficient and keeps no first-use inventory (was: created, undebited)", async () => {
    const event = listing("widget", { stock: 1 })
    await expect(
      acceptMerchantOrder({
        ...session(),
        order: order("order-1", [{ name: "widget", quantity: 2 }]),
        products: [observed(event)],
      })
    ).rejects.toThrow("Insufficient ordinary stock")
    expect(
      await getMerchantInventoryProduct(testDb, coordinate("widget"))
    ).toBeUndefined()
    expect(await testDb.merchantInventoryAcceptedOrders.count()).toBe(0)

    // The same listing, read again with more stock, is accepted afterwards.
    const restocked = listing("widget", {
      stock: 5,
      createdAt: event.created_at + 10,
    })
    const accepted = await acceptMerchantOrder({
      ...session(),
      order: order("order-1", [{ name: "widget", quantity: 2 }]),
      products: [observed(event), observed(restocked)],
    })
    expect(accepted.order.items[0]?.remainingStock).toBe(3)
  })

  it("money-path 36: a later line refused at its checks leaves no first-use inventory for an earlier line", async () => {
    const widget = listing("widget", { stock: 5 })
    const camera = listing("camera", {
      stock: 5,
      price: ["price", "500000", "SATS"],
    })
    await expect(
      acceptMerchantOrder({
        ...session(),
        order: order("order-1", [
          { name: "widget", quantity: 1 },
          { name: "camera", quantity: 1 },
        ]),
        products: [observed(widget), observed(camera)],
      })
    ).rejects.toThrow("Order line quotes less than the signed product price.")
    expect(await testDb.merchantInventoryProducts.count()).toBe(0)
  })

  it("refuses without a signed product, for another merchant's order, and for a signed-out or changed session", async () => {
    const event = listing("widget", { stock: 5 })
    const placed = order("order-1", [{ name: "widget", quantity: 1 }])
    await expect(
      acceptMerchantOrder({ ...session(), order: placed, products: [] })
    ).rejects.toThrow("Load the signed product before accepting this order.")
    await expect(
      acceptMerchantOrder({
        ...session(),
        order: { ...placed, merchantPubkey: otherMerchant },
        products: [observed(event)],
      })
    ).rejects.toThrow("Order belongs to another merchant.")
    await expect(
      acceptMerchantOrder({
        ...session({ authenticatedPubkey: null }),
        order: placed,
        products: [observed(event)],
      })
    ).rejects.toThrow(
      "Reconnect the merchant account before changing inventory."
    )
    await expect(
      acceptMerchantOrder({
        ...session({ shouldContinue: () => false }),
        order: placed,
        products: [observed(event)],
      })
    ).rejects.toThrow(
      "Reconnect the merchant account before changing inventory."
    )
    authority = false
    await expect(
      acceptMerchantOrder({
        ...session(),
        order: placed,
        products: [observed(event)],
      })
    ).rejects.toThrow(
      "Reconnect the merchant account before opening accepted order evidence."
    )
    expect(await testDb.merchantInventoryAcceptedOrders.count()).toBe(0)
  })

  it("refuses a variable product and an order that fails the order schema", async () => {
    await expect(
      acceptMerchantOrder({
        ...session(),
        order: order("order-1", [{ name: "widget", quantity: 1 }]),
        products: [
          observed(
            listing("widget", { type: ["type", "variable", "digital"] })
          ),
        ],
      })
    ).rejects.toThrow("The product is not currently sellable.")
    await expect(
      acceptMerchantOrder({
        ...session(),
        order: { ...order("order-1", []), items: [] },
        products: [],
      })
    ).rejects.toThrow()
  })

  it("refuses when source price currency and normalized currency disagree", async () => {
    const event = listing("widget", { stock: 5 })
    const placed = order("order-1", [{ name: "widget", quantity: 1 }])
    placed.items[0]!.sourcePrice = {
      amount: 1,
      currency: "USD",
      normalizedCurrency: "EUR",
    }
    await expect(
      acceptMerchantOrder({
        ...session(),
        order: placed,
        products: [observed(event)],
      })
    ).rejects.toThrow(
      "Order source currency does not match its normalized currency."
    )
  })

  it("compares the order's price with the listing: an order quoting 1 sat for a 10 sat product is refused, a higher quote is accepted", async () => {
    const event = listing("widget", { stock: 5 })
    const placed = order("order-1", [{ name: "widget", quantity: 1 }])
    placed.items[0]!.priceAtPurchase = 1
    placed.subtotal = 1
    await expect(
      acceptMerchantOrder({
        ...session(),
        order: placed,
        products: [observed(event)],
      })
    ).rejects.toThrow("Order line quotes less than the signed product price.")
    placed.items[0]!.priceAtPurchase = 12
    placed.subtotal = 12
    const result = await acceptMerchantOrder({
      ...session(),
      order: placed,
      products: [observed(event)],
    })
    expect(result.replayed).toBe(false)
  })

  it("picks the strongest observed revision whatever the input order", async () => {
    const older = listing("widget", { stock: 9, createdAt: 1_700_000_000 })
    const newer = listing("widget", { stock: 4, createdAt: 1_700_000_050 })
    const result = await acceptMerchantOrder({
      ...session(),
      order: order("order-1", [{ name: "widget", quantity: 1 }]),
      products: [observed(newer), observed(older)],
    })
    expect(result.order.items[0]?.remainingStock).toBe(3)
    expect(
      (await getMerchantInventoryProduct(testDb, coordinate("widget")))
        ?.sourceProductEvent.id
    ).toBe(newer.id)
  })

  it("uses committed inventory over an older observed listing", async () => {
    await seed("widget", 5)
    const result = await acceptMerchantOrder({
      ...session(),
      order: order("order-1", [{ name: "widget", quantity: 1 }]),
      products: [],
    })
    expect(result.order.items[0]?.remainingStock).toBe(4)
  })

  it("refuses when an observed revision is newer than committed inventory and was not signed by this writer", async () => {
    await seed("widget", 5)
    const independent = listing("widget", {
      stock: 50,
      createdAt: 1_700_000_900,
    })
    await expect(
      acceptMerchantOrder({
        ...session(),
        order: order("order-1", [{ name: "widget", quantity: 1 }]),
        products: [observed(independent)],
      })
    ).rejects.toThrow(
      "A newer independent product revision needs inventory reconciliation."
    )
    expect(
      (await getMerchantInventoryProduct(testDb, coordinate("widget")))?.stock
    ).toBe(5)
  })

  describe("known deletions", () => {
    async function tombstone(deletion: SignedPublicNostrEvent) {
      await testDb.productTombstones.put({
        id: `tombstone-${deletion.id}`,
        pubkey: merchant,
        addressId: coordinate("widget"),
        deletedAt: deletion.created_at,
        deletionEventId: deletion.id,
        signedEvent: deletion,
        cachedAt: 1,
      })
    }
    const deletionOf = (tags: string[][], createdAt = 1_700_000_500) =>
      plain({ kind: 5, created_at: createdAt, content: "", tags }, merchantKey)

    it("a stored deletion blocks acceptance even though the row read back from IndexedDB is a new object this session never verified", async () => {
      const event = listing("widget", { stock: 5 })
      await tombstone(deletionOf([["a", coordinate("widget")]]))
      await expect(
        acceptMerchantOrder({
          ...session(),
          order: order("order-1", [{ name: "widget", quantity: 1 }]),
          products: [observed(event)],
        })
      ).rejects.toThrow("Known deletion evidence blocks this product.")
      expect(await testDb.merchantInventoryAcceptedOrders.count()).toBe(0)
    })

    it("a stored deletion with a bad signature does not block acceptance", async () => {
      const event = listing("widget", { stock: 5 })
      const deletion = deletionOf([["a", coordinate("widget")]])
      await tombstone({ ...deletion, sig: "0".repeat(128) })
      const result = await acceptMerchantOrder({
        ...session(),
        order: order("order-1", [{ name: "widget", quantity: 1 }]),
        products: [observed(event)],
      })
      expect(result.replayed).toBe(false)
    })

    /** Accept one widget while the tombstone read returns this exact object. */
    async function acceptWithVerifiedTombstone(
      event: SignedPublicNostrEvent,
      rawDeletion: SignedPublicNostrEvent
    ) {
      const admission = await admitPublicEvent(rawDeletion)
      if (admission.status !== "verified") throw new Error("fixture")
      const deletion = admission.event as unknown as SignedPublicNostrEvent
      const where = spyOn(testDb.productTombstones, "where").mockImplementation(
        (() => ({
          equals: () => ({
            toArray: async () => [
              {
                id: "t",
                pubkey: merchant,
                deletedAt: deletion.created_at,
                deletionEventId: deletion.id,
                signedEvent: deletion,
                cachedAt: 1,
              },
            ],
          }),
        })) as never
      )
      try {
        return await acceptMerchantOrder({
          ...session(),
          order: order("order-1", [{ name: "widget", quantity: 1 }]),
          products: [observed(event)],
        })
      } finally {
        where.mockRestore()
      }
    }

    it("blocks acceptance when the tombstone read hands back the very object that was verified", async () => {
      const event = listing("widget", { stock: 5 })
      await expect(
        acceptWithVerifiedTombstone(
          event,
          deletionOf([["a", coordinate("widget")]])
        )
      ).rejects.toThrow("Known deletion evidence blocks this product.")
      expect(await testDb.merchantInventoryAcceptedOrders.count()).toBe(0)
      // Inventory is not created either: the check precedes first-use recovery.
      expect(await testDb.merchantInventoryProducts.count()).toBe(0)
    })

    it("in that case: an exact-event deletion blocks; an address deletion older than the revision, or by another author, does not", async () => {
      const event = listing("widget", { stock: 5 })
      await expect(
        acceptWithVerifiedTombstone(event, deletionOf([["e", event.id]]))
      ).rejects.toThrow("Known deletion evidence blocks this product.")

      const older = await acceptWithVerifiedTombstone(
        event,
        deletionOf([["a", coordinate("widget")]], event.created_at - 1)
      )
      expect(older.replayed).toBe(false)

      await testDb.merchantInventoryAcceptedOrders.clear()
      const foreign = await acceptWithVerifiedTombstone(
        event,
        plain(
          {
            kind: 5,
            created_at: 1_700_000_500,
            content: "",
            tags: [["a", coordinate("widget")]],
          },
          otherKey
        )
      )
      expect(foreign.replayed).toBe(false)
    })
  })

  describe("matchesMerchantOrderAcceptance and readMerchantAcceptedOrder", () => {
    async function accepted() {
      const event = listing("widget", { stock: 5 })
      const placed = order("order-1", [{ name: "widget", quantity: 2 }])
      const result = await acceptMerchantOrder({
        ...session(),
        order: placed,
        products: [observed(event)],
      })
      return { placed, saved: result.order }
    }

    it("matches only the exact original order", async () => {
      const { placed, saved } = await accepted()
      expect(matchesMerchantOrderAcceptance(saved, placed)).toBe(true)
      expect(
        matchesMerchantOrderAcceptance(saved, structuredClone(placed))
      ).toBe(true)
      expect(
        matchesMerchantOrderAcceptance(saved, { ...placed, id: "order-2" })
      ).toBe(false)
      expect(
        matchesMerchantOrderAcceptance(saved, { ...placed, subtotal: 21 })
      ).toBe(false)
      expect(
        matchesMerchantOrderAcceptance(saved, {
          ...placed,
          buyerPubkey: "c".repeat(64),
        })
      ).toBe(false)
      expect(
        matchesMerchantOrderAcceptance(saved, { ...placed, items: [] })
      ).toBe(false)
    })

    it("PINNED: the terms binding hashes JSON.stringify of the parsed order, so it follows the schema's key order, not the caller's", async () => {
      const { placed, saved } = await accepted()
      const reordered = Object.fromEntries(
        Object.entries(placed).reverse()
      ) as OrderSchema
      expect(Object.keys(reordered)).not.toEqual(Object.keys(placed))
      expect(matchesMerchantOrderAcceptance(saved, reordered)).toBe(true)
    })

    it("readMerchantAcceptedOrder returns the saved row for the same order, undefined when none, and throws on a mismatch", async () => {
      const { placed, saved } = await accepted()
      expect(
        await readMerchantAcceptedOrder({
          merchantPubkey: merchant,
          orderId: "order-1",
          order: placed,
        })
      ).toEqual(saved)
      expect(
        await readMerchantAcceptedOrder({
          merchantPubkey: merchant,
          orderId: "order-none",
          order: null,
        })
      ).toBeUndefined()
      const conflict = "Order ID has conflicting accepted terms."
      await expect(
        readMerchantAcceptedOrder({
          merchantPubkey: merchant,
          orderId: "order-1",
          order: null,
        })
      ).rejects.toThrow(conflict)
      await expect(
        readMerchantAcceptedOrder({
          merchantPubkey: merchant,
          orderId: "order-1",
          order: { ...placed, note: "changed" },
        })
      ).rejects.toThrow(conflict)
    })

    it("readMerchantAcceptedOrder needs the merchant's live session", async () => {
      await accepted()
      authority = false
      await expect(
        readMerchantAcceptedOrder({
          merchantPubkey: merchant,
          orderId: "order-1",
          order: null,
        })
      ).rejects.toThrow(
        "Reconnect the merchant account before opening accepted order evidence."
      )
    })

    it("money-path 36: a saved acceptance of another merchant under the same order id is not this merchant's: none is read (was: a conflict error); accepting it here is still refused", async () => {
      await accepted()
      __resetProtectedReadSigner()
      signIn(otherKey)
      const theirs = {
        ...order("order-1", [{ name: "widget", quantity: 2 }]),
        merchantPubkey: otherMerchant,
      }
      expect(
        await readMerchantAcceptedOrder({
          merchantPubkey: otherMerchant,
          orderId: "order-1",
          order: theirs,
        })
      ).toBeUndefined()
      // The saved rows are keyed by order id alone, so the other merchant's
      // acceptance on this device still blocks this one.
      await expect(
        acceptMerchantOrder({
          merchantPubkey: otherMerchant,
          authenticatedPubkey: otherMerchant,
          shouldContinue: () => true,
          order: theirs,
          products: [],
        })
      ).rejects.toThrow("Order ID has conflicting accepted terms.")
      // The first merchant still reads its own acceptance.
      __resetProtectedReadSigner()
      signIn()
      expect(
        await readMerchantAcceptedOrder({
          merchantPubkey: merchant,
          orderId: "order-1",
          order: order("order-1", [{ name: "widget", quantity: 2 }]),
        })
      ).toBeDefined()
    })
  })

  describe("legacy acceptance rows without an evidence format", () => {
    it("are re-bound and sealed in place the next time the merchant accepts or reads, without changing the stock decision", async () => {
      const event = await seed("widget", 5)
      const placed = orderSchema.parse(
        order("legacy-1", [{ name: "widget", quantity: 1 }])
      )
      await acceptMerchantInventoryOrder({
        db: testDb,
        orderId: "legacy-1",
        merchantPubkey: merchant,
        identityBinding: JSON.stringify([
          placed.id,
          placed.buyerPubkey,
          placed.merchantPubkey,
        ]),
        termsBinding: JSON.stringify(placed),
        evidence: JSON.stringify(placed),
        items: [inventoryItem("widget", 1, event)],
        acceptedAt: 1_700_000_200_000,
      })

      const read = await readMerchantAcceptedOrder({
        merchantPubkey: merchant,
        orderId: "legacy-1",
        order: placed,
      })
      const bindings = merchantOrderAcceptanceBindings(placed)
      expect(read?.evidenceFormat).toBe("device-encrypted-v1")
      expect(read?.identityBinding).toBe(bindings.identityBinding)
      expect(read?.termsBinding).toBe(bindings.termsBinding)
      expect(read?.items[0]?.remainingStock).toBe(4)
      expect(
        (await getMerchantInventoryProduct(testDb, coordinate("widget")))?.stock
      ).toBe(4)
    })
  })

  describe("resumeMerchantOrderAcceptancePublication", () => {
    function activate() {
      sessionSigner = activateMerchantSigner(signIn())
    }

    async function acceptOne() {
      const event = listing("widget", { stock: 5 })
      await acceptMerchantOrder({
        ...session(),
        order: order("order-1", [{ name: "widget", quantity: 2 }]),
        products: [observed(event)],
      })
      return event
    }

    it("signs the stock revision with the account signer and hands it to publishProduct", async () => {
      const event = await acceptOne()
      activate()
      const published: SignedPublicNostrEvent[] = []
      const result = await resumeMerchantOrderAcceptancePublication({
        ...session(),
        publishProduct: async (signed) => {
          published.push(signed)
          return true
        },
      })
      expect(result).toEqual({ signed: 1, delivered: 1, pending: 0 })
      expect(published).toHaveLength(1)
      const revision = published[0]!
      expect(revision.kind).toBe(30402)
      expect(revision.pubkey).toBe(merchant)
      expect(revision.content).toBe(event.content)
      expect(revision.created_at).toBeGreaterThan(event.created_at)
      expect(revision.tags).toEqual([
        ...event.tags.filter((tag) => tag[0] !== "stock"),
        ["stock", "3"],
      ])
      const product = await getMerchantInventoryProduct(
        testDb,
        coordinate("widget")
      )
      expect(product?.signedProductEvent.id).toBe(revision.id)
      expect(product?.publicationJobs[0]?.state).toBe("delivered")
    })

    it("money-path 36: with no account signer the failure is reported (was: swallowed) and the job stays pending", async () => {
      await acceptOne()
      let publishCalls = 0
      const result = await resumeMerchantOrderAcceptancePublication({
        ...session(),
        publishProduct: async () => {
          publishCalls += 1
          return true
        },
      })
      expect(result).toEqual({
        signed: 0,
        delivered: 0,
        pending: 1,
        error:
          "Signing the listing update failed: Merchant signer is unavailable.",
      })
      expect(publishCalls).toBe(0)
    })

    it("throws up front for a signed-out session", async () => {
      await acceptOne()
      await expect(
        resumeMerchantOrderAcceptancePublication({
          ...session({ authenticatedPubkey: null }),
          publishProduct: async () => true,
        })
      ).rejects.toThrow(
        "Reconnect the merchant account before changing inventory."
      )
    })

    it("a publish failure leaves the sale accepted and the signed revision queued", async () => {
      await acceptOne()
      activate()
      const result = await resumeMerchantOrderAcceptancePublication({
        ...session(),
        publishProduct: async () => false,
      })
      expect(result).toEqual({ signed: 1, delivered: 0, pending: 1 })
      expect(
        await getMerchantInventoryAcceptedOrder(testDb, merchant, "order-1")
      ).toBeDefined()
      expect(
        (await getMerchantInventoryProduct(testDb, coordinate("widget")))
          ?.publicationJobs[0]?.state
      ).toBe("signed")
    })
  })
})
