import {
  getOrderPaymentAddressReplacementAdmission,
  getOrderPaymentTargetReplacementAdmission,
} from "../../protocol/checkout/order-lifecycle-rules"
import { getProfiles } from "../catalog/commerce"
import {
  getProfilePaymentAddress,
  hasFreshProfilePaymentAddress,
} from "../../protocol/identity/profile-frontier"
import { normalizePubkey } from "../../protocol/kernel/pubkey"
import type { OrderLifecycle } from "../../protocol/checkout/model"
import { getMerchantProfileAuthenticatedPubkey } from "../../protocol/identity/merchant-trust-context"
import {
  assessOrderPaymentAddress,
  type OrderPaymentAddressUpdate,
} from "../../protocol/checkout/order-payment-address"

type OrderPaymentAddressAuthority = {
  accountPubkey?: string | null
  authenticatedPubkey?: string | null
  shouldContinue?: () => boolean
}

type OrderPaymentAddressDependencies = {
  getProfiles: typeof getProfiles
}

type OrderPaymentAddressCheck =
  | {
      status:
        | "unchanged"
        | "unavailable"
        | "not_eligible"
        | "current_address_unusable"
        | "current_address_changed"
        | "current_profile_unheld"
    }
  | { status: "updated"; update: OrderPaymentAddressUpdate }

/** Check current signed payment evidence without changing the saved order. */
export async function checkOrderPaymentAddressUpdate(
  lifecycle: OrderLifecycle,
  authority: OrderPaymentAddressAuthority,
  dependencyOverrides: Partial<OrderPaymentAddressDependencies> = {}
): Promise<OrderPaymentAddressCheck> {
  return checkOrderPaymentAddress(
    lifecycle,
    authority,
    dependencyOverrides,
    true
  )
}

/** Check signed address evidence for renewing a retained manual invoice. */
export async function checkOrderPaymentAddressForRenewal(
  lifecycle: OrderLifecycle,
  authority: OrderPaymentAddressAuthority,
  dependencyOverrides: Partial<OrderPaymentAddressDependencies> = {}
): Promise<OrderPaymentAddressCheck> {
  return checkOrderPaymentAddress(
    lifecycle,
    authority,
    dependencyOverrides,
    false
  )
}

async function checkOrderPaymentAddress(
  lifecycle: OrderLifecycle,
  authority: OrderPaymentAddressAuthority,
  dependencyOverrides: Partial<OrderPaymentAddressDependencies>,
  requireReplacementAdmission: boolean
): Promise<OrderPaymentAddressCheck> {
  const assertCurrentSession = () => {
    if (authority.shouldContinue?.() === false) {
      throw new Error(
        "The connected account changed. Check the merchant payment address again."
      )
    }
  }
  assertCurrentSession()
  // Every ordinary retry must inspect current authority, even when retained
  // payment evidence prevents replacing the saved destination.
  if (
    (requireReplacementAdmission &&
      getOrderPaymentTargetReplacementAdmission(lifecycle) !== "replaceable") ||
    !lifecycle.merchantLightningAddress?.trim()
  ) {
    return { status: "not_eligible" }
  }

  const merchantPubkey = normalizePubkey(lifecycle.merchantPubkey)
  if (!merchantPubkey) return { status: "unavailable" }
  const snapshot = {
    orderId: lifecycle.orderId,
    merchantPubkey: lifecycle.merchantPubkey,
    previousAddress: lifecycle.merchantLightningAddress,
    expectedUpdatedAt: lifecycle.updatedAt,
  }
  let result: Awaited<ReturnType<typeof getProfiles>>
  try {
    result = await (dependencyOverrides.getProfiles ?? getProfiles)({
      pubkeys: [merchantPubkey],
      accountPubkey: authority.accountPubkey,
      authenticatedPubkey: getMerchantProfileAuthenticatedPubkey(
        merchantPubkey,
        authority.authenticatedPubkey
      ),
      shouldContinue: authority.shouldContinue,
      skipCache: true,
      requireCompleteEvidence: true,
      evidenceScope: "payment",
      priority: "visible",
    })
  } catch {
    assertCurrentSession()
    return { status: "unavailable" }
  }
  assertCurrentSession()

  const context = result.profileContexts[merchantPubkey]
  const assessment = assessOrderPaymentAddress(
    context,
    merchantPubkey,
    snapshot.previousAddress
  )
  if (
    assessment === "current_address_unusable" ||
    assessment === "current_profile_unheld" ||
    assessment === "unavailable"
  ) {
    return { status: assessment }
  }
  const hasPositiveAddress = hasFreshProfilePaymentAddress(context)
  const address = getProfilePaymentAddress(context)
  const newAddress = (address ?? "").toLowerCase()
  const previousAddress = snapshot.previousAddress.trim().toLowerCase()
  if (!hasPositiveAddress) {
    if (assessment === "current_address_changed") {
      return { status: "current_address_changed" }
    }
    return { status: "unavailable" }
  }
  if (newAddress === previousAddress) {
    return { status: "unchanged" }
  }
  if (
    requireReplacementAdmission &&
    getOrderPaymentAddressReplacementAdmission(lifecycle) !== "replaceable"
  ) {
    return { status: "current_address_changed" }
  }
  return { status: "updated", update: { ...snapshot, newAddress } }
}
