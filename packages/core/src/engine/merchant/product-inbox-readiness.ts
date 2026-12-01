import type { EnsurePrivateInboxOutcome } from "../account/private-inbox-setup"
import type { InboxDeclarationStatus } from "../../protocol/messaging/inbox-declaration-resolution"

function needsProductInboxPublishGuidance(
  status: InboxDeclarationStatus,
  existingProduct: boolean,
  readinessCheckEnabled: boolean
): boolean {
  return readinessCheckEnabled && !existingProduct && status !== "ready"
}

type ProductInboxPublishStep = "publish" | "setup_inbox" | "guidance"

/**
 * A first listing with no private inbox anywhere sets one up automatically.
 * Incomplete lookups and declarations needing repair keep the guidance.
 */
export function getProductInboxPublishStep(
  status: InboxDeclarationStatus,
  existingProduct: boolean,
  readinessCheckEnabled: boolean
): ProductInboxPublishStep {
  if (
    !needsProductInboxPublishGuidance(
      status,
      existingProduct,
      readinessCheckEnabled
    )
  ) {
    return "publish"
  }
  return status === "not_observed" ? "setup_inbox" : "guidance"
}

/** Anything else falls back to the guidance, which still allows publishing. */
export function privateInboxSetupAllowsPublish(
  outcome: EnsurePrivateInboxOutcome
): boolean {
  return outcome.status === "created" || outcome.status === "already_ready"
}
