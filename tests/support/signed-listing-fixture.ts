/**
 * Shared fixture for tests that need listings as relays deliver them: a
 * disposable merchant key signs kind-30402 products, a weight-table shipping
 * policy and fixed kind-30406 shipping options, and each event is admitted
 * the way a relay read admits it. Offline; nothing is published.
 */
import { finalizeEvent, getPublicKey } from "nostr-tools/pure"
import {
  admitPublicEvent,
  buildFixedShippingOptionEventDraft,
  buildProductListingEventDraft,
  buildShippingPolicyEventDraft,
  createCartItemFromProduct,
  getMerchantShippingPolicyCoordinate,
  getProductShippingOptionAddress,
  parseProductEvent,
  parseShippingOptionEvent,
  parseShippingPolicy,
  productSchema,
  type CartItem,
} from "../../packages/core/src/internal"

// Disposable deterministic identity for signed offline fixtures only.
const secret = new Uint8Array(32).fill(17)
export const merchant = getPublicKey(secret)
const createdAt = 1_800_000_000

export async function signedShippingFixture() {
  const policy = parseShippingPolicy({
    version: 2,
    title: "Domestic fixture",
    originCountry: "US",
    currency: "SATS",
    domestic: {
      rules: [
        {
          country: "US",
          bands: [{ maxWeightGrams: 1_000, priceMinor: 25 }],
        },
      ],
    },
    international: null,
  })
  const policyAdmission = await admitPublicEvent(
    finalizeEvent(
      { ...buildShippingPolicyEventDraft({ policy }), created_at: createdAt },
      secret
    )
  )
  if (policyAdmission.status !== "verified") throw new Error("Policy refused")
  const policyEvent = policyAdmission.event
  const policyCoordinate = getMerchantShippingPolicyCoordinate(merchant)
  const product = productSchema.parse({
    id: `30402:${merchant}:physical-fixture`,
    pubkey: merchant,
    title: "Physical fixture",
    price: 100,
    currency: "SATS",
    shippingWeightGrams: 100,
    shippingWeightAllowanceGrams: 20,
    shippingHandling: {
      amount: 3,
      currency: "SATS",
      normalizedCurrency: "SATS",
    },
    shippingOptionId: policyCoordinate,
    createdAt: createdAt * 1_000,
    updatedAt: createdAt * 1_000,
  })
  const productAdmission = await admitPublicEvent(
    finalizeEvent(
      {
        ...buildProductListingEventDraft({ product, dTag: "physical-fixture" }),
        created_at: createdAt,
      },
      secret
    )
  )
  if (productAdmission.status !== "verified") throw new Error("Product refused")
  const productEvent = productAdmission.event
  const parsed = parseProductEvent(productEvent)
  const input = {
    policy,
    policyCoordinate,
    policyEventId: policyEvent.id,
    policyCreatedAt: policyEvent.created_at,
    merchantPubkey: merchant,
    policyEvent,
    items: [
      {
        productId: parsed.id,
        productEventId: productEvent.id,
        productCreatedAt: productEvent.created_at,
        productEvent,
        quantity: 2,
        weightGrams: parsed.shippingWeightGrams,
        shippingWeightAllowanceGrams: parsed.shippingWeightAllowanceGrams,
        shippingHandling: parsed.shippingHandling,
        currency: "SATS",
        subtotalMinor: 200,
      },
    ],
    destination: { country: "US" },
  }
  return { input, parsed, productEvent }
}

/** One product as a relay read returns it, and the bytes it was parsed from. */
export type SignedListing = Awaited<ReturnType<typeof signedListing>>

/**
 * A kind-30402 listing signed by the fixture merchant and admitted. Physical
 * listings point at their own fixed shipping option (`usOnlyShippingOption`).
 * Sign the same `dTag` again with a later `revision` to model an edited
 * listing.
 */
export async function signedListing(input: {
  dTag: string
  title: string
  price: number
  format: "physical" | "digital"
  stock?: number
  revision?: number
  /** Spec tags on a simple listing: they describe it, nothing to select. */
  specifications?: Array<{ key: string; value: string }>
}) {
  const at = createdAt + (input.revision ?? 0)
  const product = productSchema.parse({
    id: `30402:${merchant}:${input.dTag}`,
    pubkey: merchant,
    title: input.title,
    price: input.price,
    currency: "SATS",
    format: input.format,
    stock: input.stock,
    specifications: input.specifications,
    ...(input.format === "physical"
      ? {
          shippingOptionId: getProductShippingOptionAddress(
            merchant,
            input.dTag
          ),
        }
      : {}),
    createdAt: at * 1_000,
    updatedAt: at * 1_000,
  })
  const admission = await admitPublicEvent(
    finalizeEvent(
      {
        ...buildProductListingEventDraft({ product, dTag: input.dTag }),
        created_at: at,
      },
      secret
    )
  )
  if (admission.status !== "verified") throw new Error("Product refused")
  return { product: parseProductEvent(admission.event), event: admission.event }
}

/**
 * The cart line a buyer gets by adding `quantity` of a listing (the product
 * page and a checkout link build it the same way).
 */
export function cartItem(listing: SignedListing, quantity = 1): CartItem {
  return { ...createCartItemFromProduct(listing.product), quantity }
}

/**
 * The fixed kind-30406 option a physical listing points at: `amount` sats,
 * shipping to the United States only.
 */
export async function usOnlyShippingOption(productDTag: string, amount = 10) {
  const admission = await admitPublicEvent(
    finalizeEvent(
      {
        ...buildFixedShippingOptionEventDraft({
          productDTag,
          intent: {
            kind: "fixed_standard",
            amount,
            currency: "SATS",
            countries: ["US"],
          },
        }),
        created_at: createdAt,
      },
      secret
    )
  )
  if (admission.status !== "verified") throw new Error("Option refused")
  const option = parseShippingOptionEvent(admission.event)
  if (!option) throw new Error("Option unparsed")
  return option
}
