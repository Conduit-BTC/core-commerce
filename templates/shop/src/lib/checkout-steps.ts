import type { useCheckoutSession } from "@conduit-markets/core"

type CheckoutStep = ReturnType<typeof useCheckoutSession>["step"]

export type CheckoutStepCrumb = { label: string; current: boolean }

/**
 * The checkout's own steps in its breadcrumb: the buyer's details, then
 * sending the order. Checkout opens on the details ("shipping"); once a send
 * was tried ("payment"), and while one runs, sending the order is the current
 * step. A checkout with no details to give (`details` null) has only that one.
 */
export function getCheckoutStepCrumbs(
  step: CheckoutStep,
  details: string | null
): CheckoutStepCrumb[] {
  const sending = step !== "shipping" || details === null
  return [
    ...(details === null ? [] : [{ label: details, current: !sending }]),
    { label: "Send order", current: sending },
  ]
}

/** The line checkout shows while a send runs; null when none runs. */
export function getCheckoutSendStatus(input: {
  step: CheckoutStep
  privateInboxSigning: boolean
  findingSellerInbox: boolean
}): string | null {
  if (input.step !== "signing" && input.step !== "sending") return null
  if (input.privateInboxSigning)
    return "Setting up private messaging so the merchant can reply to you. Approve the relay list in your signer."
  if (input.findingSellerInbox) return "Finding the seller's inbox…"
  return input.step === "signing"
    ? "Confirm the order in your signer. Checkout will continue after approval."
    : "Sending your order to the merchant…"
}
