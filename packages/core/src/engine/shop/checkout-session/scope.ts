// The checkout as the screen rendered it, handed to the checkout workflow:
// the purchase and form, the buyer session and its fences, the payment
// choice, the screen updates the workflow makes, and dependency overrides
// for tests. The screen builds one every render, so each send runs with the
// values of the render that started it.
import type {
  CartAvailabilityReadDecision,
  CartItem,
  CartProductAvailability,
  CartPublicZapPolicy,
  CartPurchaseGroup,
} from "../../../protocol/cart/cart-model"
import type { Product } from "../../../protocol/catalog/model"
import type { CheckoutEligibility } from "../../../protocol/checkout/checkout-eligibility"
import type {
  CheckoutForm,
  CheckoutStep,
} from "../../../protocol/checkout/checkout-form"
import type {
  CheckoutShippingCostSummary,
  CheckoutZapMode,
} from "../../../protocol/checkout/checkout-payment"
import type { LnurlPayMetadata } from "../../../protocol/checkout/lightning-invoice"
import type { MerchantPaymentProfileState } from "../../../protocol/checkout/merchant-payment-readiness"
import type { CheckoutPaymentTarget } from "../../../protocol/checkout/payment-rails"
import type { AuthSignerReadiness } from "../../../protocol/identity/auth-connection"
import type { AuthMethod } from "../../../protocol/identity/auth-session"
import type { PricingRateInput } from "../../../protocol/pricing"
import type { getProfiles } from "../../catalog/commerce"
import type { getShippingOptionsByCoordinates } from "../../catalog/shipping"
import type { AccountSigner } from "../../ports/nostr-event-signer"
import type { WalletDescriptor } from "../../wallet/index"
import type { runOrderPayment } from "../order-payment-service"
import type { publishBuyerOrderMessage } from "../order-publish"
import type { BuyerOrderCart } from "../order-tracking/index"
import type { findCheckoutOrderRecoveryForPurchase } from "./order-attempt"
import type { CheckoutWalletState } from "./wallet-state"

/** The router's navigate, as checkout calls it after an order is sent. */
export type CheckoutNavigate = (options: {
  to: "/orders"
  search: { order: string; counterparty: string; focus?: "payment" }
  replace: true
}) => Promise<void>

/** What the cart readiness refresh returns: stock, the listings read and the read decision. */
export type CheckoutAvailabilityRefresh = {
  availability: CartProductAvailability[]
  products: Product[]
  decision: CartAvailabilityReadDecision
}

/** The checkout as the screen rendered it, its fences and screen updates. */
export interface CheckoutScope {
  selectedMerchant: string | undefined
  selectedPurchase: CartPurchaseGroup | undefined
  /** The purchase's cart lines as saved. */
  rawCheckoutItems: CartItem[]
  /** The same lines with shipping prepared for the destination. */
  checkoutItems: CartItem[]
  form: CheckoutForm
  signedBuyerPubkey: string | null
  draftOwnerIdentity: string | null
  signer: AccountSigner | null
  authSignerReadiness: AuthSignerReadiness
  signerBlockedMessage: string | null
  authMethod: AuthMethod | null
  /** The auth generation this render saw. */
  authGeneration: number
  /** The live auth generation. */
  authGenerationRef: { readonly current: number }
  shouldContinueBuyerSession: () => boolean
  getCheckoutReferralScope: () => string | undefined
  payNowOffered: boolean
  orderFirstOffered: boolean
  signInRequiredForCheckout: boolean
  isGuestCheckout: boolean
  checkoutRecoveryIsChecking: boolean
  checkoutRecoveryBlockingMessage: string | null
  checkoutEvidenceIsChecking: boolean
  hasUnpricedCheckoutItems: boolean
  checkoutShippingCost: CheckoutShippingCostSummary
  eligibility: Pick<
    CheckoutEligibility,
    "shippingEligibleForFastCheckout" | "fastEligibilityInput"
  >
  merchantTrust: { profileEvidenceState: MerchantPaymentProfileState }
  /** The merchant Lightning address the screen rendered. */
  merchantLud16: string | undefined
  selectedZapMode: CheckoutZapMode
  publicZapPolicy: CartPublicZapPolicy
  zapContent: string
  zapContentEdited: boolean
  selectedPaymentTarget: CheckoutPaymentTarget
  selectedPaymentTargetIsStale: boolean
  selectedWallet: WalletDescriptor | null
  wallet: CheckoutWalletState
  weblnAvailable: boolean
  shopperPricing: { formatSatsAmount: (sats: number) => { primary: string } }
  /** The BTC rate query: its data and a refetch. */
  rateQuery: {
    data?: PricingRateInput
    refetch: () => Promise<{ data?: PricingRateInput }>
  }
  /** The purchase's stock readiness; refresh re-reads it. */
  availability: { refresh: () => Promise<CheckoutAvailabilityRefresh> }
  cart: BuyerOrderCart
  /** The one send/pay lock, shared with the recovery effect and the hold button. */
  paymentInFlight: { current: boolean }
  setError: (message: string | null) => void
  setStep: (step: CheckoutStep) => void
  setWeblnAvailable: (value: boolean) => void
  /** Marks every field touched, shows the first problem and focuses its input. */
  validateCheckoutDetailsForSubmit: () => boolean
  /** Sets up the buyer's private inbox when missing; never throws. */
  ensureBuyerPrivateInbox: () => Promise<void>
  /**
   * Waits for the seller's inbox lookup checkout started when it opened (the
   * screen says "Finding the seller's inbox…" meanwhile); never throws.
   */
  waitForSellerInbox: () => Promise<void>
  /** LNURL-pay metadata for the address, from the shared cache while fresh. */
  getFreshLnurlMetadata: (lud16: string) => Promise<LnurlPayMetadata>
  hasWebLN: () => boolean
  /** Marks the shipping options read stale so the screen reads them again. */
  refreshShippingOptions: () => void
  navigate: CheckoutNavigate
  deps?: CheckoutSessionDependencies
}

/**
 * Overrides for tests; each call replaces the call of the same name,
 * relayTimeoutMs the relay time limit (CHECKOUT_RELAY_TIMEOUT_MS), and
 * bestEffortLookupMs the cap on the seller inbox wait and order first's
 * fresh profile read (BEST_EFFORT_LOOKUP_MS).
 */
export type CheckoutSessionDependencies = Partial<{
  publishBuyerOrderMessage: typeof publishBuyerOrderMessage
  runOrderPayment: typeof runOrderPayment
  getProfiles: typeof getProfiles
  getShippingOptionsByCoordinates: typeof getShippingOptionsByCoordinates
  findCheckoutOrderRecoveryForPurchase: typeof findCheckoutOrderRecoveryForPurchase
  relayTimeoutMs: number
  bestEffortLookupMs: number
}>
