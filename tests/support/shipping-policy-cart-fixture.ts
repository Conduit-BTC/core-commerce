/**
 * A cart whose physical lines ship under the merchant's weight-table
 * shipping policy, made the way the shop makes it: a disposable merchant
 * key signs the policy and the listings, each is admitted as a relay read
 * admits it, the policy is parsed as the option read returns it, cart lines
 * come from `createCartItemFromProduct`, and `prepareCartFulfillment` (what
 * the checkout offer runs) attaches the signed quote for the destination.
 * Offline; nothing is published. A test may pass its own merchant key.
 */
import { finalizeEvent, getPublicKey } from "nostr-tools/pure"
import {
  admitPublicEvent,
  buildProductListingEventDraft,
  buildShippingPolicyEventDraft,
  createCartItemFromProduct,
  getMerchantShippingPolicyCoordinate,
  parseProductEvent,
  parseShippingOptionEvent,
  parseShippingPolicy,
  prepareCartFulfillment,
  productSchema,
  type CartItem,
  type ParsedShippingOption,
} from "../../packages/core/src/internal"

const secret = new Uint8Array(32).fill(73)
export const policyMerchant = getPublicKey(secret)
const createdAt = Math.floor(Date.now() / 1000) - 3_600

/** US only. Up to 500 g: 20 sats; up to 2 kg: 50 sats. */
export async function signedPolicyOption(
  key = secret
): Promise<ParsedShippingOption> {
  const policy = parseShippingPolicy({
    version: 2,
    title: "Weight table",
    originCountry: "US",
    currency: "SATS",
    domestic: {
      rules: [
        {
          country: "US",
          bands: [
            { maxWeightGrams: 500, priceMinor: 20 },
            { maxWeightGrams: 2_000, priceMinor: 50 },
          ],
        },
      ],
    },
    international: null,
  })
  const admission = await admitPublicEvent(
    finalizeEvent(
      { ...buildShippingPolicyEventDraft({ policy }), created_at: createdAt },
      key
    )
  )
  if (admission.status !== "verified") throw new Error("Policy refused")
  const option = parseShippingOptionEvent(admission.event)
  if (!option?.shippingPolicy) throw new Error("Policy unparsed")
  // What the option read reports for a revision it observed now.
  return { ...option, readSource: "relay" }
}

/** A signed listing; physical ones ship under the policy above. */
export async function policyListing(input: {
  dTag: string
  price: number
  format: "physical" | "digital"
  weightGrams?: number
  /** A shipping option the listing names instead of the policy. */
  shippingOptionId?: string
  stock?: number
  key?: Uint8Array
}) {
  const key = input.key ?? secret
  const merchant = getPublicKey(key)
  const product = productSchema.parse({
    id: `30402:${merchant}:${input.dTag}`,
    pubkey: merchant,
    title: input.dTag,
    price: input.price,
    currency: "SATS",
    format: input.format,
    ...(input.format === "physical"
      ? {
          shippingWeightGrams: input.weightGrams ?? 100,
          shippingOptionId:
            input.shippingOptionId ??
            getMerchantShippingPolicyCoordinate(merchant),
        }
      : {}),
    ...(input.stock === undefined ? {} : { stock: input.stock }),
    createdAt: createdAt * 1_000,
    updatedAt: createdAt * 1_000,
  })
  const admission = await admitPublicEvent(
    finalizeEvent(
      {
        ...buildProductListingEventDraft({ product, dTag: input.dTag }),
        created_at: createdAt,
      },
      key
    )
  )
  if (admission.status !== "verified") throw new Error("Product refused")
  return parseProductEvent(admission.event)
}

export const US = { country: "US", postalCode: "10001" }

/** Cart lines prepared for `destination` against the signed policy. */
export async function preparedPolicyCart(
  lines: Array<{
    listing: Awaited<ReturnType<typeof policyListing>>
    quantity: number
  }>,
  destination = US,
  key = secret
): Promise<CartItem[]> {
  const option = await signedPolicyOption(key)
  return prepareCartFulfillment(
    lines.map(({ listing, quantity }) => ({
      ...createCartItemFromProduct(listing),
      quantity,
    })),
    [option],
    destination
  ).items
}
