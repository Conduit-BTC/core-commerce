import type { ConduitDB } from "./database"
import { productDeletionEvidenceKey } from "./product-tombstone-repository"
import type {
  MerchantInventoryProduct,
  MerchantInventoryPublicationJob,
} from "../../protocol/catalog"
import type { MerchantInventoryAcceptedOrder } from "../../protocol/orders"
import { isInventoryPublicationPending } from "../../protocol/orders/merchant-order-acceptance"
import {
  isValidSignedPublicNostrEvent,
  type SignedPublicNostrEvent,
} from "../../protocol/kernel"
import { MAX_STOCK } from "../../protocol/catalog/product-stock"

const HEX_ID = /^[0-9a-f]{64}$/
type Method = "ordinary"
type Draft = NonNullable<MerchantInventoryPublicationJob["draft"]>

function requireStock(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 0 || value > MAX_STOCK)
    throw new Error(`Invalid ${name}`)
}

function coordinateParts(value: string): {
  kind: number
  pubkey: string
  d: string
} {
  const first = value.indexOf(":")
  const second = value.indexOf(":", first + 1)
  if (first < 1 || second < 0) throw new Error("Invalid coordinate")
  const kind = Number(value.slice(0, first))
  const pubkey = value.slice(first + 1, second)
  const d = value.slice(second + 1)
  if (!Number.isInteger(kind) || !HEX_ID.test(pubkey) || !d)
    throw new Error("Invalid coordinate")
  return { kind, pubkey, d }
}

function isExactSource(
  event: SignedPublicNostrEvent,
  coordinate: string
): boolean {
  const parts = coordinateParts(coordinate)
  return (
    isValidSignedPublicNostrEvent(event) &&
    event.kind === parts.kind &&
    event.pubkey === parts.pubkey &&
    event.tags.filter((tag) => tag[0] === "d").length === 1 &&
    event.tags.find((tag) => tag[0] === "d")?.[1] === parts.d
  )
}

function job(
  id: string,
  revision: number,
  createdAt: number
): MerchantInventoryPublicationJob {
  return { id, revision, createdAt, state: "awaiting_signature" }
}

/** Insert only. A stale relay product must never overwrite committed stock. */
export async function initializeMerchantInventoryProduct(input: {
  db: ConduitDB
  productCoordinate: string
  merchantPubkey: string
  stock?: number
  signedProductEvent: SignedPublicNostrEvent
}): Promise<MerchantInventoryProduct> {
  const { db, productCoordinate, merchantPubkey, stock, signedProductEvent } =
    input
  if (stock !== undefined) requireStock(stock, "stock")
  if (
    coordinateParts(productCoordinate).kind !== 30402 ||
    coordinateParts(productCoordinate).pubkey !== merchantPubkey ||
    !isExactSource(signedProductEvent, productCoordinate)
  )
    throw new Error("Product source does not match the merchant coordinate")
  const stockTags = signedProductEvent.tags.filter((tag) => tag[0] === "stock")
  if (
    stockTags.length > 1 ||
    (stock === undefined
      ? stockTags.length !== 0
      : stockTags.length !== 1 ||
        stockTags[0].length !== 2 ||
        stockTags[0][1] !== String(stock))
  )
    throw new Error("Committed stock must match the exact signed product")
  const typeTags = signedProductEvent.tags.filter((tag) => tag[0] === "type")
  if (
    typeTags.length > 1 ||
    (typeTags.length === 1 && !["simple", "variation"].includes(typeTags[0][1]))
  )
    throw new Error("Only sellable products have inventory")
  return db.transaction("rw", db.merchantInventoryProducts, async () => {
    const current = await db.merchantInventoryProducts.get(productCoordinate)
    if (current) return current
    const created: MerchantInventoryProduct = {
      coordinate: productCoordinate,
      merchantPubkey,
      stock,
      revision: 0,
      sourceProductEvent: signedProductEvent,
      signedProductEvent,
      publicationJobs: [],
    }
    await db.merchantInventoryProducts.add(created)
    return created
  })
}

export function getMerchantInventoryProduct(db: ConduitDB, coordinate: string) {
  return db.merchantInventoryProducts.get(coordinate)
}

export async function getMerchantInventoryAcceptedOrder(
  db: ConduitDB,
  merchantPubkey: string,
  orderId: string
): Promise<MerchantInventoryAcceptedOrder | undefined> {
  const order = await db.merchantInventoryAcceptedOrders.get(orderId)
  return order?.merchantPubkey === merchantPubkey ? order : undefined
}

/** Ordinary stock edits share the same serialized lane as acceptance. */
export async function commitMerchantInventoryStockEdit(input: {
  db: ConduitDB
  productCoordinate: string
  expectedRevision: number
  stock?: number
  mutationId: string
  nowMs?: number
}): Promise<MerchantInventoryProduct> {
  const { db, productCoordinate, expectedRevision, stock, mutationId } = input
  const nowMs = input.nowMs ?? Date.now()
  if (stock !== undefined) requireStock(stock, "stock")
  if (!mutationId || !Number.isSafeInteger(nowMs))
    throw new Error("Invalid stock edit")
  return db.transaction("rw", db.merchantInventoryProducts, async () => {
    const product = await db.merchantInventoryProducts.get(productCoordinate)
    if (!product) throw new Error("Product inventory is not initialized")
    const priorMutation = product.publicationJobs.find(
      (work) => work.id === mutationId
    )
    if (priorMutation) {
      if (priorMutation.productStock !== stock)
        throw new Error("Stock mutation ID is bound to different stock")
      return product
    }
    if (product.revision !== expectedRevision)
      throw new Error("Stale product stock edit")
    product.stock = stock
    product.revision += 1
    const nextJob = job(mutationId, product.revision, nowMs)
    nextJob.productStock = stock
    product.publicationJobs.push(nextJob)
    await db.merchantInventoryProducts.put(product)
    return product
  })
}

/** Current local stock math; an intact writer never waits for relay agreement. */
export async function readMerchantInventoryAvailability(
  db: ConduitDB,
  productCoordinate: string
) {
  const product = await db.merchantInventoryProducts.get(productCoordinate)
  if (!product) throw new Error("Product inventory is not initialized")
  return { product, ordinaryAvailable: product.stock }
}

type ValidatedOrderAdmission = {
  /** Ordinary edits change this baseline; this writer's stock projections do not. */
  productTermsEventId?: string
} & { kind: "validated-ordinary-product"; productEventId: string }

export type MerchantInventoryOrderItem = {
  productCoordinate: string
  method: Method
  quantity: number
  admission: ValidatedOrderAdmission
}

/** Same-order local stock decisions made before the acceptance writer existed. */
export interface MerchantInventoryPriorStockAdjustment {
  productCoordinate: string
  quantity: number
  shortfall: number
  targetMode?: "custom"
}

/** The one merchant acceptance decision. All reads and debits share a Dexie write transaction. */
export async function acceptMerchantInventoryOrder(input: {
  db: ConduitDB
  orderId: string
  merchantPubkey: string
  identityBinding: string
  termsBinding: string
  evidence: string
  evidenceFormat?: MerchantInventoryAcceptedOrder["evidenceFormat"]
  evidenceBinding?: string
  /** Live account fence for private acceptance commits. */
  assertCurrent?: () => void
  items: MerchantInventoryOrderItem[]
  priorStockAdjustments?: readonly MerchantInventoryPriorStockAdjustment[]
  acceptedAt?: number
  /**
   * The merchant's stored deletion evidence the products were checked
   * against (`productDeletionEvidenceKey`). A deletion stored since (a
   * catalog read from another device) refuses the commit.
   */
  deletionEvidence?: string
  /**
   * Inventory rows built from the exact signed listings for products with no
   * row yet. Each is added in this transaction, only when the product still
   * has no row, so a refused acceptance keeps none.
   */
  firstUseProducts?: readonly MerchantInventoryProduct[]
}): Promise<{ replayed: boolean; order: MerchantInventoryAcceptedOrder }> {
  const {
    db,
    orderId,
    merchantPubkey,
    identityBinding,
    termsBinding,
    evidence,
    items,
  } = input
  input.assertCurrent?.()
  const acceptedAt = input.acceptedAt ?? Date.now()
  if (
    !orderId ||
    !merchantPubkey ||
    !identityBinding ||
    !termsBinding ||
    !evidence ||
    (input.evidenceFormat !== undefined &&
      (input.evidenceFormat !== "device-encrypted-v1" ||
        ![identityBinding, termsBinding, input.evidenceBinding].every(
          (binding) => binding && /^sha256:[0-9a-f]{64}$/.test(binding)
        ))) ||
    !Number.isSafeInteger(acceptedAt) ||
    !items.length
  )
    throw new Error("Invalid accepted order")
  for (const item of items) {
    if (
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > MAX_STOCK
    )
      throw new Error("Invalid order quantity")
    const admission = item.admission
    if (
      [admission.productEventId, admission.productTermsEventId].some(
        (id) => id !== undefined && !HEX_ID.test(id)
      )
    )
      throw new Error("Invalid order evidence")
  }
  return db.transaction(
    "rw",
    [
      db.merchantInventoryProducts,
      db.merchantInventoryAcceptedOrders,
      db.localProductStockCheckpoints,
      db.productTombstones,
    ],
    async () => {
      const prior = await db.merchantInventoryAcceptedOrders.get(orderId)
      if (prior) {
        if (
          prior.merchantPubkey !== merchantPubkey ||
          prior.identityBinding !== identityBinding ||
          prior.termsBinding !== termsBinding ||
          prior.evidenceFormat !== input.evidenceFormat ||
          (prior.evidenceBinding ?? prior.evidence) !==
            (input.evidenceBinding ?? evidence) ||
          JSON.stringify(
            prior.items.map(({ productCoordinate, method, quantity }) => ({
              productCoordinate,
              method,
              quantity,
            }))
          ) !==
            JSON.stringify(
              items.map(({ productCoordinate, method, quantity }) => ({
                productCoordinate,
                method,
                quantity,
              }))
            )
        )
          throw new Error("Order ID is bound to different identity or terms")
        input.assertCurrent?.()
        return { replayed: true, order: prior }
      }
      if (
        input.deletionEvidence !== undefined &&
        productDeletionEvidenceKey(
          await db.productTombstones
            .where("pubkey")
            .equals(merchantPubkey)
            .toArray()
        ) !== input.deletionEvidence
      )
        throw new Error(
          "The product changed during acceptance. Review it and try again."
        )
      const products = new Map<string, MerchantInventoryProduct>()
      const debitedProducts = new Set<string>()
      const createdProducts = new Set<string>()
      const priorStock = await db.localProductStockCheckpoints
        .where("orderId")
        .equals(orderId)
        .filter((checkpoint) => checkpoint.merchantPubkey === merchantPubkey)
        .toArray()
      const consumed = new Map<string, number>()
      for (const coordinate of new Set(
        items.map((item) => item.productCoordinate)
      )) {
        const quantity = items
          .filter((item) => item.productCoordinate === coordinate)
          .reduce((sum, item) => sum + item.quantity, 0)
        const adjustments = [
          ...priorStock
            .filter((row) => row.productAddressId === coordinate)
            .map((row) => row.adjustment),
          ...(input.priorStockAdjustments ?? []).filter(
            (row) => row.productCoordinate === coordinate
          ),
        ]
        let alreadyConsumed: number | undefined
        for (const adjustment of adjustments) {
          if (
            adjustment.quantity !== quantity ||
            !Number.isSafeInteger(adjustment.shortfall) ||
            adjustment.shortfall < 0 ||
            adjustment.shortfall > quantity
          )
            throw new Error(
              "Existing order stock decision needs reconciliation"
            )
          const count =
            adjustment.targetMode === "custom"
              ? quantity
              : quantity - adjustment.shortfall
          if (alreadyConsumed !== undefined && alreadyConsumed !== count)
            throw new Error(
              "Conflicting order stock decisions need reconciliation"
            )
          alreadyConsumed = count
        }
        consumed.set(coordinate, alreadyConsumed ?? 0)
      }
      const output: MerchantInventoryAcceptedOrder["items"] = []
      for (const item of items) {
        let product = products.get(item.productCoordinate)
        if (!product) {
          product = await db.merchantInventoryProducts.get(
            item.productCoordinate
          )
          if (!product) {
            const firstUse = input.firstUseProducts?.find(
              (row) => row.coordinate === item.productCoordinate
            )
            if (firstUse) {
              if (firstUse.stock !== undefined)
                requireStock(firstUse.stock, "stock")
              if (
                firstUse.revision !== 0 ||
                firstUse.publicationJobs.length !== 0 ||
                firstUse.sourceProductEvent.id !==
                  firstUse.signedProductEvent.id ||
                !isExactSource(firstUse.signedProductEvent, firstUse.coordinate)
              )
                throw new Error("Committed merchant product unavailable")
              product = { ...firstUse, publicationJobs: [] }
              createdProducts.add(product.coordinate)
            }
          }
          if (!product || product.merchantPubkey !== merchantPubkey)
            throw new Error("Committed merchant product unavailable")
          if (
            item.admission.productTermsEventId !== undefined &&
            product.sourceProductEvent.id !== item.admission.productTermsEventId
          )
            throw new Error(
              "The product changed during acceptance. Review it and try again."
            )
          products.set(item.productCoordinate, product)
        }
        if (product.stock !== undefined) {
          const credited = Math.min(
            item.quantity,
            consumed.get(item.productCoordinate) ?? 0
          )
          const debit = item.quantity - credited
          consumed.set(
            item.productCoordinate,
            (consumed.get(item.productCoordinate) ?? 0) - credited
          )
          if (product.stock < debit)
            throw new Error("Insufficient ordinary stock")
          product.stock -= debit
          if (debit > 0) debitedProducts.add(product.coordinate)
        }
        output.push({
          productCoordinate: item.productCoordinate,
          method: item.method,
          quantity: item.quantity,
          remainingStock: product.stock,
        })
      }
      // Only a debit changes a row: untracked stock and stock a prior
      // decision for this order already took keep their revision.
      for (const product of products.values()) {
        if (
          product.stock !== undefined &&
          debitedProducts.has(product.coordinate)
        ) {
          product.revision += 1
          const nextJob = job(
            `${orderId}:product:${product.coordinate}`,
            product.revision,
            acceptedAt
          )
          nextJob.productStock = product.stock
          product.publicationJobs.push(nextJob)
        } else if (!createdProducts.has(product.coordinate)) continue
        await db.merchantInventoryProducts.put(product)
      }
      input.assertCurrent?.()
      const order: MerchantInventoryAcceptedOrder = {
        orderId,
        merchantPubkey,
        identityBinding,
        termsBinding,
        evidence,
        ...(input.evidenceFormat
          ? {
              evidenceFormat: input.evidenceFormat,
              evidenceBinding: input.evidenceBinding,
            }
          : {}),
        items: output,
        acceptedAt,
      }
      await db.merchantInventoryAcceptedOrders.add(order)
      input.assertCurrent?.()
      return { replayed: false, order }
    }
  )
}

/**
 * Cancelling returns an accepted order's stock; reopening reserves it again
 * with acceptance's stock check. The stock, its publication jobs and the move
 * commit in one transaction, so each cancellation releases at most once and
 * each reopen reserves at most once. False when there was nothing to move.
 */
export async function moveMerchantInventoryOrderStock(input: {
  db: ConduitDB
  merchantPubkey: string
  orderId: string
  kind: "released" | "reserved"
  assertCurrent?: () => void
}): Promise<boolean> {
  const { db, merchantPubkey, orderId, kind } = input
  const at = Date.now()
  input.assertCurrent?.()
  return db.transaction(
    "rw",
    [db.merchantInventoryProducts, db.merchantInventoryAcceptedOrders],
    async () => {
      const order = await db.merchantInventoryAcceptedOrders.get(orderId)
      if (!order || order.merchantPubkey !== merchantPubkey) return false
      const moves = order.stockMoves ?? []
      if ((moves.at(-1)?.kind ?? "reserved") === kind) return false
      const products = new Map<string, MerchantInventoryProduct>()
      for (const item of order.items) {
        // Acceptance debited only the products whose stock it tracked.
        if (item.remainingStock === undefined) continue
        const product =
          products.get(item.productCoordinate) ??
          (await db.merchantInventoryProducts.get(item.productCoordinate))
        if (!product || product.merchantPubkey !== merchantPubkey)
          throw new Error("Committed merchant product unavailable")
        if (product.stock === undefined) continue
        if (kind === "reserved" && product.stock < item.quantity)
          throw new Error("Insufficient ordinary stock")
        product.stock += kind === "released" ? item.quantity : -item.quantity
        requireStock(product.stock, "stock")
        products.set(product.coordinate, product)
      }
      for (const product of products.values()) {
        product.revision += 1
        const nextJob = job(
          `${orderId}:${kind}:${moves.length + 1}:product:${product.coordinate}`,
          product.revision,
          at
        )
        nextJob.productStock = product.stock
        product.publicationJobs.push(nextJob)
        await db.merchantInventoryProducts.put(product)
      }
      input.assertCurrent?.()
      order.stockMoves = [...moves, { kind, at }]
      await db.merchantInventoryAcceptedOrders.put(order)
      return true
    }
  )
}

function makeProductDraft(
  product: MerchantInventoryProduct,
  work: MerchantInventoryPublicationJob,
  predecessor: SignedPublicNostrEvent
): Draft {
  const tags = predecessor.tags
    .filter((tag) => tag[0] !== "stock")
    .map((tag) => [...tag])
  if (work.productStock !== undefined)
    tags.push(["stock", String(work.productStock)])
  return {
    pubkey: product.merchantPubkey,
    kind: 30402,
    created_at: Math.max(
      Math.floor(work.createdAt / 1000),
      predecessor.created_at + 1
    ),
    tags,
    content: predecessor.content,
  }
}

/** Save exact unsigned bytes before asking an external account signer. */
async function prepareNextPublication(db: ConduitDB, coordinate: string) {
  const table = db.merchantInventoryProducts
  return db.transaction("rw", table, async () => {
    const record = await table.get(coordinate)
    if (!record) return undefined
    const pending = record.publicationJobs.find(
      (j) => j.state === "awaiting_signature"
    )
    if (!pending) return undefined
    const previousJobs = record.publicationJobs.filter(
      (j) => j.revision < pending.revision
    )
    if (previousJobs.some((j) => !j.signedEvent)) return undefined
    const predecessors = [
      ...previousJobs.flatMap((work) =>
        work.signedEvent ? [work.signedEvent] : []
      ),
      record.signedProductEvent,
    ]
    const predecessor = predecessors.sort(
      (a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id)
    )[0]
    if (!pending.draft) {
      pending.draft = makeProductDraft(record, pending, predecessor!)
      await table.put(record)
    }
    return { coordinate, jobId: pending.id, draft: pending.draft }
  })
}

async function saveSignedPublication(
  db: ConduitDB,
  coordinate: string,
  jobId: string,
  signedEvent: SignedPublicNostrEvent
): Promise<boolean> {
  const table = db.merchantInventoryProducts
  return db.transaction("rw", table, async () => {
    const record = await table.get(coordinate)
    const work = record?.publicationJobs.find((j) => j.id === jobId)
    if (
      !record ||
      !work?.draft ||
      !isValidSignedPublicNostrEvent(signedEvent) ||
      JSON.stringify({
        pubkey: signedEvent.pubkey,
        kind: signedEvent.kind,
        created_at: signedEvent.created_at,
        tags: signedEvent.tags,
        content: signedEvent.content,
      }) !== JSON.stringify(work.draft)
    )
      throw new Error("Signed publication does not match retained draft")
    // Another tab may have signed the same retained draft meanwhile. Its first
    // durable signature owns this job; discard this valid competing signature.
    if (work.signedEvent) return false
    work.signedEvent = signedEvent
    work.state = "signed"
    record.signedProductEvent = signedEvent
    await table.put(record)
    return true
  })
}

async function markDelivered(
  db: ConduitDB,
  coordinate: string,
  jobId: string,
  state: "delivered" | "superseded" = "delivered"
): Promise<void> {
  const table = db.merchantInventoryProducts
  await db.transaction("rw", table, async () => {
    const record = await table.get(coordinate)
    const work = record?.publicationJobs.find((j) => j.id === jobId)
    if (!record || !work?.signedEvent)
      throw new Error("Signed publication missing")
    work.state = state
    await table.put(record)
  })
}

/** Delivery may fail; the durable order decision and later acceptances remain intact. */
export async function resumeMerchantInventoryPublication(input: {
  db: ConduitDB
  merchantPubkey: string
  /** Optional explicit action scope; omitted preserves the ordinary queue. */
  coordinates?: readonly string[]
  sign(draft: Draft): Promise<SignedPublicNostrEvent>
  publish(signed: SignedPublicNostrEvent): Promise<boolean | "superseded">
}): Promise<{
  signed: number
  delivered: number
  pending: number
  /** The first signing or publishing failure; its job stays for a retry. */
  error?: string
}> {
  const { db, merchantPubkey, sign, publish } = input
  let signed = 0
  let delivered = 0
  let error: string | undefined
  const failed = (step: string, caught: unknown) => {
    error ??= `${step} the listing update failed: ${
      caught instanceof Error && caught.message
        ? caught.message
        : "unknown error"
    }`
  }
  const records = (
    await db.merchantInventoryProducts
      .where("merchantPubkey")
      .equals(merchantPubkey)
      .toArray()
  ).map((r) => ({ coordinate: r.coordinate }))
  for (const record of records) {
    if (input.coordinates && !input.coordinates.includes(record.coordinate))
      continue
    // Signing is sequential per address, so each prev points at exact saved bytes.
    while (true) {
      const prepared = await prepareNextPublication(db, record.coordinate)
      if (!prepared) break
      let event: SignedPublicNostrEvent
      try {
        event = await sign(prepared.draft)
      } catch (caught) {
        failed("Signing", caught)
        break
      }
      // A failed local save must prevent publication, including on retry.
      if (
        await saveSignedPublication(
          db,
          record.coordinate,
          prepared.jobId,
          event
        )
      )
        signed += 1
    }
  }
  for (const record of records) {
    if (input.coordinates && !input.coordinates.includes(record.coordinate))
      continue
    const current = await db.merchantInventoryProducts.get(record.coordinate)
    for (const work of current?.publicationJobs ?? []) {
      if (work.state !== "signed" || !work.signedEvent) continue
      let acknowledged: boolean | "superseded" = false
      try {
        acknowledged = await publish(work.signedEvent)
      } catch (caught) {
        // Retained for retry.
        failed("Publishing", caught)
      }
      if (acknowledged) {
        await markDelivered(
          db,
          record.coordinate,
          work.id,
          acknowledged === "superseded" ? "superseded" : "delivered"
        )
        if (acknowledged === true) delivered += 1
      }
    }
  }
  const products = await db.merchantInventoryProducts
    .where("merchantPubkey")
    .equals(merchantPubkey)
    .toArray()
  const pending = products.reduce(
    (sum, record) =>
      sum + record.publicationJobs.filter(isInventoryPublicationPending).length,
    0
  )
  return { signed, delivered, pending, ...(error ? { error } : {}) }
}
