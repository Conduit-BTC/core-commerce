import type { ConduitAppId } from "../protocol/kernel"
import type { ShippingOptionEventDraft } from "../protocol/shipping/model"
import {
  buildShippingPolicyEventDraft as buildShippingPolicyEventDraftFor,
  type ShippingPolicy,
} from "../protocol/shipping/shipping-policy-model"
import { getConduitNip89AppDefinition } from "./nip89"

// The shipping policy schema and codec are in
// protocol/shipping/shipping-policy-model.ts, where the draft builder takes
// the app's NIP-89 identity as an argument. This entry point keeps the old
// signature, which names a first-party app by id.
export * from "../protocol/shipping/shipping-policy-model"

export function buildShippingPolicyEventDraft(input: {
  policy: ShippingPolicy
  clientAppId?: ConduitAppId
}): ShippingOptionEventDraft {
  return buildShippingPolicyEventDraftFor({
    policy: input.policy,
    clientApp: input.clientAppId
      ? getConduitNip89AppDefinition(input.clientAppId)
      : undefined,
  })
}
