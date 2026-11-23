import type {
  EnsurePrivateInboxOutcome,
  InboxDeclarationStatus,
} from "@conduit/core"

export type ProductInboxGuidanceAction = "continue" | "retry" | "setup" | "wait"

export interface ProductInboxPublishGuidance {
  action: ProductInboxGuidanceAction
  actionLabel: string
  body: string
  title: string
}

export function needsProductInboxPublishGuidance(
  status: InboxDeclarationStatus,
  existingProduct: boolean,
  readinessCheckEnabled: boolean
): boolean {
  return readinessCheckEnabled && !existingProduct && status !== "ready"
}

export type ProductInboxPublishStep = "publish" | "setup_inbox" | "guidance"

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

export const PRODUCT_INBOX_SETUP_PROGRESS: ProductInboxPublishGuidance = {
  action: "wait",
  actionLabel: "Setting up...",
  title: "Setting up your private inbox",
  body: "Buyers send orders as encrypted private messages. Your account has no private inbox yet, so Conduit is adding one on its default relays. Your signer may ask you to approve one relay list. The product is published next.",
}

export function getProductInboxPublishGuidance(
  status: InboxDeclarationStatus
): ProductInboxPublishGuidance {
  switch (status) {
    case "ready":
      return {
        action: "continue",
        actionLabel: "Publish product",
        title: "Private inbox ready",
        body: "Your signed private inbox is ready for encrypted orders and messages.",
      }
    case "loading":
      return {
        action: "retry",
        actionLabel: "Checking...",
        title: "Checking your private inbox",
        body: "We are checking whether buyers and other clients can find the relays you use for encrypted orders and messages.",
      }
    case "not_observed":
      return {
        action: "setup",
        actionLabel: "Set up private inbox",
        title: "Set up your private inbox",
        body: "We did not find a signed private inbox declaration on the shared discovery relays. Set one up so buyers and other clients know where to deliver encrypted orders and messages.",
      }
    case "signed_empty":
      return {
        action: "setup",
        actionLabel: "Restore private inbox",
        title: "Restore your private inbox",
        body: "Your signed private inbox currently lists no relays. Restore it so buyers and other clients know where to deliver encrypted orders and messages.",
      }
    case "malformed":
      return {
        action: "setup",
        actionLabel: "Repair private inbox",
        title: "Repair your private inbox",
        body: "Your signed private inbox declaration does not contain a usable relay. Repair it for more reliable encrypted order and message delivery.",
      }
    case "lookup_partial":
      return {
        action: "retry",
        actionLabel: "Retry check",
        title: "Private inbox check incomplete",
        body: "Some discovery relays did not respond. This does not mean your setup is missing. Retry the check, or publish this product now.",
      }
    case "lookup_unavailable":
      return {
        action: "retry",
        actionLabel: "Retry check",
        title: "Private inbox could not be checked",
        body: "No discovery relay completed the check. This does not mean your setup is missing. Retry when your connection recovers, or publish this product now.",
      }
  }
}
