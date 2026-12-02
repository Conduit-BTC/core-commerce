// The seller's shipping policy form drafts with fresh row ids. The draft rules
// in protocol/shipping/shipping-policy-form.ts take the id source as an
// argument; this module gives them the platform's random UUIDs.
import { config } from "../../config"
import {
  createShippingPolicyDraftWithIds,
  createShippingRuleDraftWithIds,
  shippingPolicyToDraftWithIds,
  type ShippingPolicyDraft,
  type ShippingTableDraft,
} from "../../protocol/shipping/shipping-policy-form"
import type { ShippingPolicy } from "../../protocol/shipping/shipping-policy-model"

const newDraftRowId = () => crypto.randomUUID()

export function createShippingRuleDraft(
  country = ""
): ShippingTableDraft["rules"][number] {
  return createShippingRuleDraftWithIds(newDraftRowId, country)
}

export function createShippingPolicyDraft(): ShippingPolicyDraft {
  return createShippingPolicyDraftWithIds(
    newDraftRowId,
    config.listing.defaultCurrency
  )
}

export function shippingPolicyToDraft(
  policy: ShippingPolicy
): ShippingPolicyDraft {
  return shippingPolicyToDraftWithIds(policy, newDraftRowId)
}
