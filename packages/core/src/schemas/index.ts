import { z } from "zod"
import { normalizeCurrencyIdentity } from "../pricing"
import {
  shippingPolicyQuoteSchema,
  shippingMoneyToMinorUnits,
  convertShippingMinor,
  normalizeShippingPolicyRegion,
  normalizeShippingPolicySubdivision,
  hasSameShippingPolicyQuote,
  MERCHANT_SHIPPING_POLICY_D_TAG,
} from "../protocol/shipping-policy"
import { EVENT_KINDS } from "../protocol/kinds"
export { shippingPolicyQuoteSchema } from "../protocol/shipping-policy"
import { normalizePublicMediaUrl } from "../network-target-safety"

export {
  productShippingAdjustmentsSchema,
  productZapMessagePolicySchema,
  productSpecificationSchema,
  productShippingOptionReferenceSchema,
  productSupplierAllocationIssueSchema,
  productSupplierAllocationRecipientSchema,
  productSupplierAllocationSchema,
  productSchema,
} from "../protocol/product-schema"
export type {
  ProductZapMessagePolicy,
  ProductSpecificationSchema,
  ProductShippingOptionReference,
  ProductSupplierAllocationIssue,
  ProductSupplierAllocationRecipient,
  ProductSupplierAllocation,
  ProductSchema,
} from "../protocol/product-schema"

const publicMediaUrlSchema = z
  .string()
  .refine(
    (value) => normalizePublicMediaUrl(value) !== null,
    "URL must use a public http or https destination"
  )

/**
 * Profile schema
 */
export const profileSchema = z.object({
  pubkey: z.string(),
  name: z.string().optional(),
  displayName: z.string().optional(),
  about: z.string().optional(),
  picture: publicMediaUrlSchema.optional(),
  banner: publicMediaUrlSchema.optional(),
  nip05: z.string().optional(),
  lud16: z.string().optional(),
  website: z.string().url().optional(),
})

export type ProfileSchema = z.infer<typeof profileSchema>

/**
 * Profile form schema — allows empty strings so users can clear fields.
 */
export const profileFormSchema = z.object({
  name: z.string().max(50).optional().or(z.literal("")),
  displayName: z.string().max(100).optional().or(z.literal("")),
  about: z.string().max(500).optional().or(z.literal("")),
  picture: publicMediaUrlSchema.optional().or(z.literal("")),
  banner: publicMediaUrlSchema.optional().or(z.literal("")),
  nip05: z.string().max(100).optional().or(z.literal("")),
  lud16: z.string().max(100).optional().or(z.literal("")),
  website: z.string().url().optional().or(z.literal("")),
})

export type ProfileFormValues = z.infer<typeof profileFormSchema>

/**
 * Shipping address schema
 */
export const shippingAddressSchema = z.object({
  name: z.string().min(1),
  street: z.string().min(1),
  city: z.string().min(1),
  state: z.string().optional(),
  postalCode: z.string().min(1),
  country: z.string().min(2).max(2), // ISO 3166-1 alpha-2
})

export type ShippingAddressSchema = z.infer<typeof shippingAddressSchema>

export const orderBuyerIdentityKindSchema = z.enum([
  "signed_in",
  "guest_ephemeral",
])

export type OrderBuyerIdentityKindSchema = z.infer<
  typeof orderBuyerIdentityKindSchema
>

export const orderGuestContactSchema = z
  .object({
    email: z.string().min(1).max(320).optional(),
    phone: z.string().min(1).max(80).optional(),
  })
  .refine((contact) => Boolean(contact.email || contact.phone), {
    message: "Guest contact requires email or phone.",
  })

export type OrderGuestContactSchema = z.infer<typeof orderGuestContactSchema>

/**
 * Order item schema
 */
const hex64Schema = z.string().regex(/^[0-9a-f]{64}$/i)
export const orderItemFulfillmentSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("digital") }),
  z.object({ type: z.literal("shipping") }),
])

export type OrderItemFulfillmentSchema = z.infer<
  typeof orderItemFulfillmentSchema
>

export const orderItemSchema = z
  .object({
    productId: z.string(),
    familyProductId: z.string().optional(),
    selectedSpecifications: z
      .array(
        z.object({
          key: z.string().min(1).max(80),
          value: z.string().min(1).max(200),
        })
      )
      .optional(),
    title: z.string().max(200).optional(),
    /** Durable fulfillment snapshot; legacy orders remain physical-safe. */
    format: z.enum(["physical", "digital"]).default("physical"),
    fulfillment: orderItemFulfillmentSchema.optional(),
    quantity: z.number().int().min(1),
    priceAtPurchase: z.number().min(0),
    currency: z.string(),
    shippingPolicyQuote: z.lazy(() => shippingPolicyQuoteSchema).optional(),
    shippingAllocatedCostSats: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),
    shippingCostSats: z.number().int().min(0).optional(),
    sourceShippingCost: z
      .object({
        amount: z.number().min(0),
        currency: z.string(),
        normalizedCurrency: z.string(),
      })
      .optional(),
    shippingOptionId: z.string().optional(),
    shippingOptionDTag: z.string().optional(),
    shippingCountries: z.array(z.string()).optional(),
    shippingCountryRules: z
      .array(
        z.object({
          code: z.string(),
          name: z.string(),
          restrictTo: z.array(z.string()).default([]),
          exclude: z.array(z.string()).default([]),
        })
      )
      .optional(),
    sourcePrice: z
      .object({
        amount: z.number().min(0),
        currency: z.string(),
        normalizedCurrency: z.string(),
      })
      .optional(),
  })
  .superRefine((item, context) => {
    if (item.shippingPolicyQuote) {
      const quote = item.shippingPolicyQuote
      const quotedItem = quote.items.find(
        (line) => line.productId === item.productId
      )
      if (
        item.format === "digital" ||
        !quotedItem ||
        quotedItem.quantity !== item.quantity ||
        quote.policyCoordinate !== item.shippingOptionId ||
        normalizeCurrencyIdentity(
          item.sourcePrice?.normalizedCurrency ??
            item.sourcePrice?.currency ??
            item.currency
        ) !== quotedItem?.currency ||
        item.shippingAllocatedCostSats === undefined
      ) {
        context.addIssue({
          code: "custom",
          path: ["shippingPolicyQuote"],
          message: "Shipping quote must match this shipped order item.",
        })
      }
    } else if (item.shippingAllocatedCostSats !== undefined) {
      context.addIssue({
        code: "custom",
        path: ["shippingAllocatedCostSats"],
        message: "Allocated shipping requires a policy quote.",
      })
    }
    if (!item.fulfillment) return
    if ((item.fulfillment.type === "digital") !== (item.format === "digital")) {
      context.addIssue({
        code: "custom",
        path: ["fulfillment", "type"],
        message: "Fulfillment type must match the signed product format.",
      })
    }
  })

export type OrderItemSchema = z.infer<typeof orderItemSchema>

/**
 * Conduit MVP order payload (sent as JSON in a NIP-17 wrapped kind-16 rumor).
 *
 * Note: This is an internal schema for our MVP flow; interop parsing should be best-effort.
 */
export const orderSchema = z
  .object({
    id: z.string(),
    merchantPubkey: z.string(),
    buyerPubkey: z.string(),
    buyerIdentityKind: orderBuyerIdentityKindSchema.optional(),
    items: z.array(orderItemSchema).min(1),
    subtotal: z.number().min(0),
    currency: z.string(),
    shippingCostSats: z.number().int().min(0).optional(),
    shippingCostStatus: z
      .enum(["not_required", "included", "priced", "manual"])
      .optional(),
    shippingAddress: shippingAddressSchema.optional(),
    guestContact: orderGuestContactSchema.optional(),
    note: z.string().max(2000).optional(),
    createdAt: z.number(),
  })
  .superRefine((order, context) => {
    const policyGroups = new Map<string, typeof order.items>()
    for (const item of order.items) {
      if (!item.shippingPolicyQuote) continue
      const key = item.shippingPolicyQuote.policyCoordinate
      const group = policyGroups.get(key) ?? []
      group.push(item)
      policyGroups.set(key, group)
    }
    const merchantTableCoordinate = `${EVENT_KINDS.SHIPPING_OPTION}:${order.merchantPubkey.toLowerCase()}:${MERCHANT_SHIPPING_POLICY_D_TAG}`
    const pricedShipping =
      order.shippingCostStatus !== "manual" &&
      (order.shippingCostSats !== undefined ||
        order.shippingCostStatus === "priced" ||
        order.shippingCostStatus === "included")
    for (const [index, item] of order.items.entries()) {
      if (
        item.shippingPolicyQuote ||
        item.format !== "physical" ||
        (item.fulfillment && item.fulfillment.type !== "shipping")
      )
        continue
      const group = policyGroups.get(item.shippingOptionId ?? "")
      if (group) group.push(item)
      else if (
        pricedShipping &&
        item.shippingOptionId === merchantTableCoordinate
      )
        context.addIssue({
          code: "custom",
          path: ["items", index, "shippingPolicyQuote"],
          message:
            "Priced table shipping requires a quote for every shipped item.",
        })
    }
    for (const group of policyGroups.values()) {
      const quote = group[0]!.shippingPolicyQuote!
      const country = order.shippingAddress?.country.trim().toUpperCase()
      const subdivision = normalizeShippingPolicySubdivision(
        country ?? "",
        order.shippingAddress?.state
      )
      const postalCode = order.shippingAddress?.postalCode
        ? normalizeShippingPolicyRegion(order.shippingAddress.postalCode)
        : undefined
      let invalid =
        quote.merchantPubkey !== order.merchantPubkey.toLowerCase() ||
        quote.destination.country !== country ||
        quote.destination.subdivision !== subdivision ||
        quote.destination.postalCode !== postalCode ||
        group.length !== quote.items.length ||
        group.some(
          (item) =>
            !item.shippingPolicyQuote ||
            !hasSameShippingPolicyQuote(item.shippingPolicyQuote, quote) ||
            item.shippingAllocatedCostSats === undefined
        )
      for (const quoted of quote.items) {
        const line = group.find((item) => item.productId === quoted.productId)
        if (!line || line.quantity !== quoted.quantity) {
          invalid = true
          continue
        }
        try {
          const unitMinor = shippingMoneyToMinorUnits(
            line.sourcePrice?.amount ?? line.priceAtPurchase,
            line.sourcePrice?.currency ?? line.currency
          )
          if (unitMinor * line.quantity !== quoted.subtotalMinor) invalid = true
        } catch {
          invalid = true
        }
      }
      const groupAllocation = group.reduce(
        (sum, item) => sum + (item.shippingAllocatedCostSats ?? 0),
        0
      )
      let expectedAllocation = quote.amountSats
      if (expectedAllocation === undefined) {
        try {
          // Historical native Bitcoin amounts are exact; legacy fiat quotes
          // remain readable but cannot establish an automatic settlement amount.
          expectedAllocation = convertShippingMinor(
            quote.amountMinor,
            quote.currency,
            "SATS"
          )
        } catch {
          invalid = true
        }
      }
      if (
        !Number.isSafeInteger(groupAllocation) ||
        groupAllocation !== expectedAllocation
      )
        invalid = true
      if (invalid)
        context.addIssue({
          code: "custom",
          path: ["items"],
          message:
            "Shipping quote group or destination does not match the order.",
        })
    }
    if (policyGroups.size > 0) {
      const allocated = order.items.reduce(
        (sum, item) =>
          sum +
          (item.shippingAllocatedCostSats ??
            (item.shippingCostSats ?? 0) * item.quantity),
        0
      )
      if (
        !Number.isSafeInteger(allocated) ||
        allocated !== order.shippingCostSats
      )
        context.addIssue({
          code: "custom",
          path: ["shippingCostSats"],
          message: "Shipping allocations must match the order shipping total.",
        })
    }
    if (order.buyerIdentityKind === "guest_ephemeral" && !order.guestContact) {
      context.addIssue({
        code: "custom",
        path: ["guestContact"],
        message: "Guest orders require a recovery contact.",
      })
    }
    if (
      order.buyerIdentityKind === "guest_ephemeral" &&
      order.guestContact &&
      (!order.guestContact.email || !order.guestContact.phone)
    ) {
      context.addIssue({
        code: "custom",
        path: ["guestContact"],
        message: "Guest orders require both email and phone.",
      })
    }
    if (order.guestContact && order.buyerIdentityKind !== "guest_ephemeral") {
      context.addIssue({
        code: "custom",
        path: ["guestContact"],
        message:
          "Guest contact metadata requires an explicit ephemeral guest identity.",
      })
    }
  })

export type OrderSchema = z.infer<typeof orderSchema>

/**
 * Kind-16 message types used in MVP order conversations.
 */
export const orderMessageTypeSchema = z.enum([
  "order",
  "payment_request",
  "status_update",
  "shipping_update",
  "receipt",
  "message",
  "payment_proof",
])

export type OrderMessageTypeSchema = z.infer<typeof orderMessageTypeSchema>

/**
 * MVP order status updates sent over NIP-17.
 */
/** Canonical status values for Conduit emitters and presentation. */
export const KNOWN_ORDER_STATUSES = [
  "pending",
  "invoiced",
  "paid",
  "accepted",
  "processing",
  "shipped",
  "complete",
  "delivered",
  "cancelled",
  "refund_requested",
] as const

export const orderStatusEnum = z.enum(KNOWN_ORDER_STATUSES)

export type KnownOrderStatus = z.infer<typeof orderStatusEnum>

const knownOrderStatusSet: ReadonlySet<string> = new Set(KNOWN_ORDER_STATUSES)

export function isKnownOrderStatus(value: string): value is KnownOrderStatus {
  return knownOrderStatusSet.has(value)
}

/** Accepts known statuses and any unknown string for forward-compatibility. */
export const orderStatusSchema = z.union([orderStatusEnum, z.string().min(1)])

export type OrderStatusSchema = z.infer<typeof orderStatusSchema>

export const paymentRequestMessageSchema = z.object({
  invoice: z.string().min(1),
  amount: z.number().min(0).optional(),
  currency: z.string().min(1).optional(),
  note: z.string().max(2000).optional(),
})

export type PaymentRequestMessageSchema = z.infer<
  typeof paymentRequestMessageSchema
>

export const statusUpdateMessageSchema = z.object({
  status: orderStatusSchema,
  note: z.string().max(2000).optional(),
  /** Event id of the merchant cancellation this correction reopens. */
  reopens: hex64Schema.optional(),
})

export type StatusUpdateMessageSchema = z.infer<
  typeof statusUpdateMessageSchema
>

export const shippingUpdateMessageSchema = z.object({
  carrier: z.string().min(1).optional(),
  trackingNumber: z.string().min(1).optional(),
  trackingUrl: z.string().url().optional(),
  note: z.string().max(2000).optional(),
})

export type ShippingUpdateMessageSchema = z.infer<
  typeof shippingUpdateMessageSchema
>

export const receiptMessageSchema = z.object({
  note: z.string().max(2000).optional(),
})

export type ReceiptMessageSchema = z.infer<typeof receiptMessageSchema>

export const conversationMessageSchema = z.object({
  note: z.string().min(1).max(2000),
})

export type ConversationMessageSchema = z.infer<
  typeof conversationMessageSchema
>

export const paymentProofActionSchema = z.enum([
  "zap",
  "private_checkout",
  "invoice",
  "external_invoice",
])

export const paymentProofDeliveryStatusSchema = z.enum([
  "pending",
  "sent",
  "retry_needed",
])

export const paymentProofSourceSchema = z.enum([
  "wallet",
  "nwc",
  "webln",
  "external",
  "buyer",
])

export const paymentProofVerificationStateSchema = z.enum([
  "buyer_evidence_received",
  "verified",
  "needs_merchant_verification",
  "verification_failed",
  "disputed",
])

export const paymentProofVerificationSchema = z
  .object({
    state: z
      .union([paymentProofVerificationStateSchema, z.string().min(1)])
      .default("buyer_evidence_received"),
    checkedAt: z.number().optional(),
    checks: z.array(z.string()).default([]),
  })
  .passthrough()

/**
 * Payment proof message -- sent by the buyer after a successful Lightning payment.
 *
 * This parser schema is deliberately tolerant so older or foreign proof
 * messages can render as degraded evidence instead of crashing order views.
 * Conduit-emitted v1 proofs should be created through the strict shared builder.
 */
export const paymentProofMessageSchema = z
  .object({
    version: z.number().int().min(1).optional(),
    orderId: z.string().optional(),
    rail: z.string().min(1).optional(),
    action: z.string().min(1).optional(),
    amount: z.number().min(0).optional(),
    amountMsats: z.number().int().min(0).optional(),
    currency: z.string().min(1).optional(),
    /** BOLT11 invoice that was paid, when available. */
    invoice: z.string().min(1).optional(),
    /** Payment preimage returned by the wallet, when available. */
    preimage: z.string().min(1).optional(),
    /** Payment hash, if returned by the wallet. */
    paymentHash: z.string().min(1).optional(),
    /** Fees paid in msats, if returned by the wallet. */
    feeMsats: z.number().optional(),
    zapRequestId: z.string().min(1).optional(),
    zapReceiptId: z.string().min(1).optional(),
    source: z.string().min(1).optional(),
    proofDeliveryStatus: z.string().min(1).optional(),
    verification: paymentProofVerificationSchema.optional(),
    /** Human-readable note. */
    note: z.string().max(2000).optional(),
  })
  .passthrough()

export type PaymentProofMessageSchema = z.infer<
  typeof paymentProofMessageSchema
>

export type PaymentProofActionSchema = z.infer<typeof paymentProofActionSchema>

export type PaymentProofDeliveryStatusSchema = z.infer<
  typeof paymentProofDeliveryStatusSchema
>

export type PaymentProofSourceSchema = z.infer<typeof paymentProofSourceSchema>

export type PaymentProofVerificationStateSchema = z.infer<
  typeof paymentProofVerificationStateSchema
>
