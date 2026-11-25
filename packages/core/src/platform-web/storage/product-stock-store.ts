import { EVENT_KINDS } from "../../protocol/kernel/kinds"
import {
  isValidSignedPublicNostrEvent,
  type SignedPublicNostrEvent,
} from "../../protocol/kernel/signed-event"
import { parsePrivateOrderProductFields } from "../../protocol/catalog/product-event"
import {
  MAX_STORED_STOCK_DECISIONS,
  type ProductStockDecisionKind,
  type ProductStockDecision,
  type PendingProductStockDelivery,
  type OrderStockAdjustment,
  getOrderStockDecisionKey,
} from "../../protocol/catalog/product-stock"
import { getBrowserStorage } from "./browser-storage"

const STOCK_DECISION_STORAGE_PREFIX =
  "conduit:merchant:order-stock-decisions:v1"
const STOCK_DELIVERY_STORAGE_PREFIX =
  "conduit:merchant:pending-stock-deliveries:v1"

const MAX_STORED_STOCK_DELIVERIES = 100

interface StoredProductStockDecisions {
  version: 1
  decisions: Record<string, ProductStockDecision>
}

interface StoredProductStockDeliveries {
  version: 1
  deliveries: Record<string, PendingProductStockDelivery>
}

function getDecisionStorageKey(merchantPubkey: string): string | null {
  const normalized = merchantPubkey.trim()
  return normalized
    ? `${STOCK_DECISION_STORAGE_PREFIX}:${encodeURIComponent(normalized)}`
    : null
}

function getDeliveryStorageKey(merchantPubkey: string): string | null {
  const normalized = merchantPubkey.trim()
  return normalized
    ? `${STOCK_DELIVERY_STORAGE_PREFIX}:${encodeURIComponent(normalized)}`
    : null
}

function getDecisionProductAddressId(decisionKey: string): string | null {
  const separatorIndex = decisionKey.indexOf(":")
  if (
    separatorIndex <= 0 ||
    separatorIndex === decisionKey.length - 1 ||
    decisionKey.indexOf(":", separatorIndex + 1) !== -1
  ) {
    return null
  }

  try {
    const orderId = decodeURIComponent(decisionKey.slice(0, separatorIndex))
    const productAddressId = decodeURIComponent(
      decisionKey.slice(separatorIndex + 1)
    )
    if (!orderId.trim() || !productAddressId.trim()) return null
    return getOrderStockDecisionKey(orderId, productAddressId) === decisionKey
      ? productAddressId
      : null
  } catch {
    return null
  }
}

function isDecisionBoundToProduct(
  decision: ProductStockDecision,
  decisionKey: string,
  productAddressId: string
): boolean {
  return (
    !decision.adjustment ||
    (decision.adjustment.key === decisionKey &&
      decision.adjustment.addressId === productAddressId)
  )
}

function parseStoredDecisions(raw: string | null): StoredProductStockDecisions {
  if (!raw) return { version: 1, decisions: {} }

  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object") {
      return { version: 1, decisions: {} }
    }

    const candidate = parsed as {
      version?: unknown
      decisions?: unknown
    }
    if (
      candidate.version !== 1 ||
      !candidate.decisions ||
      typeof candidate.decisions !== "object"
    ) {
      return { version: 1, decisions: {} }
    }

    const decisions: Record<string, ProductStockDecision> = {}
    for (const [key, value] of Object.entries(candidate.decisions)) {
      if (!value || typeof value !== "object") continue
      const decision = value as {
        kind?: unknown
        decidedAt?: unknown
        adjustment?: unknown
        localEventId?: unknown
      }
      if (
        (decision.kind !== "applied" &&
          decision.kind !== "declined" &&
          decision.kind !== "unpublished") ||
        typeof decision.decidedAt !== "number" ||
        !Number.isFinite(decision.decidedAt)
      ) {
        continue
      }
      const adjustment =
        decision.adjustment === undefined
          ? undefined
          : parseOrderStockAdjustment(decision.adjustment)
      const productAddressId = getDecisionProductAddressId(key)
      if (
        decision.adjustment !== undefined &&
        (!adjustment ||
          adjustment.key !== key ||
          adjustment.addressId !== productAddressId)
      ) {
        continue
      }
      if (
        decision.kind === "unpublished" &&
        (!adjustment ||
          typeof decision.localEventId !== "string" ||
          !/^[0-9a-f]{64}$/.test(decision.localEventId))
      ) {
        continue
      }
      decisions[key] = {
        kind: decision.kind,
        decidedAt: decision.decidedAt,
        ...(adjustment ? { adjustment } : {}),
        ...(decision.kind === "unpublished"
          ? { localEventId: decision.localEventId as string }
          : {}),
      }
    }

    return { version: 1, decisions }
  } catch {
    return { version: 1, decisions: {} }
  }
}

function parseStoredDecisionsStrict(
  raw: string | null
): StoredProductStockDecisions {
  if (raw === null) return { version: 1, decisions: {} }
  let candidate: unknown
  try {
    candidate = JSON.parse(raw)
  } catch {
    throw new Error("Stored stock decisions are unreadable")
  }
  if (
    !candidate ||
    typeof candidate !== "object" ||
    Array.isArray(candidate) ||
    (candidate as { version?: unknown }).version !== 1 ||
    !(candidate as { decisions?: unknown }).decisions ||
    typeof (candidate as { decisions?: unknown }).decisions !== "object" ||
    Array.isArray((candidate as { decisions?: unknown }).decisions)
  ) {
    throw new Error("Stored stock decisions are unreadable")
  }
  const stored = parseStoredDecisions(raw)
  if (
    Object.keys(stored.decisions).length !==
    Object.keys((candidate as StoredProductStockDecisions).decisions).length
  ) {
    throw new Error("Stored stock decisions contain invalid order evidence")
  }
  return stored
}

function parseOrderStockAdjustment(
  value: unknown
): OrderStockAdjustment | null {
  if (!value || typeof value !== "object") return null
  const {
    key,
    addressId,
    sourceEventId,
    title,
    quantity,
    currentStock,
    nextStock: storedNextStock,
    shortfall: storedShortfall,
    targetMode,
  } = value as Record<string, unknown>
  if (
    typeof key !== "string" ||
    typeof addressId !== "string" ||
    typeof sourceEventId !== "string" ||
    typeof title !== "string" ||
    typeof quantity !== "number" ||
    !Number.isSafeInteger(quantity) ||
    quantity <= 0 ||
    typeof currentStock !== "number" ||
    !Number.isSafeInteger(currentStock) ||
    currentStock < 0 ||
    typeof storedNextStock !== "number" ||
    !Number.isSafeInteger(storedNextStock) ||
    storedNextStock < 0 ||
    typeof storedShortfall !== "number" ||
    !Number.isSafeInteger(storedShortfall) ||
    storedShortfall < 0 ||
    (targetMode !== undefined && targetMode !== "custom")
  ) {
    return null
  }

  const nextStock = Math.max(0, currentStock - quantity)
  const shortfall = Math.max(0, quantity - currentStock)
  if (
    (targetMode !== "custom" && storedNextStock !== nextStock) ||
    storedShortfall !== shortfall
  )
    return null

  return {
    key,
    addressId,
    sourceEventId,
    title,
    quantity,
    currentStock,
    nextStock: storedNextStock,
    shortfall,
    ...(targetMode === "custom" ? { targetMode } : {}),
  }
}

function getSignedProductAddressId(
  event: SignedPublicNostrEvent
): string | null {
  if (event.kind !== EVENT_KINDS.PRODUCT) return null
  const dTag = event.tags.find(
    (tag) => tag[0] === "d" && typeof tag[1] === "string" && tag[1].length > 0
  )?.[1]
  return dTag ? `${event.kind}:${event.pubkey}:${dTag}` : null
}

function parsePendingProductStockDelivery(
  value: unknown,
  merchantPubkey: string,
  storedDeliveryKey?: string
): PendingProductStockDelivery | null {
  if (!value || typeof value !== "object") return null
  const delivery = value as Partial<PendingProductStockDelivery>
  const adjustment = parseOrderStockAdjustment(delivery.adjustment)
  if (
    typeof delivery.orderId !== "string" ||
    !delivery.orderId.trim() ||
    !adjustment ||
    !delivery.signedEvent ||
    !isValidSignedPublicNostrEvent(delivery.signedEvent) ||
    delivery.signedEvent.pubkey !== merchantPubkey ||
    getSignedProductAddressId(delivery.signedEvent) !== adjustment.addressId ||
    typeof delivery.savedAt !== "number" ||
    !Number.isFinite(delivery.savedAt)
  ) {
    return null
  }

  const orderId = delivery.orderId.trim()
  const canonicalKey = getOrderStockDecisionKey(orderId, adjustment.addressId)
  if (
    adjustment.key !== canonicalKey ||
    (storedDeliveryKey !== undefined && storedDeliveryKey !== canonicalKey)
  ) {
    return null
  }

  try {
    const signedProduct = parsePrivateOrderProductFields(delivery.signedEvent)
    if (
      signedProduct.id !== adjustment.addressId ||
      signedProduct.stock !== adjustment.nextStock
    ) {
      return null
    }
  } catch {
    return null
  }

  return {
    orderId,
    adjustment,
    signedEvent: delivery.signedEvent,
    savedAt: delivery.savedAt,
  }
}

function parseStoredDeliveries(
  raw: string | null,
  merchantPubkey: string
): StoredProductStockDeliveries {
  if (!raw) return { version: 1, deliveries: {} }

  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object") {
      return { version: 1, deliveries: {} }
    }
    const candidate = parsed as { version?: unknown; deliveries?: unknown }
    if (
      candidate.version !== 1 ||
      !candidate.deliveries ||
      typeof candidate.deliveries !== "object"
    ) {
      return { version: 1, deliveries: {} }
    }

    const deliveries: Record<string, PendingProductStockDelivery> = {}
    for (const [key, value] of Object.entries(candidate.deliveries)) {
      const delivery = parsePendingProductStockDelivery(
        value,
        merchantPubkey,
        key
      )
      if (delivery) deliveries[key] = delivery
    }
    return { version: 1, deliveries }
  } catch {
    return { version: 1, deliveries: {} }
  }
}

function parseStoredDeliveriesStrict(
  raw: string | null,
  merchantPubkey: string
): StoredProductStockDeliveries {
  if (raw === null) return { version: 1, deliveries: {} }
  let candidate: unknown
  try {
    candidate = JSON.parse(raw)
  } catch {
    throw new Error("Stored stock checkpoints are unreadable")
  }
  if (
    !candidate ||
    typeof candidate !== "object" ||
    Array.isArray(candidate) ||
    (candidate as { version?: unknown }).version !== 1 ||
    !(candidate as { deliveries?: unknown }).deliveries ||
    typeof (candidate as { deliveries?: unknown }).deliveries !== "object" ||
    Array.isArray((candidate as { deliveries?: unknown }).deliveries)
  ) {
    throw new Error("Stored stock checkpoints are unreadable")
  }
  const stored = parseStoredDeliveries(raw, merchantPubkey)
  if (
    Object.keys(stored.deliveries).length !==
    Object.keys((candidate as StoredProductStockDeliveries).deliveries).length
  ) {
    throw new Error("Stored stock checkpoints contain invalid order evidence")
  }
  return stored
}

// The in-memory fallback is shared by every store on the same storage, so
// the Orders screen (each mount), publishing and repair see the same
// decisions and pending deliveries when browser storage stops working.
const NO_STORAGE = {}
const sharedDecisions = new WeakMap<object, Map<string, ProductStockDecision>>()
const sharedDeliveries = new WeakMap<
  object,
  Map<string, PendingProductStockDelivery>
>()

function sharedFallback<T>(
  shared: WeakMap<object, Map<string, T>>,
  storage: Storage | null
): Map<string, T> {
  const owner = storage ?? NO_STORAGE
  const memory = shared.get(owner) ?? new Map<string, T>()
  shared.set(owner, memory)
  return memory
}

export class ProductStockDecisionStore {
  private readonly memoryDecisions: Map<string, ProductStockDecision>

  constructor(private readonly storage: Storage | null = getBrowserStorage()) {
    this.memoryDecisions = sharedFallback(sharedDecisions, storage)
  }

  get(
    merchantPubkey: string,
    orderId: string,
    productAddressId: string
  ): ProductStockDecision | null {
    const normalizedProductAddressId = productAddressId.trim()
    const decisionKey = getOrderStockDecisionKey(
      orderId,
      normalizedProductAddressId
    )
    const memoryKey = `${merchantPubkey}:${decisionKey}`
    const storageKey = getDecisionStorageKey(merchantPubkey)
    if (storageKey && this.storage) {
      try {
        const decision = this.getPersisted(
          merchantPubkey,
          orderId,
          normalizedProductAddressId
        )
        if (decision) this.memoryDecisions.set(memoryKey, decision)
        else this.memoryDecisions.delete(memoryKey)
        return decision
      } catch {
        // Keep the current-session fallback when browser storage is down.
      }
    }
    const memoryDecision = this.memoryDecisions.get(memoryKey)
    return memoryDecision &&
      isDecisionBoundToProduct(
        memoryDecision,
        decisionKey,
        normalizedProductAddressId
      )
      ? memoryDecision
      : null
  }

  /** Read current cross-tab authority; never substitute cached session state. */
  getPersisted(
    merchantPubkey: string,
    orderId: string,
    productAddressId: string
  ): ProductStockDecision | null {
    const normalizedProductAddressId = productAddressId.trim()
    const decisionKey = getOrderStockDecisionKey(
      orderId,
      normalizedProductAddressId
    )
    const storageKey = getDecisionStorageKey(merchantPubkey)
    if (!storageKey || !this.storage) {
      throw new Error("Browser storage is unavailable for stock decisions")
    }
    const decision =
      parseStoredDecisionsStrict(this.storage.getItem(storageKey)).decisions[
        decisionKey
      ] ?? null
    if (
      decision &&
      !isDecisionBoundToProduct(
        decision,
        decisionKey,
        normalizedProductAddressId
      )
    ) {
      throw new Error("Stored stock decision belongs to another product")
    }
    return decision
  }

  /** Read every durable order decision for same-product revision fencing. */
  getPersistedForMerchant(merchantPubkey: string): ProductStockDecision[] {
    const storageKey = getDecisionStorageKey(merchantPubkey)
    if (!storageKey || !this.storage) {
      throw new Error("Browser storage is unavailable for stock decisions")
    }
    return Object.values(
      parseStoredDecisionsStrict(this.storage.getItem(storageKey)).decisions
    )
  }

  set(
    merchantPubkey: string,
    orderId: string,
    productAddressId: string,
    kind: ProductStockDecisionKind,
    adjustment?: OrderStockAdjustment,
    localEventId?: string,
    options: { requireDurable?: boolean } = {}
  ): boolean {
    const normalizedProductAddressId = productAddressId.trim()
    const decisionKey = getOrderStockDecisionKey(
      orderId,
      normalizedProductAddressId
    )
    if (
      adjustment &&
      (adjustment.key !== decisionKey ||
        adjustment.addressId !== normalizedProductAddressId)
    ) {
      throw new Error(
        "Stock decision adjustment does not match the order product"
      )
    }
    if (
      kind === "unpublished" &&
      (!adjustment || !localEventId || !/^[0-9a-f]{64}$/.test(localEventId))
    ) {
      throw new Error(
        "An unpublished stock decision requires its exact local revision"
      )
    }
    const decision: ProductStockDecision = {
      kind,
      decidedAt: Date.now(),
      ...(adjustment ? { adjustment: { ...adjustment } } : {}),
      ...(kind === "unpublished" ? { localEventId } : {}),
    }
    const memoryKey = `${merchantPubkey}:${decisionKey}`
    if (!options.requireDurable) {
      this.memoryDecisions.set(memoryKey, decision)
    }

    const storageKey = getDecisionStorageKey(merchantPubkey)
    if (!storageKey || !this.storage) return false
    try {
      const stored = options.requireDurable
        ? parseStoredDecisionsStrict(this.storage.getItem(storageKey))
        : parseStoredDecisions(this.storage.getItem(storageKey))
      if (
        options.requireDurable &&
        !stored.decisions[decisionKey] &&
        Object.keys(stored.decisions).length >= MAX_STORED_STOCK_DECISIONS
      ) {
        // The matching pending delivery must remain available after reload.
        // Do not evict another order's decision to complete this one.
        return false
      }
      stored.decisions[decisionKey] = decision
      const entries = Object.entries(stored.decisions).sort(
        ([leftKey, left], [rightKey, right]) =>
          right.decidedAt - left.decidedAt ||
          (leftKey === decisionKey ? -1 : rightKey === decisionKey ? 1 : 0)
      )
      stored.decisions = Object.fromEntries(
        entries.slice(0, MAX_STORED_STOCK_DECISIONS)
      )
      this.storage.setItem(storageKey, JSON.stringify(stored))
      if (options.requireDurable) {
        const persisted = parseStoredDecisionsStrict(
          this.storage.getItem(storageKey)
        ).decisions[decisionKey]
        if (
          !persisted ||
          JSON.stringify(persisted) !== JSON.stringify(decision)
        ) {
          return false
        }
        this.memoryDecisions.set(memoryKey, decision)
      }
      return true
    } catch {
      return false
    }
  }
}

export class PendingProductStockDeliveryStore {
  private readonly memoryDeliveries: Map<string, PendingProductStockDelivery>

  constructor(private readonly storage: Storage | null = getBrowserStorage()) {
    this.memoryDeliveries = sharedFallback(sharedDeliveries, storage)
  }

  getForOrder(
    merchantPubkey: string,
    orderId: string
  ): PendingProductStockDelivery[] {
    const normalizedMerchant = merchantPubkey.trim()
    const normalizedOrder = orderId.trim()
    if (!normalizedMerchant || !normalizedOrder) return []

    const storageKey = getDeliveryStorageKey(normalizedMerchant)
    if (storageKey && this.storage) {
      try {
        const stored = parseStoredDeliveries(
          this.storage.getItem(storageKey),
          normalizedMerchant
        )
        // A successful storage read supersedes another tab's deleted entries.
        for (const key of this.memoryDeliveries.keys()) {
          if (key.startsWith(`${normalizedMerchant}:`)) {
            this.memoryDeliveries.delete(key)
          }
        }
        for (const [key, delivery] of Object.entries(stored.deliveries)) {
          this.memoryDeliveries.set(`${normalizedMerchant}:${key}`, delivery)
        }
      } catch {
        // Keep any in-memory retry state when browser storage is unavailable.
      }
    }

    const deliveries: PendingProductStockDelivery[] = []
    for (const [key, delivery] of this.memoryDeliveries.entries()) {
      if (
        key.startsWith(`${normalizedMerchant}:`) &&
        delivery.orderId === normalizedOrder
      ) {
        deliveries.push(delivery)
      }
    }
    return deliveries.sort((left, right) => right.savedAt - left.savedAt)
  }

  /** Read current cross-tab authority, including other orders for a product. */
  getPersistedForMerchant(
    merchantPubkey: string
  ): PendingProductStockDelivery[] {
    const normalizedMerchant = merchantPubkey.trim()
    const storageKey = getDeliveryStorageKey(normalizedMerchant)
    if (!storageKey || !this.storage) {
      throw new Error("Browser storage is unavailable for stock recovery")
    }
    return Object.values(
      parseStoredDeliveriesStrict(
        this.storage.getItem(storageKey),
        normalizedMerchant
      ).deliveries
    )
  }

  set(
    merchantPubkey: string,
    delivery: Omit<PendingProductStockDelivery, "savedAt">,
    options: { requireDurable?: boolean } = {}
  ): boolean {
    const normalizedMerchant = merchantPubkey.trim()
    const pending: PendingProductStockDelivery = {
      ...delivery,
      orderId: delivery.orderId.trim(),
      savedAt: Date.now(),
    }
    const normalizedPending = parsePendingProductStockDelivery(
      pending,
      normalizedMerchant
    )
    if (!normalizedPending) {
      throw new Error("Expected a valid signed product stock delivery")
    }

    const deliveryKey = getOrderStockDecisionKey(
      normalizedPending.orderId,
      normalizedPending.adjustment.addressId
    )
    if (!options.requireDurable) {
      this.memoryDeliveries.set(
        `${normalizedMerchant}:${deliveryKey}`,
        normalizedPending
      )
    }

    const storageKey = getDeliveryStorageKey(normalizedMerchant)
    if (!storageKey || !this.storage) return false
    try {
      const stored = options.requireDurable
        ? parseStoredDeliveriesStrict(
            this.storage.getItem(storageKey),
            normalizedMerchant
          )
        : parseStoredDeliveries(
            this.storage.getItem(storageKey),
            normalizedMerchant
          )
      if (
        options.requireDurable &&
        !stored.deliveries[deliveryKey] &&
        Object.keys(stored.deliveries).length >= MAX_STORED_STOCK_DELIVERIES
      ) {
        // Do not discard another order's only pending checkpoint to start
        // a new stock write. The caller must fail before staging its listing.
        return false
      }
      stored.deliveries[deliveryKey] = normalizedPending
      const entries = Object.entries(stored.deliveries).sort(
        ([leftKey, left], [rightKey, right]) =>
          right.savedAt - left.savedAt ||
          (leftKey === deliveryKey ? -1 : rightKey === deliveryKey ? 1 : 0)
      )
      stored.deliveries = Object.fromEntries(
        entries.slice(0, MAX_STORED_STOCK_DELIVERIES)
      )
      this.storage.setItem(storageKey, JSON.stringify(stored))
      if (options.requireDurable) {
        const persisted = parseStoredDeliveriesStrict(
          this.storage.getItem(storageKey),
          normalizedMerchant
        ).deliveries[deliveryKey]
        if (
          !persisted ||
          JSON.stringify(persisted) !== JSON.stringify(normalizedPending)
        ) {
          return false
        }
        this.memoryDeliveries.set(
          `${normalizedMerchant}:${deliveryKey}`,
          normalizedPending
        )
      }
      return true
    } catch {
      return false
    }
  }

  delete(
    merchantPubkey: string,
    orderId: string,
    productAddressId: string,
    options: { requireDurable?: boolean } = {}
  ): boolean {
    const normalizedMerchant = merchantPubkey.trim()
    const deliveryKey = getOrderStockDecisionKey(orderId, productAddressId)
    const memoryKey = `${normalizedMerchant}:${deliveryKey}`
    if (!options.requireDurable) this.memoryDeliveries.delete(memoryKey)

    const storageKey = getDeliveryStorageKey(normalizedMerchant)
    if (!storageKey || !this.storage) return false
    try {
      const stored = options.requireDurable
        ? parseStoredDeliveriesStrict(
            this.storage.getItem(storageKey),
            normalizedMerchant
          )
        : parseStoredDeliveries(
            this.storage.getItem(storageKey),
            normalizedMerchant
          )
      delete stored.deliveries[deliveryKey]
      this.storage.setItem(storageKey, JSON.stringify(stored))
      if (options.requireDurable) {
        const persisted = parseStoredDeliveriesStrict(
          this.storage.getItem(storageKey),
          normalizedMerchant
        ).deliveries[deliveryKey]
        if (persisted) return false
        this.memoryDeliveries.delete(memoryKey)
      }
      return true
    } catch {
      return false
    }
  }
}
