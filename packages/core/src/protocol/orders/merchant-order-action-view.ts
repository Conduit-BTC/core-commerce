import type { MerchantOrderAction } from "./order-status"

export type MerchantOrderNextStep =
  "primary_action" | "invoice" | "shipping" | "out_of_band_payment" | null

interface MerchantOrderActionViewInput {
  actions: MerchantOrderAction[]
  canSendInvoice: boolean
  canRecordShipping: boolean
  canRequestPaymentOutOfBand: boolean
  fulfillmentActionsAuthorized?: boolean
}

export interface MerchantOrderActionView {
  primaryButtonActions: MerchantOrderAction[]
  destructiveActions: MerchantOrderAction[]
  nextStep: MerchantOrderNextStep
  hasNextStep: boolean
}

export interface MerchantPaymentConfirmationSelection {
  id: string
  orderId: string
}

export interface MerchantPaymentConfirmationTarget {
  conversationId: string
  orderId: string
}

export function captureMerchantPaymentConfirmationTarget(
  selected: MerchantPaymentConfirmationSelection
): MerchantPaymentConfirmationTarget {
  return {
    conversationId: selected.id,
    orderId: selected.orderId,
  }
}

export function resolveMerchantPaymentConfirmationSelection<
  T extends MerchantPaymentConfirmationSelection,
>({
  target,
  selected,
  actions,
}: {
  target: MerchantPaymentConfirmationTarget | null
  selected: T | null
  actions: ReadonlyArray<Pick<MerchantOrderAction, "action" | "status">>
}): T | null {
  if (
    !target ||
    !selected ||
    selected.id !== target.conversationId ||
    selected.orderId !== target.orderId
  ) {
    return null
  }

  return actions.some(
    (action) => action.action === "confirm_payment" && action.status === "paid"
  )
    ? selected
    : null
}

export function buildMerchantOrderActionView({
  actions,
  canSendInvoice,
  canRecordShipping,
  canRequestPaymentOutOfBand,
  fulfillmentActionsAuthorized = true,
}: MerchantOrderActionViewInput): MerchantOrderActionView {
  const primaryButtonActions = actions.filter(
    (action) =>
      action.kind === "primary" &&
      action.action !== "record_shipment" &&
      (fulfillmentActionsAuthorized || action.action !== "complete")
  )
  const destructiveActions = actions.filter(
    (action) => action.kind === "destructive"
  )
  const nextStep: MerchantOrderNextStep =
    primaryButtonActions.length > 0
      ? "primary_action"
      : canRecordShipping && fulfillmentActionsAuthorized
        ? "shipping"
        : canSendInvoice
          ? "invoice"
          : canRequestPaymentOutOfBand
            ? "out_of_band_payment"
            : null

  return {
    primaryButtonActions,
    destructiveActions,
    nextStep,
    hasNextStep: nextStep !== null,
  }
}

export function isMerchantOrderActionSurfacePending(states: {
  generateInvoice: boolean
  sendInvoice: boolean
  advanceStatus: boolean
  recordShipping: boolean
}): boolean {
  return Object.values(states).some(Boolean)
}
