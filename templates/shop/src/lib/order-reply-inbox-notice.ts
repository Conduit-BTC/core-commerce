import { config, type InboxDeclarationStatus } from "@conduit-markets/core"

/**
 * Merchant replies (accepted, invoice, shipped) are private messages sent to
 * the buyer's declared inbox. Returns the buyer-facing notice for an account
 * whose inbox is not confirmed ready, or null when nothing needs saying.
 */
export function getOrderReplyInboxNotice(
  status: InboxDeclarationStatus
): string | null {
  switch (status) {
    case "loading":
    case "ready":
      return null
    case "not_observed":
    case "signed_empty":
    case "malformed":
      return "Private messaging is not set up for this account. Merchant replies to your orders may not reach you until it is."
    case "lookup_partial":
    case "lookup_unavailable":
      return `${config.app.name} could not confirm that private messaging is set up for this account. Merchant replies to your orders may not reach you until it is.`
  }
}
