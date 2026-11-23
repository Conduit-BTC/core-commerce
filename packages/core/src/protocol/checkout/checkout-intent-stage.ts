import type { CheckoutIntentParseResult } from "./checkout-intent"

export type StagedCheckoutIntent = {
  id: string
  createdAt: number
  result: CheckoutIntentParseResult
}
