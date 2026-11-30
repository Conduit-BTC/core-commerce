import {
  AlertCircle,
  AlertTriangle,
  Check,
  KeyRound,
  LoaderCircle,
  ReceiptText,
  ShoppingCart,
  Zap,
} from "lucide-react"
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router"
import {
  SHIPPING_COUNTRIES,
  config,
  formatNpub,
  normalizePubkey,
  normalizePublicMediaUrl,
  pubkeyToNpub,
  useProfile,
  type CommercePriceLike,
  type Profile,
  type PricingRateInput,
  type ShopperPriceDisplay,
  type ShopperPriceDisplayOptions,
  getCartItemKey,
  getCartPurchaseReference,
  isCartProductAvailabilityBlocking,
  type CartProductAvailability,
  getShippingRegionRequirement,
  getValidationErrorFields,
  normalizeCheckoutPhone,
  type ShippingFieldKey,
  type WalletPaymentConstraint,
  buildCheckoutPricingIntent,
  getCheckoutShippingCost,
  type CheckoutZapMode,
  getCheckoutPaymentTargetValue,
  type CheckoutPaymentTarget,
  type CartItem,
  type WalletBalanceState,
  type WalletBudgetState,
  useCheckoutActions,
  useCheckoutIntentImport,
  useCheckoutOffer,
  useCheckoutSession,
} from "@conduit/core"
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  Badge,
  Button,
  Combobox,
  HoldToReleaseButton,
  Input,
  Label,
  Select,
  SelectTrigger,
  SignerRecoveryNotice,
  Textarea,
} from "@conduit/ui"
import {
  MerchantAvatarFallback,
  Nip05TrustIndicator,
  getMerchantDisplayName,
  getProfileNip05,
} from "../components/MerchantIdentity"
import {
  PAYMENT_TARGET_SELECT_TRIGGER_CLASS_NAME,
  PaymentTargetSelectContent,
  PaymentTargetSelectValue,
} from "../components/PaymentTargetSelectContent"
import { CheckoutMerchantPaymentNotice } from "../components/CheckoutMerchantPaymentNotice"
import { SignerSwitch } from "../components/SignerSwitch"
import {
  SHIPPING_EMAIL_ERROR_ID,
  SHIPPING_FIELD_IDS,
  SHIPPING_PHONE_ERROR_ID,
  shippingFieldLabel,
} from "../lib/checkout-validation"

import { formatBalanceFreshness } from "../lib/wallet-readiness"

type PriceFormatter = (
  price: CommercePriceLike,
  options?: ShopperPriceDisplayOptions
) => ShopperPriceDisplay

type CheckoutSearch = {
  merchant?: string
  purchase?: string
  intent?: "zap"
}

/** A message with its fallback, as the checkout hooks render it. */
type CheckoutMessage = Parameters<
  ReturnType<typeof useCheckoutActions>["renderCheckoutMessage"]
>[0]

function getCheckoutPaymentTargetDescription(input: {
  target: CheckoutPaymentTarget
  zapMode: CheckoutZapMode
  walletConstraint: WalletPaymentConstraint | null
  weblnAvailable: boolean
  walletTargetStale: boolean
}): CheckoutMessage {
  const invoiceDescription =
    input.zapMode === "public_zap_as_shopper"
      ? `${config.app.name} will deliver the order and request a shopper-signed public zap invoice.`
      : `${config.app.name} will deliver the order and request a private LNURL invoice.`

  const text = (sentence: string): CheckoutMessage => ({
    text: `${invoiceDescription} ${sentence}`,
    fallback: null,
  })
  if (input.target.type === "manual") {
    return text(
      "The invoice will be shown for manual payment. After paying it, tell the merchant you paid (step 2 on the order)."
    )
  }
  if (input.target.type === "webln") {
    return text(
      input.weblnAvailable
        ? "Your selected browser wallet will ask you to approve the payment."
        : "The selected browser wallet is unavailable now. The payment will remain retryable from Orders."
    )
  }
  if (input.walletTargetStale) {
    return {
      ...text(
        "The previously selected saved wallet is unavailable. Choose another payment target before zap out."
      ),
      fallback: "meanwhile",
    }
  }
  if (input.walletConstraint) {
    return text(
      "Only the selected saved wallet will be used, and it cannot pay this total until the issue below is resolved."
    )
  }
  return text(
    "Only the selected saved wallet will be used for this payment attempt."
  )
}

/** Paying at checkout, named as the selected target does it. */
function payAtCheckoutAction(
  target: CheckoutPaymentTarget,
  isGuestCheckout: boolean
): { title: string; subject: string } {
  return isGuestCheckout || target.type === "manual"
    ? { title: "Pay the invoice with Lightning", subject: "Paying the invoice" }
    : { title: "Zap out with Lightning", subject: "Zap out" }
}

const COUNTRY_COMBOBOX_OPTIONS = SHIPPING_COUNTRIES.map((country) => ({
  value: country.code,
  label: country.name,
  meta: country.code,
  searchText: `${country.code} ${country.name}`,
}))

// ─── Session storage ──────────────────────────────────────────────────────────

// ─── Route ────────────────────────────────────────────────────────────────────

export const Route = createFileRoute("/checkout")({
  validateSearch: (search: Record<string, unknown>): CheckoutSearch => ({
    merchant:
      typeof search.merchant === "string"
        ? (normalizePubkey(search.merchant) ?? search.merchant)
        : undefined,
    purchase: typeof search.purchase === "string" ? search.purchase : undefined,
    intent: search.intent === "zap" ? "zap" : undefined,
  }),
  component: CheckoutEntry,
})

const CHECKOUT_LINK_ERRORS = {
  invalid_intent:
    "This checkout link is invalid. Ask the marketplace for a new link.",
  unsupported_version:
    "This checkout link uses a version Market cannot open yet.",
  merchant_scope_mismatch:
    "These products come from different merchants and need separate checkouts.",
  product_unresolved:
    "A linked product could not be found on the checked relays. Try again later.",
  relay_unavailable:
    "Product availability could not be confirmed from the checked relays. Try again.",
  product_unavailable:
    "A linked product is unavailable or does not have enough stock.",
  incompatible_checkout: "These items need a different checkout link.",
  cart_changed:
    "Your cart changed while this link was opening. Review and try again.",
  navigation_failed:
    "The linked purchase was saved, but checkout could not open. Try again.",
  session_changed:
    "Your account changed while this link was opening. Try again.",
  storage_unavailable:
    "This browser could not safely save the linked purchase. Check browser storage and try again.",
} as const

function CheckoutEntry() {
  const handoff = useCheckoutIntentImport(useNavigate())
  if (handoff.state.status === "idle") return <CheckoutPage />
  return (
    <div className="mx-auto flex min-h-[60vh] max-w-2xl items-center justify-center px-4">
      <section className="w-full rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-8 text-center sm:p-10">
        <h1 className="text-3xl font-semibold text-[var(--text-primary)]">
          {handoff.state.status === "loading"
            ? "Opening linked checkout"
            : handoff.state.status === "conflict"
              ? "Choose your purchase"
              : "Checkout link needs attention"}
        </h1>
        <p className="mt-4 text-sm leading-7 text-[var(--text-secondary)]">
          {handoff.state.status === "loading"
            ? "Checking current signed product details and your cart…"
            : handoff.state.status === "conflict"
              ? "You already have a different purchase for this merchant. Choose which items to use."
              : CHECKOUT_LINK_ERRORS[handoff.state.error]}
        </p>
        {handoff.state.status !== "loading" && (
          <div className="mt-7 flex flex-wrap justify-center gap-3">
            {handoff.state.status === "conflict" ? (
              <Button onClick={() => void handoff.useLinkedItems()}>
                Use linked items
              </Button>
            ) : (
              <Button onClick={handoff.retry}>Try again</Button>
            )}
            <Button variant="outline" onClick={handoff.keepCart}>
              Keep my cart
            </Button>
          </div>
        )}
      </section>
    </div>
  )
}

// ─── Small presentational helpers ────────────────────────────────────────────

function CartIcon({ className = "h-4 w-4" }: { className?: string }) {
  return <ShoppingCart className={className} />
}

function LightningIcon({ className = "h-4 w-4" }: { className?: string }) {
  return <Zap className={className} />
}

function OrderIcon({ className = "h-4 w-4" }: { className?: string }) {
  return <ReceiptText className={className} />
}

function SpinnerIcon({ className = "h-5 w-5" }: { className?: string }) {
  return <LoaderCircle className={className} />
}

function CheckoutWalletReadiness({
  balance,
  budget,
  constraint,
  formatSats,
}: {
  balance: WalletBalanceState
  budget: WalletBudgetState
  constraint: WalletPaymentConstraint | null
  formatSats: (sats: number) => string
}) {
  const balanceValue =
    balance.status === "available" && balance.balanceMsats !== null
      ? formatSats(Math.floor(balance.balanceMsats / 1_000))
      : balance.status === "checking"
        ? "Checking..."
        : balance.status === "error"
          ? "Unable to refresh"
          : balance.status === "unavailable"
            ? "Not advertised"
            : "Not checked yet"
  const balanceFreshness = formatBalanceFreshness(balance.fetchedAt)
  const budgetValue =
    budget.status === "available" && budget.remainingMsats !== null
      ? `${formatSats(Math.floor(budget.remainingMsats / 1_000))} remaining`
      : budget.status === "checking"
        ? "Checking..."
        : budget.status === "error"
          ? "Unable to refresh"
          : budget.status === "unavailable"
            ? null
            : "Not checked yet"

  return (
    <div className="mt-4 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-elevated)] p-4">
      <div className="grid gap-3 text-xs sm:grid-cols-2">
        <div>
          <div className="font-medium text-[var(--text-muted)]">
            Wallet balance
          </div>
          <div className="mt-1 text-sm font-medium text-[var(--text-primary)]">
            {balanceValue}
          </div>
          {balanceFreshness && (
            <div className="mt-1 text-[var(--text-muted)]">
              {balanceFreshness}
            </div>
          )}
        </div>
        {budgetValue && (
          <div>
            <div className="font-medium text-[var(--text-muted)]">
              App budget
            </div>
            <div className="mt-1 text-sm font-medium text-[var(--text-primary)]">
              {budgetValue}
            </div>
            {budget.fetchedAt && (
              <div className="mt-1 text-[var(--text-muted)]">
                {formatBalanceFreshness(budget.fetchedAt)}
              </div>
            )}
          </div>
        )}
      </div>
      {constraint && (
        <div className="mt-4 rounded-[var(--radius-md)] border border-[color-mix(in_srgb,var(--warning)_55%,transparent)] bg-[color-mix(in_srgb,var(--warning)_6%,transparent)] p-3 text-xs leading-5 text-[var(--text-secondary)]">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--warning-text)]" />
            <div>
              <div className="font-medium text-[var(--warning-text)]">
                Automatic wallet payment will be skipped
              </div>
              <div className="mt-1">
                {constraint.detail} We&apos;ll send the order and show a
                Lightning invoice so you can pay manually.
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function CheckoutBreadcrumb({
  current,
  detailsLabel = "Shipping",
  includesShippingStep = true,
  onShippingClick,
}: {
  current: "order" | "shipping" | "send-order"
  detailsLabel?: string
  includesShippingStep?: boolean
  onShippingClick?: () => void
}) {
  const linkClassName =
    "transition-colors hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
  const currentClassName = "text-[var(--text-primary)]"

  return (
    <nav
      aria-label="Breadcrumb"
      className="flex flex-wrap items-center gap-2 text-sm text-[var(--text-secondary)]"
    >
      <Link to="/products" className={linkClassName}>
        Shop
      </Link>
      <span>/</span>
      <Link to="/cart" className={linkClassName}>
        Cart
      </Link>
      {current === "order" && (
        <>
          <span>/</span>
          <span className={currentClassName}>Checkout</span>
        </>
      )}
      {current !== "order" && includesShippingStep && (
        <>
          <span>/</span>
          {current === "send-order" && onShippingClick ? (
            // eslint-disable-next-line no-restricted-syntax -- Legacy control; adopt @conduit/ui when this surface changes.
            <button
              type="button"
              onClick={onShippingClick}
              className={linkClassName}
            >
              {detailsLabel}
            </button>
          ) : (
            <span
              className={current === "shipping" ? currentClassName : undefined}
            >
              {detailsLabel}
            </span>
          )}
        </>
      )}
      {current === "send-order" && (
        <>
          <span>/</span>
          <span className={currentClassName}>Send Order</span>
        </>
      )}
    </nav>
  )
}

function getCountryLabel(code: string): string {
  const country = SHIPPING_COUNTRIES.find((option) => option.code === code)
  return country ? `${country.name} (${country.code})` : code
}

// ─── Order summary sidebar ────────────────────────────────────────────────────

function CheckoutMerchantIdentityLink({
  merchantPubkey,
  merchantProfile,
  merchantName,
  className = "",
}: {
  merchantPubkey: string
  merchantProfile: Profile | undefined
  merchantName: string
  className?: string
}) {
  const merchantNip05 = getProfileNip05(merchantProfile)
  const merchantStoreRef = pubkeyToNpub(merchantPubkey)

  return (
    <Link
      to="/$identityRef"
      params={{ identityRef: merchantStoreRef }}
      className={[
        "flex min-w-0 items-center gap-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-elevated)] p-3 transition-colors hover:border-[var(--text-secondary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface)]",
        className,
      ].join(" ")}
      aria-label={`Visit ${merchantName} merchant page`}
    >
      <Avatar className="size-10 shrink-0 border border-[var(--border)]">
        <AvatarImage src={merchantProfile?.picture} alt={merchantName} />
        <AvatarFallback>
          <MerchantAvatarFallback />
        </AvatarFallback>
      </Avatar>
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="min-w-0 truncate text-base font-semibold text-[var(--text-primary)]">
          {merchantName}
        </span>
        {merchantNip05 ? (
          <Nip05TrustIndicator
            pubkey={merchantPubkey}
            nip05={merchantNip05}
            display="icon"
          />
        ) : null}
      </div>
    </Link>
  )
}

function OrderSummary({
  items,
  merchantPubkey,
  accountPubkey,
  authenticatedPubkey,
  shouldContinue,
  btcUsdRate,
  availabilityByProductId,
  formatPrice,
  className = "",
}: {
  items: CartItem[]
  merchantPubkey: string
  accountPubkey: string | null
  authenticatedPubkey: string | null
  shouldContinue?: () => boolean
  btcUsdRate: PricingRateInput
  availabilityByProductId: ReadonlyMap<string, CartProductAvailability>
  formatPrice: PriceFormatter
  className?: string
}) {
  const { data: merchantProfile } = useProfile(merchantPubkey, {
    accountPubkey,
    authenticatedPubkey,
    shouldContinue,
  })
  const merchantName = getMerchantDisplayName(merchantProfile, merchantPubkey)
  const totalItems = items.reduce((sum, item) => sum + item.quantity, 0)
  const pricing = buildCheckoutPricingIntent(items, btcUsdRate)
  const pricingUnavailable = {
    state: "invalid" as const,
    primary:
      pricing.status === "error" && pricing.code === "stale_quote"
        ? "Price conversion is stale"
        : "Price conversion unavailable",
    secondary: null,
    displayCurrency: "BITCOIN" as const,
    sats: null,
    approximate: false,
    source: null,
  }
  const itemSubtotalPrice =
    pricing.status === "ok"
      ? formatPrice({
          price: pricing.itemSubtotalSats,
          currency: "SATS",
          priceSats: pricing.itemSubtotalSats,
        })
      : pricingUnavailable
  const totalPrice =
    pricing.status === "ok"
      ? formatPrice({
          price: pricing.totalSats,
          currency: "SATS",
          priceSats: pricing.totalSats,
        })
      : pricingUnavailable
  const shippingCost =
    pricing.status === "ok"
      ? pricing.shippingCost
      : getCheckoutShippingCost(items, btcUsdRate)
  const shippingLabel =
    shippingCost.status === "not_required"
      ? "Not required (digital)"
      : shippingCost.status === "included"
        ? "Included"
        : shippingCost.status === "manual"
          ? "Coordinated with merchant"
          : pricing.status !== "ok"
            ? pricingUnavailable.primary
            : formatPrice({
                price: shippingCost.totalSats,
                currency: "SATS",
                priceSats: shippingCost.totalSats,
              }).primary
  return (
    <aside
      className={`min-w-0 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-6 ${className}`}
    >
      <div className="border-b border-[var(--border)] pb-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <h2 className="text-balance text-xl font-semibold text-[var(--text-primary)] sm:text-2xl">
            Order summary
          </h2>
          <div className="text-sm text-[var(--text-secondary)]">
            {totalItems} item{totalItems === 1 ? "" : "s"}
          </div>
        </div>
        <CheckoutMerchantIdentityLink
          merchantPubkey={merchantPubkey}
          merchantProfile={merchantProfile}
          merchantName={merchantName}
          className="mt-4"
        />
      </div>

      <div className="mt-4 space-y-4">
        {items.map((item) => {
          const availability = availabilityByProductId.get(item.productId)
          const soldOut = availability?.status === "sold_out"
          const insufficientStock =
            availability?.status === "insufficient_stock"
          const unavailable = isCartProductAvailabilityBlocking(availability)
          const linePrice = formatPrice({
            price: item.price * item.quantity,
            currency: item.currency,
            priceSats:
              typeof item.priceSats === "number"
                ? item.priceSats * item.quantity
                : undefined,
            sourcePrice: item.sourcePrice
              ? {
                  ...item.sourcePrice,
                  amount: item.sourcePrice.amount * item.quantity,
                }
              : undefined,
          })
          const imageUrl = normalizePublicMediaUrl(item.image)
          return (
            <div
              key={item.cartLineId ?? getCartItemKey(item)}
              className={`grid grid-cols-[56px_minmax(0,1fr)_auto] gap-3 border-b border-[var(--border)] pb-4 last:border-b-0 last:pb-0 ${
                unavailable ? "opacity-80" : ""
              }`}
            >
              <div className="overflow-hidden rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--background)]">
                <img
                  src={imageUrl ?? "/images/placeholders/product.png"}
                  alt={item.title}
                  className={`aspect-square h-full w-full object-cover ${
                    soldOut ? "grayscale opacity-60" : ""
                  }`}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    ;(e.currentTarget as HTMLImageElement).src =
                      "/images/placeholders/product.png"
                  }}
                />
              </div>
              <div className="min-w-0">
                <div className="line-clamp-2 text-sm font-medium leading-5 text-[var(--text-primary)] sm:text-base">
                  {item.title}
                </div>
                {soldOut || insufficientStock ? (
                  <Badge variant="warning" className="mt-1.5">
                    {soldOut
                      ? "Sold out"
                      : `Only ${availability?.stock ?? 0} available`}
                  </Badge>
                ) : null}
              </div>
              <div className="text-right">
                <div className="text-sm font-semibold text-[var(--text-primary)] sm:text-base">
                  {linePrice.primary}
                </div>
                {linePrice.secondary && (
                  <div className="mt-0.5 text-xs text-[var(--text-muted)]">
                    {linePrice.secondary}
                  </div>
                )}
                <div className="mt-2 text-sm text-[var(--text-secondary)]">
                  Qty {item.quantity}
                </div>
              </div>
            </div>
          )
        })}
      </div>

      <div className="mt-5 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-elevated)] p-4">
        <div className="flex items-center justify-between gap-3 text-sm text-[var(--text-secondary)]">
          <span>
            Subtotal ({items.reduce((sum, item) => sum + item.quantity, 0)} item
            {items.reduce((sum, item) => sum + item.quantity, 0) === 1
              ? ""
              : "s"}
            )
          </span>
          <span>{itemSubtotalPrice.primary}</span>
        </div>
        <div className="mt-3 flex items-start justify-between gap-3 text-sm text-[var(--text-secondary)]">
          <span className="min-w-0">Shipping</span>
          <span>{shippingLabel}</span>
        </div>
        <div className="mt-5 flex items-end justify-between gap-3 border-t border-[var(--border)] pt-4">
          <div className="text-lg font-semibold text-[var(--text-primary)]">
            Total
          </div>
          <div className="text-right">
            <div className="text-3xl font-semibold text-secondary-400">
              {totalPrice.primary}
            </div>
            {totalPrice.secondary && (
              <div className="mt-1 text-sm text-[var(--text-muted)]">
                {totalPrice.secondary}
              </div>
            )}
          </div>
        </div>
      </div>
    </aside>
  )
}

// ─── Fast checkout eligibility ────────────────────────────────────────────────

/**
 * Returns true when all preconditions for the fast zap path are met:
 *   - buyer has a Lightning payment path
 *   - merchant profile has a lud16 address
 *   - the LNURL endpoint declares allowsNostr (zap support)
 *
 * The `lnurlAllowsNostr` flag must be resolved ahead of time (async probe).
 */
// ─── Checkout page ────────────────────────────────────────────────────────────

function CheckoutPage() {
  const search = Route.useSearch()
  const navigate = useNavigate()
  // The checkout hooks, called in this order: their effects run in the order
  // the screen had them. Everything else here is display.
  const checkoutSession = useCheckoutSession({ search, navigate })
  const offer = useCheckoutOffer(checkoutSession)
  const actions = useCheckoutActions(checkoutSession, offer, {
    shippingFieldIds: SHIPPING_FIELD_IDS,
  })
  const {
    remoteSignerRecovery,
    authGeneration,
    authStatus,
    authGenerationRef,
    privateInboxSigning,
    cart,
    shopperPricing,
    wallets,
    eligibleWallets,
    eligibleWalletDisplayLabels,
    weblnAvailable,
    setPaymentTargetSelection,
    selectedPaymentTarget,
    paymentTargetOptions,
    selectedWallet,
    selectedPaymentTargetIsStale,
    wallet,
    step,
    shipping,
    note,
    setNote,
    error,
    shippingAttempted,
    shippingErrors,
    touchedShippingFields,
    connectOpen,
    setConnectOpen,
    signerReconnectPending,
    zapMode,
    zapContent,
    setZapContent,
    setZapContentEdited,
    btcUsdRate,
    signedBuyerPubkey,
    draftOwnerIdentity,
    authPending,
    payNowOffered,
    orderFirstOffered,
    isGuestCheckout,
    signInRequiredForCheckout,
    signerBlockedMessage,
    reconnectCheckoutSigner,
    purchaseGroups,
    matchingMerchantPurchases,
    selectedPurchase,
    selectedMerchant,
    checkoutRecoveryIsChecking,
    checkoutRecoveryBlockingMessage,
  } = checkoutSession
  const {
    checkoutItems,
    isShippingCheckout,
    checkoutAvailability,
    checkoutAvailabilityMessage,
    checkoutEvidenceCheckingLabel,
    checkoutEvidenceIsChecking,
    hasUnavailableCheckoutItems,
    hasShippingPolicyQuote,
    publicZapPolicy,
    requiresCheckoutDetailsStep,
    requiresGuestEmail,
    requiresGuestPhone,
    liveShippingErrors,
    hasUnpricedCheckoutItems,
    lnurlProbing,
    lnurlAllowsNostr,
    merchantPaymentReadiness,
    selectedZapMode,
    zapContentEditable,
    shopperZapContentEditable,
    selectZapMode,
    pricingRefreshState,
    refreshCheckoutPricing,
    walletPaymentConstraint,
    shippingCheckoutState,
    currentAddressValidity,
    canAttemptLightningPayment,
    requiresPublicZap,
    fastEligible,
    manualInvoiceEligible,
    directCheckoutEligible,
    pricingOnlyFastCheckoutBlocker,
    showFastCheckoutSurface,
  } = offer
  const {
    paymentInFlightRef,
    updateShipping,
    markShippingFieldTouched,
    placeOrder,
    payNow,
    checkoutFlowBlockingMessage,
    renderCheckoutMessage: say,
  } = actions

  const payAction = payAtCheckoutAction(selectedPaymentTarget, isGuestCheckout)
  // A send or pay is running: the action buttons say so, beside the error slot.
  const sendInProgress = step === "signing" || step === "sending"
  const sendingLabel = (
    <>
      <SpinnerIcon className="h-4 w-4 animate-spin" />
      Sending order…
    </>
  )
  const publicZapPolicyMessage =
    publicZapPolicy.disabledProductIds.length > 0
      ? "At least one product in this cart does not allow public zaps, so checkout will use a private invoice."
      : publicZapPolicy.missingPolicyProductIds.length > 0
        ? "At least one product is missing public zap policy metadata, so checkout will use a private invoice."
        : null
  const publicZapModeDescription = publicZapPolicyMessage
    ? publicZapPolicyMessage
    : !lnurlAllowsNostr
      ? "This merchant wallet does not advertise public zap receipts."
      : shopperZapContentEditable
        ? "Include an editable public zap comment."
        : "Use the merchant's generic public zap comment."
  const shippingRegionRequirement = getShippingRegionRequirement(
    shipping.country
  )
  const selectedPaymentTargetDescription = getCheckoutPaymentTargetDescription({
    target: selectedPaymentTarget,
    zapMode: selectedZapMode,
    walletConstraint: walletPaymentConstraint,
    weblnAvailable,
    walletTargetStale: selectedPaymentTargetIsStale,
  })
  const addressStatusMessage = (() => {
    if (currentAddressValidity.status === "not_required") {
      return "This cart does not require delivery details."
    }
    if (!currentAddressValidity.canSubmitOrder) {
      if (
        currentAddressValidity.issues.some((issue) => issue.code === "required")
      ) {
        return "Complete required delivery details before sending the order."
      }
      return (
        currentAddressValidity.issues[0]?.message ??
        "Fix address/contact details before sending the order."
      )
    }
    if (currentAddressValidity.warnings.length > 0) {
      return (
        currentAddressValidity.warnings[0]?.message ??
        "We could not fully validate this address locally. Review it carefully before paying; the merchant may need to confirm details."
      )
    }
    if (currentAddressValidity.level === "locality_consistent") {
      return "Address format and locality look consistent."
    }
    if (currentAddressValidity.level === "postal_region_consistent") {
      return "Address format and region look consistent."
    }
    return "Address format looks plausible. Deliverability is not verified."
  })()
  const shippingStatusMessage = ((): CheckoutMessage => {
    const status = (text: string) => ({ text, fallback: null })
    const blocked = (text: string) => ({ text, fallback: "blocked" as const })
    switch (shippingCheckoutState) {
      case "not_required":
        return status("This cart does not require shipping.")
      case "loading":
        return status(
          "Checking signed shipping terms before direct payment is offered."
        )
      case "missing_product_zone":
        return blocked(
          "Shipping needs coordination with the merchant for one or more products."
        )
      case "no_published_rule":
        return blocked("The signed shipping terms could not be resolved.")
      case "allowed":
        return status(
          currentAddressValidity.canDirectPay
            ? "The signed shipping terms cover this destination."
            : "Shipping may cover this destination, but address validity still needs attention."
        )
      case "country_unsupported":
        return blocked(
          `${payAction.subject} is unavailable for this destination.`
        )
      case "postal_restricted":
        return blocked(
          `${payAction.subject} is unavailable for this postal code.`
        )
    }
  })()

  if (authPending) {
    return (
      <div
        role="status"
        className="py-12 text-center text-sm text-[var(--text-secondary)]"
      >
        Restoring checkout…
      </div>
    )
  }

  // ─── Empty / multi-merchant guards ──────────────────────────────────────

  if (!cart.hydrated) {
    return (
      <div
        role="status"
        className="flex min-h-[50vh] items-center justify-center text-sm text-[var(--text-secondary)]"
      >
        Loading your cart…
      </div>
    )
  }

  if (!selectedMerchant && cart.items.length > 0) {
    const choices = search.merchant ? matchingMerchantPurchases : purchaseGroups
    return (
      <div className="space-y-6">
        <CheckoutBreadcrumb current="order" />
        <section className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-8 sm:p-10">
          <h1 className="text-balance text-4xl font-semibold text-[var(--text-primary)]">
            Choose a purchase before ordering
          </h1>
          <p className="mt-3 max-w-2xl text-pretty text-sm leading-7 text-[var(--text-secondary)]">
            Orders use one merchant and one compatible delivery group at a time.
            Nothing else in your cart will be removed.
          </p>
          {choices.length > 0 ? (
            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              {choices.map((group) => {
                const purchaseReference = getCartPurchaseReference(group.id)
                const label = group.items.some(
                  (item) => item.format !== "digital"
                )
                  ? "Shipping / delivery"
                  : "Digital delivery"
                return (
                  <Button
                    key={group.id}
                    asChild
                    variant="outline"
                    className="h-auto min-h-20 justify-start px-4 py-3 text-left"
                  >
                    <Link
                      to="/checkout"
                      search={{
                        merchant: pubkeyToNpub(group.merchantPubkey),
                        purchase: group.id,
                      }}
                    >
                      <span>
                        <span className="block font-medium">{label}</span>
                        <span className="mt-1 block text-xs font-normal text-[var(--text-muted)]">
                          {group.items[0]?.title ?? "Cart purchase"} · Ref{" "}
                          {purchaseReference} ·{" "}
                          {formatNpub(group.merchantPubkey, 6)} ·{" "}
                          {group.totalItems} item
                          {group.totalItems === 1 ? "" : "s"}
                        </span>
                      </span>
                    </Link>
                  </Button>
                )
              })}
            </div>
          ) : (
            <p className="mt-5 text-sm text-[var(--text-secondary)]">
              That purchase is no longer in your cart.
            </p>
          )}
          <div className="mt-6">
            <Button asChild className="h-11 px-4 text-sm">
              <Link to="/cart">
                <CartIcon className="h-4 w-4" />
                Back to cart
              </Link>
            </Button>
          </div>
        </section>
      </div>
    )
  }

  if (checkoutItems.length === 0 && step !== "signing" && step !== "sending") {
    return (
      <div className="space-y-6">
        <CheckoutBreadcrumb current="order" />
        <section className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-8 sm:p-10">
          <h1 className="text-4xl font-semibold tracking-tight text-[var(--text-primary)]">
            Cart is empty
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-7 text-[var(--text-secondary)]">
            This cart is empty now. Head back to the marketplace and add
            products before starting an order again.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Button asChild className="h-11 px-4 text-sm">
              <Link to="/products">Continue shopping</Link>
            </Button>
            <Button asChild variant="outline" className="h-11 px-4 text-sm">
              <Link to="/cart">Back to cart</Link>
            </Button>
          </div>
        </section>
      </div>
    )
  }

  // Guest checkout is off (config.checkout.guest.enabled) and nobody is signed
  // in: ask the visitor to sign in with the same signer dialog the guest
  // "Connect signer to send order" button opens.
  if (signInRequiredForCheckout) {
    return (
      <div className="space-y-6">
        <CheckoutBreadcrumb current="order" />
        <section className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-8 sm:p-10">
          <h1 className="text-4xl font-semibold tracking-tight text-[var(--text-primary)]">
            Sign in to check out
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-7 text-[var(--text-secondary)]">
            Orders here are sent from a signed-in account. Connect your signer
            to continue. Your cart stays as it is.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Button
              className="h-11 px-4 text-sm"
              onClick={() => setConnectOpen(true)}
            >
              <KeyRound className="h-4 w-4" />
              Connect signer
            </Button>
            <Button asChild variant="outline" className="h-11 px-4 text-sm">
              <Link to="/cart">Back to cart</Link>
            </Button>
          </div>
        </section>
        <SignerSwitch
          open={connectOpen}
          onOpenChange={setConnectOpen}
          hideTrigger
        />
      </div>
    )
  }

  // ─── Field-level error helpers ───────────────────────────────────────────

  const errorFields = getValidationErrorFields(liveShippingErrors)

  function fieldError(field: ShippingFieldKey): string | undefined {
    return liveShippingErrors.find((e) => e.field === field)?.message
  }

  function fieldInvalid(field: ShippingFieldKey): boolean {
    return (
      (shippingAttempted || touchedShippingFields.has(field)) &&
      errorFields.includes(field)
    )
  }

  function fieldClassName(field: ShippingFieldKey): string | undefined {
    return fieldInvalid(field)
      ? "border-error/50 focus:border-error focus:ring-error/30"
      : undefined
  }

  // ─── Main checkout form ──────────────────────────────────────────────────

  return (
    <div className="space-y-6">
      <CheckoutBreadcrumb current="order" includesShippingStep={false} />

      <h1 className="text-balance text-3xl font-semibold text-[var(--text-primary)] sm:text-4xl">
        Checkout
      </h1>

      {(step === "signing" || step === "sending") && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-[var(--text-primary)]"
        >
          <SpinnerIcon className="h-5 w-5 animate-spin" />
          {privateInboxSigning
            ? "Setting up private messaging so the merchant can reply to you. Approve the relay list in your signer."
            : step === "signing"
              ? "Confirm the order in your signer. Checkout will continue after approval."
              : "Sending your order to the merchant…"}
        </div>
      )}

      {remoteSignerRecovery ? (
        <SignerRecoveryNotice
          description="Your checkout details and payment choices remain on this page. Reconnect, review the order, then explicitly send or hold to pay again."
          reconnecting={signerReconnectPending || authStatus === "restoring"}
          restoreFailed={!!remoteSignerRecovery.restoreError}
          restoreFailureDescription="That saved signer connection could not be restored. Nothing was sent or paid, and your checkout details remain local."
          onReconnect={reconnectCheckoutSigner}
        />
      ) : null}

      {hasUnavailableCheckoutItems ? (
        <div
          role="alert"
          className="flex flex-col gap-4 rounded-[var(--radius-md)] border border-warning/40 bg-warning/10 p-4 text-sm text-[var(--text-secondary)] sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="mt-0.5 h-5 w-5 shrink-0 text-[var(--warning-text)]"
              aria-hidden="true"
            />
            <div>
              <div className="font-medium text-[var(--text-primary)]">
                Checkout paused
              </div>
              <p className="mt-1 leading-6">{checkoutAvailabilityMessage}</p>
            </div>
          </div>
          <Button asChild variant="outline" className="shrink-0">
            <Link
              to="/cart"
              search={{
                merchant: pubkeyToNpub(selectedMerchant!),
                purchase: selectedPurchase?.id,
              }}
            >
              Review cart
            </Link>
          </Button>
        </div>
      ) : null}

      <div
        inert={step === "signing" || step === "sending"}
        className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,520px)]"
      >
        {/* The cart empties just before navigation after an order is sent,
            so there can be one render with no selected merchant. */}
        {selectedMerchant ? (
          <OrderSummary
            items={checkoutItems}
            merchantPubkey={selectedMerchant}
            accountPubkey={draftOwnerIdentity}
            authenticatedPubkey={signedBuyerPubkey}
            shouldContinue={() => authGenerationRef.current === authGeneration}
            btcUsdRate={btcUsdRate}
            availabilityByProductId={
              checkoutAvailability.availabilityByProductId
            }
            formatPrice={shopperPricing.formatPrice}
            className="lg:order-2 lg:sticky lg:top-6"
          />
        ) : null}
        <section className="space-y-5">
          {/* ── Shipping step ─────────────────────────────────────────────── */}
          {requiresCheckoutDetailsStep && (
            <>
              <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
                <h2 className="text-balance text-xl font-semibold text-[var(--text-primary)]">
                  {isShippingCheckout ? "Delivery details" : "Contact"}
                </h2>
                <div className="mt-5 grid gap-4">
                  {shippingAttempted && shippingErrors.length > 0 && (
                    <div className="rounded-[var(--radius-md)] border border-error/30 bg-error/10 px-4 py-3 text-sm text-[var(--error-text)]">
                      {shippingErrors.length === 1
                        ? shippingErrors[0]!.message
                        : `${shippingErrors.length} fields need attention: ${shippingErrors.map((e) => shippingFieldLabel(e.field)).join(", ")}`}
                    </div>
                  )}

                  {isShippingCheckout && (
                    <>
                      {/* Country */}
                      <div className="grid gap-1 [&>p]:mt-1">
                        <Label htmlFor={SHIPPING_FIELD_IDS.country}>
                          Country{" "}
                          <span className="text-[var(--error-text)]">*</span>
                        </Label>
                        <Combobox
                          id={SHIPPING_FIELD_IDS.country}
                          value={shipping.country}
                          selectedLabel={getCountryLabel(shipping.country)}
                          options={COUNTRY_COMBOBOX_OPTIONS}
                          invalid={fieldInvalid("country")}
                          onValueChange={(countryCode) =>
                            updateShipping("country", countryCode)
                          }
                          placeholder="Search countries..."
                          searchPlaceholder="Search countries..."
                          emptyText="No supported countries found."
                          triggerClassName="h-10 rounded-[var(--radius-md)] bg-[var(--surface-elevated)]"
                          contentClassName="rounded-[var(--radius-md)] border-[var(--border-overlay)] bg-[var(--surface-overlay)]"
                        />
                        {fieldInvalid("country") && (
                          <p className="text-xs text-[var(--error-text)]">
                            {fieldError("country")}
                          </p>
                        )}
                      </div>

                      {/* Name */}
                      <div className="grid gap-4 sm:grid-cols-2">
                        <div className="grid gap-1 [&>p]:mt-1">
                          <Label htmlFor={SHIPPING_FIELD_IDS.firstName}>
                            First name{" "}
                            <span className="text-[var(--error-text)]">*</span>
                          </Label>
                          <Input
                            id={SHIPPING_FIELD_IDS.firstName}
                            value={shipping.firstName}
                            onChange={(e) =>
                              updateShipping("firstName", e.target.value)
                            }
                            onBlur={() => markShippingFieldTouched("firstName")}
                            autoComplete="given-name"
                            placeholder="Jane"
                            aria-invalid={fieldInvalid("firstName")}
                            className={fieldClassName("firstName")}
                          />
                          {fieldInvalid("firstName") && (
                            <p className="text-xs text-[var(--error-text)]">
                              {fieldError("firstName")}
                            </p>
                          )}
                        </div>
                        <div className="grid gap-1 [&>p]:mt-1">
                          <Label htmlFor={SHIPPING_FIELD_IDS.lastName}>
                            Last name{" "}
                            <span className="text-[var(--error-text)]">*</span>
                          </Label>
                          <Input
                            id={SHIPPING_FIELD_IDS.lastName}
                            value={shipping.lastName}
                            onChange={(e) =>
                              updateShipping("lastName", e.target.value)
                            }
                            onBlur={() => markShippingFieldTouched("lastName")}
                            autoComplete="family-name"
                            placeholder="Doe"
                            aria-invalid={fieldInvalid("lastName")}
                            className={fieldClassName("lastName")}
                          />
                          {fieldInvalid("lastName") && (
                            <p className="text-xs text-[var(--error-text)]">
                              {fieldError("lastName")}
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Street */}
                      <div className="grid gap-1 [&>p]:mt-1">
                        <Label htmlFor={SHIPPING_FIELD_IDS.street}>
                          Street address{" "}
                          <span className="text-[var(--error-text)]">*</span>
                        </Label>
                        <Input
                          id={SHIPPING_FIELD_IDS.street}
                          value={shipping.street}
                          onChange={(e) =>
                            updateShipping("street", e.target.value)
                          }
                          onBlur={() => markShippingFieldTouched("street")}
                          autoComplete="address-line1"
                          placeholder="123 Main St"
                          aria-invalid={fieldInvalid("street")}
                          className={fieldClassName("street")}
                        />
                        {fieldInvalid("street") && (
                          <p className="text-xs text-[var(--error-text)]">
                            {fieldError("street")}
                          </p>
                        )}
                      </div>

                      {/* Line 2 */}
                      <div className="grid gap-1">
                        <Label htmlFor="ship-line2">
                          Apt, suite, etc. (optional)
                        </Label>
                        <Input
                          id="ship-line2"
                          value={shipping.line2}
                          onChange={(e) =>
                            updateShipping("line2", e.target.value)
                          }
                          autoComplete="address-line2"
                          placeholder="Unit 4B"
                        />
                      </div>

                      {/* Postal / City / State */}
                      <div className="grid gap-4 sm:grid-cols-3">
                        <div className="grid gap-1 [&>p]:mt-1">
                          <Label htmlFor={SHIPPING_FIELD_IDS.postalCode}>
                            Postal/ZIP code{" "}
                            <span className="text-[var(--error-text)]">*</span>
                          </Label>
                          <Input
                            id={SHIPPING_FIELD_IDS.postalCode}
                            value={shipping.postalCode}
                            onChange={(e) =>
                              updateShipping("postalCode", e.target.value)
                            }
                            onBlur={() =>
                              markShippingFieldTouched("postalCode")
                            }
                            autoComplete="postal-code"
                            placeholder="78701"
                            aria-invalid={fieldInvalid("postalCode")}
                            className={fieldClassName("postalCode")}
                          />
                          {fieldInvalid("postalCode") && (
                            <p className="text-xs text-[var(--error-text)]">
                              {fieldError("postalCode")}
                            </p>
                          )}
                        </div>
                        <div className="grid gap-1 [&>p]:mt-1">
                          <Label htmlFor={SHIPPING_FIELD_IDS.city}>
                            City{" "}
                            <span className="text-[var(--error-text)]">*</span>
                          </Label>
                          <Input
                            id={SHIPPING_FIELD_IDS.city}
                            value={shipping.city}
                            onChange={(e) =>
                              updateShipping("city", e.target.value)
                            }
                            onBlur={() => markShippingFieldTouched("city")}
                            autoComplete="address-level2"
                            placeholder="Austin"
                            aria-invalid={fieldInvalid("city")}
                            className={fieldClassName("city")}
                          />
                          {fieldInvalid("city") && (
                            <p className="text-xs text-[var(--error-text)]">
                              {fieldError("city")}
                            </p>
                          )}
                        </div>
                        <div className="grid gap-1 [&>p]:mt-1">
                          <Label htmlFor={SHIPPING_FIELD_IDS.state}>
                            {shippingRegionRequirement.label}
                            {shippingRegionRequirement.required && (
                              <>
                                {" "}
                                <span className="text-[var(--error-text)]">
                                  *
                                </span>
                              </>
                            )}
                          </Label>
                          <Input
                            id={SHIPPING_FIELD_IDS.state}
                            value={shipping.state}
                            onChange={(e) =>
                              updateShipping("state", e.target.value)
                            }
                            onBlur={() => markShippingFieldTouched("state")}
                            autoComplete="address-level1"
                            placeholder="TX"
                            aria-invalid={fieldInvalid("state")}
                            className={fieldClassName("state")}
                          />
                          {fieldInvalid("state") && (
                            <p className="text-xs text-[var(--error-text)]">
                              {fieldError("state")}
                            </p>
                          )}
                        </div>
                      </div>
                    </>
                  )}

                  {/* Contact */}
                  <div
                    className={
                      isShippingCheckout
                        ? "border-t border-[var(--border)] pt-5"
                        : ""
                    }
                  >
                    {isShippingCheckout ? (
                      <div className="text-sm font-medium text-[var(--text-primary)]">
                        Contact
                      </div>
                    ) : null}
                    <div
                      className={`${isShippingCheckout ? "mt-4" : ""} grid gap-4 sm:grid-cols-2`}
                    >
                      <div className="grid gap-1 [&>p]:mt-1">
                        {!isShippingCheckout ? (
                          <>
                            <Label htmlFor="phone-country">Phone country</Label>
                            <Combobox
                              id="phone-country"
                              value={shipping.country}
                              selectedLabel={getCountryLabel(shipping.country)}
                              options={COUNTRY_COMBOBOX_OPTIONS}
                              onValueChange={(countryCode) =>
                                updateShipping("country", countryCode)
                              }
                              placeholder="Choose country for a local number"
                              searchPlaceholder="Search countries..."
                              emptyText="No supported countries found."
                              triggerClassName="h-10 rounded-[var(--radius-md)] bg-[var(--surface-elevated)]"
                              contentClassName="rounded-[var(--radius-md)] border-[var(--border-overlay)] bg-[var(--surface-overlay)]"
                            />
                          </>
                        ) : null}
                        <Label htmlFor={SHIPPING_FIELD_IDS.phone}>
                          Phone
                          {requiresGuestPhone && (
                            <>
                              {" "}
                              <span className="text-[var(--error-text)]">
                                *
                              </span>
                            </>
                          )}
                        </Label>
                        <Input
                          id={SHIPPING_FIELD_IDS.phone}
                          type="tel"
                          inputMode="tel"
                          value={shipping.phone}
                          onChange={(e) =>
                            updateShipping("phone", e.target.value)
                          }
                          onBlur={() => {
                            updateShipping(
                              "phone",
                              normalizeCheckoutPhone(
                                shipping.phone,
                                shipping.country
                              )
                            )
                            markShippingFieldTouched("phone")
                          }}
                          autoComplete="tel"
                          placeholder="Local or + country code number"
                          aria-invalid={fieldInvalid("phone")}
                          aria-required={requiresGuestPhone || undefined}
                          required={requiresGuestPhone || undefined}
                          aria-describedby={
                            fieldInvalid("phone")
                              ? SHIPPING_PHONE_ERROR_ID
                              : undefined
                          }
                          className={fieldClassName("phone")}
                        />
                        <p className="text-sm text-[var(--text-muted)]">
                          {isShippingCheckout
                            ? "Local numbers use your delivery country. "
                            : "Local numbers use the country selected above. "}
                          Or include + and the country code for another country.
                        </p>
                        {fieldInvalid("phone") && (
                          <p
                            id={SHIPPING_PHONE_ERROR_ID}
                            className="text-xs text-[var(--error-text)]"
                          >
                            {fieldError("phone")}
                          </p>
                        )}
                      </div>
                      <div className="grid gap-1 [&>p]:mt-1">
                        <Label htmlFor={SHIPPING_FIELD_IDS.email}>
                          Email
                          {requiresGuestEmail && (
                            <>
                              {" "}
                              <span className="text-[var(--error-text)]">
                                *
                              </span>
                            </>
                          )}
                        </Label>
                        <Input
                          id={SHIPPING_FIELD_IDS.email}
                          type="email"
                          value={shipping.email}
                          onChange={(e) =>
                            updateShipping("email", e.target.value)
                          }
                          onBlur={() => markShippingFieldTouched("email")}
                          autoComplete="email"
                          placeholder="jane@example.com"
                          aria-invalid={fieldInvalid("email")}
                          aria-required={requiresGuestEmail}
                          aria-describedby={
                            fieldInvalid("email")
                              ? SHIPPING_EMAIL_ERROR_ID
                              : undefined
                          }
                          required={requiresGuestEmail}
                          className={fieldClassName("email")}
                        />
                        {fieldInvalid("email") && (
                          <p
                            id={SHIPPING_EMAIL_ERROR_ID}
                            className="text-xs text-[var(--error-text)]"
                          >
                            {fieldError("email")}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>

                  {isShippingCheckout &&
                  (!currentAddressValidity.canSubmitOrder ||
                    currentAddressValidity.warnings.length > 0 ||
                    !["not_required", "allowed"].includes(
                      shippingCheckoutState
                    )) ? (
                    <div
                      className={[
                        "rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-elevated)] px-4 py-3 text-xs leading-5 text-[var(--text-secondary)]",
                        shippingCheckoutState === "loading"
                          ? "animate-pulse"
                          : "",
                      ].join(" ")}
                    >
                      <div className="grid gap-2">
                        <div className="flex items-start gap-2">
                          {!currentAddressValidity.canSubmitOrder ? (
                            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--error-text)]" />
                          ) : currentAddressValidity.warnings.length > 0 ? (
                            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--warning-text)]" />
                          ) : (
                            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--success-text)]" />
                          )}
                          <div>
                            <div className="font-medium text-[var(--text-primary)]">
                              Address/contact
                            </div>
                            <div>{addressStatusMessage}</div>
                          </div>
                        </div>
                        <div className="flex items-start gap-2">
                          {shippingCheckoutState === "loading" ? (
                            <SpinnerIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-secondary-400" />
                          ) : (shippingCheckoutState === "not_required" ||
                              shippingCheckoutState === "allowed") &&
                            currentAddressValidity.canDirectPay ? (
                            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--success-text)]" />
                          ) : (
                            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--warning-text)]" />
                          )}
                          <div>
                            <div className="font-medium text-[var(--text-primary)]">
                              Shipping
                            </div>
                            <div>{say(shippingStatusMessage)}</div>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            </>
          )}

          {/* ── Order action ──────────────────────────────────────────────── */}
          {
            <>
              {payNowOffered && !isGuestCheckout && (
                <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-elevated)] p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <Label htmlFor="checkout-wallet">Pay with</Label>
                      <Select
                        disabled={wallets.loading}
                        value={getCheckoutPaymentTargetValue(
                          selectedPaymentTarget
                        )}
                        onValueChange={(value) => {
                          const option = paymentTargetOptions.find(
                            (candidate) => candidate.value === value
                          )
                          if (option) setPaymentTargetSelection(option.target)
                        }}
                      >
                        <SelectTrigger
                          id="checkout-wallet"
                          className={`mt-2 h-11 rounded-[var(--radius-md)] ${PAYMENT_TARGET_SELECT_TRIGGER_CLASS_NAME}`}
                        >
                          {wallets.loading ? (
                            <span className="flex items-center gap-2 text-[var(--text-muted)]">
                              <SpinnerIcon className="h-3.5 w-3.5 animate-spin" />
                              Loading saved wallets
                            </span>
                          ) : (
                            <PaymentTargetSelectValue
                              target={selectedPaymentTarget}
                              eligibleWallets={eligibleWallets}
                              walletDisplayLabels={eligibleWalletDisplayLabels}
                              weblnAvailable={weblnAvailable}
                              showDefaultBadge
                            />
                          )}
                        </SelectTrigger>
                        <PaymentTargetSelectContent
                          options={paymentTargetOptions}
                          eligibleWallets={eligibleWallets}
                          walletDisplayLabels={eligibleWalletDisplayLabels}
                          staleWalletValue={
                            selectedPaymentTargetIsStale
                              ? getCheckoutPaymentTargetValue(
                                  selectedPaymentTarget
                                )
                              : null
                          }
                          weblnAvailable={weblnAvailable}
                          showDefaultBadge
                        />
                      </Select>
                      <p className="mt-2 text-xs leading-5 text-[var(--text-muted)]">
                        {wallets.loading
                          ? `Wait while ${config.app.name} checks the Connected Wallets saved on this device.`
                          : selectedPaymentTargetIsStale
                            ? "The previously selected saved wallet is no longer available."
                            : selectedPaymentTarget.type === "manual"
                              ? `${config.app.name} will show the invoice without opening a wallet.`
                              : selectedPaymentTarget.type === "webln"
                                ? weblnAvailable
                                  ? "Your browser wallet will ask you to approve this payment."
                                  : "The selected browser wallet is unavailable. Choose another payment path or retry it from Orders."
                                : "Only this saved wallet will be used for the payment attempt."}
                      </p>
                      {wallets.initializationError && (
                        <div
                          role="alert"
                          className="mt-3 rounded-[var(--radius-md)] border border-[color-mix(in_srgb,var(--error)_40%,transparent)] bg-[color-mix(in_srgb,var(--error)_6%,transparent)] px-3 py-2 text-sm leading-6 text-[var(--text-secondary)]"
                        >
                          <div className="flex items-start gap-2">
                            <AlertCircle
                              aria-hidden="true"
                              className="mt-1 h-4 w-4 shrink-0 text-[var(--text-secondary)]"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="font-medium text-[var(--text-primary)]">
                                Saved wallets could not be loaded
                              </p>
                              <p className="mt-1">
                                {wallets.initializationError} Browser wallet and
                                manual payment remain available.
                              </p>
                              <Button
                                type="button"
                                variant="outline"
                                className="mt-2 h-9 px-3 text-xs"
                                disabled={wallets.loading}
                                onClick={() => {
                                  void wallets.retryInitialization()
                                }}
                              >
                                {wallets.loading ? (
                                  <>
                                    <SpinnerIcon className="h-3.5 w-3.5 animate-spin" />
                                    Retrying
                                  </>
                                ) : (
                                  "Retry saved wallets"
                                )}
                              </Button>
                            </div>
                          </div>
                        </div>
                      )}
                      {selectedPaymentTargetIsStale && (
                        <div
                          role="alert"
                          className="mt-3 flex items-start gap-2 rounded-[var(--radius-md)] border border-[color-mix(in_srgb,var(--warning)_45%,transparent)] bg-[color-mix(in_srgb,var(--warning)_6%,transparent)] px-3 py-2 text-sm leading-6 text-[var(--text-secondary)]"
                        >
                          <AlertTriangle
                            aria-hidden="true"
                            className="mt-1 h-4 w-4 shrink-0 text-[var(--text-secondary)]"
                          />
                          <span>
                            {say({
                              text: "Choose another payment target before zap out.",
                              fallback: "meanwhile",
                            })}
                          </span>
                        </div>
                      )}
                    </div>
                    <Link
                      to="/wallet"
                      className="text-sm text-[var(--text-secondary)] underline underline-offset-2 hover:text-[var(--text-primary)]"
                    >
                      Manage wallets
                    </Link>
                  </div>
                </div>
              )}

              <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
                <CheckoutMerchantPaymentNotice
                  state={merchantPaymentReadiness}
                  isGuestCheckout={isGuestCheckout}
                  orderFirstOffered={orderFirstOffered}
                />

                {!isGuestCheckout &&
                  !lnurlProbing &&
                  showFastCheckoutSurface && (
                    <div className="rounded-[var(--radius-md)] border border-secondary-500/30 bg-secondary-500/8 p-5">
                      <div className="flex items-center gap-2">
                        {pricingOnlyFastCheckoutBlocker ? (
                          <SpinnerIcon className="h-4 w-4 animate-spin text-secondary-400" />
                        ) : (
                          <LightningIcon className="h-4 w-4 text-secondary-400" />
                        )}
                        <div className="text-sm font-medium text-[var(--text-primary)]">
                          {pricingOnlyFastCheckoutBlocker
                            ? "Refreshing Lightning total"
                            : payAction.title}
                        </div>
                      </div>
                      <p className="mt-2 text-sm leading-6 text-[var(--text-secondary)]">
                        {pricingOnlyFastCheckoutBlocker
                          ? `The cart total is visible, but direct payment needs a fresh conversion before funds can move. ${config.app.name} is refreshing it now.`
                          : say(selectedPaymentTargetDescription)}
                      </p>
                      {!isGuestCheckout &&
                        selectedWallet &&
                        !pricingOnlyFastCheckoutBlocker && (
                          <CheckoutWalletReadiness
                            balance={wallet.balance}
                            budget={wallet.budget}
                            constraint={walletPaymentConstraint}
                            formatSats={(sats) =>
                              shopperPricing.formatSatsAmount(sats).primary
                            }
                          />
                        )}
                    </div>
                  )}

                {!isGuestCheckout &&
                  !lnurlProbing &&
                  directCheckoutEligible &&
                  !hasShippingPolicyQuote && (
                    <div className="mt-5 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-elevated)] p-5">
                      <div className="text-sm font-medium text-[var(--text-primary)]">
                        Zap visibility
                      </div>
                      <div className="mt-4 grid gap-2 lg:grid-cols-2">
                        {/* eslint-disable-next-line no-restricted-syntax -- Legacy control; adopt @conduit/ui when this surface changes. */}
                        <button
                          type="button"
                          aria-pressed={zapMode === "public_zap_as_shopper"}
                          disabled={
                            !lnurlAllowsNostr ||
                            !publicZapPolicy.publicZapsAllowed
                          }
                          onClick={() => selectZapMode("public_zap_as_shopper")}
                          className={[
                            "rounded-[var(--radius-md)] border px-4 py-3 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500",
                            zapMode === "public_zap_as_shopper"
                              ? "border-[color-mix(in_srgb,var(--primary-500)_40%,transparent)] bg-[color-mix(in_srgb,var(--primary-500)_2%,transparent)] text-[var(--text-primary)]"
                              : !lnurlAllowsNostr ||
                                  !publicZapPolicy.publicZapsAllowed
                                ? "cursor-not-allowed border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] opacity-70"
                                : "border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                          ].join(" ")}
                        >
                          <span className="block font-medium">
                            Public zap as shopper
                          </span>
                          <span className="mt-1 block text-xs leading-5 text-[var(--text-muted)]">
                            {publicZapModeDescription}
                          </span>
                        </button>
                        {/* eslint-disable-next-line no-restricted-syntax -- Legacy control; adopt @conduit/ui when this surface changes. */}
                        <button
                          type="button"
                          aria-pressed={zapMode === "private_checkout"}
                          onClick={() => selectZapMode("private_checkout")}
                          className={[
                            "rounded-[var(--radius-md)] border px-4 py-3 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500",
                            zapMode === "private_checkout"
                              ? "border-[color-mix(in_srgb,var(--primary-500)_40%,transparent)] bg-[color-mix(in_srgb,var(--primary-500)_2%,transparent)] text-[var(--text-primary)]"
                              : "border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                          ].join(" ")}
                        >
                          <span className="block font-medium">
                            Private invoice
                          </span>
                          <span className="mt-1 block text-xs leading-5 text-[var(--text-muted)]">
                            Request a normal LNURL invoice without a public zap
                            request or public zap receipt.
                          </span>
                        </button>
                      </div>
                      {requiresPublicZap && (
                        <div className="mt-4 grid gap-1.5">
                          {zapContentEditable ? (
                            <>
                              <Label htmlFor="zap-content">
                                Public zap comment
                              </Label>
                              <Textarea
                                id="zap-content"
                                value={zapContent}
                                onChange={(e) => {
                                  setZapContent(e.target.value)
                                  setZapContentEdited(true)
                                }}
                                rows={1}
                                maxLength={280}
                                className="min-h-[2.75rem] rounded-[var(--radius-md)] bg-[var(--surface)] py-2.5 focus-visible:border-primary-500 focus-visible:ring-primary-500/30"
                              />
                              <p className="text-xs leading-6 text-[var(--text-muted)]">
                                Public zap receipts can expose this comment.
                                Shipping address, contact details, private
                                notes, wallet data, payment evidence, and order
                                IDs are never added here.
                              </p>
                            </>
                          ) : (
                            <>
                              <span className="text-sm font-medium text-[var(--text-primary)]">
                                Public zap message
                              </span>
                              <p className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--text-secondary)]">
                                {zapContent}
                              </p>
                              <p className="text-xs leading-6 text-[var(--text-muted)]">
                                The merchant requires the generic item-count
                                message for this cart.
                              </p>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                {/* Order note */}
                <div className="mt-6 grid gap-1">
                  <Label htmlFor="order-note">Order note (optional)</Label>
                  <Textarea
                    id="order-note"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Anything the merchant should know before they confirm the order?"
                    rows={2}
                    className="min-h-[4.5rem] rounded-[var(--radius-md)] bg-[var(--surface-elevated)] py-2.5 focus-visible:border-primary-500 focus-visible:ring-primary-500/30"
                  />
                </div>

                {(error ||
                  checkoutRecoveryBlockingMessage ||
                  checkoutFlowBlockingMessage) && (
                  <div
                    role="alert"
                    className="mt-5 rounded-[var(--radius-md)] border border-error/30 bg-error/10 p-3 text-sm text-[var(--text-primary)]"
                  >
                    {error ||
                      checkoutRecoveryBlockingMessage ||
                      checkoutFlowBlockingMessage}
                  </div>
                )}
                {!error && signerBlockedMessage && (
                  <div
                    role="alert"
                    className="mt-5 rounded-[var(--radius-md)] border border-error/30 bg-error/10 p-3 text-sm text-[var(--text-primary)]"
                  >
                    {signerBlockedMessage}
                  </div>
                )}

                {/* Action buttons */}
                <div className="mt-6 flex flex-wrap gap-3 border-t border-[var(--border)] pt-4 sm:border-0 sm:pt-0">
                  {!isGuestCheckout && directCheckoutEligible && (
                    <HoldToReleaseButton
                      className="h-11 w-full px-5 text-sm sm:w-auto"
                      disabled={
                        checkoutRecoveryIsChecking ||
                        checkoutRecoveryBlockingMessage !== null ||
                        checkoutEvidenceIsChecking ||
                        hasUnavailableCheckoutItems ||
                        selectedPaymentTargetIsStale ||
                        authPending ||
                        !!signerBlockedMessage
                      }
                      canComplete={() =>
                        directCheckoutEligible &&
                        !checkoutAvailability.isChecking &&
                        !checkoutRecoveryIsChecking &&
                        !checkoutRecoveryBlockingMessage &&
                        !hasUnavailableCheckoutItems &&
                        !paymentInFlightRef.current
                      }
                      onHoldComplete={() => {
                        void payNow()
                      }}
                      chargedLabel={
                        selectedPaymentTarget.type === "manual"
                          ? "Release to show invoice"
                          : "Release to zap out"
                      }
                    >
                      {sendInProgress ? (
                        sendingLabel
                      ) : (
                        <>
                          <LightningIcon className="h-4 w-4" />
                          {isGuestCheckout
                            ? "Hold to send order and show invoice"
                            : selectedPaymentTargetIsStale
                              ? "Choose how to pay"
                              : selectedPaymentTarget.type === "manual"
                                ? "Hold to send order and show invoice"
                                : canAttemptLightningPayment
                                  ? "Hold to zap out"
                                  : "Hold to send order and review payment"}
                        </>
                      )}
                    </HoldToReleaseButton>
                  )}
                  {isGuestCheckout &&
                    !fastEligible &&
                    manualInvoiceEligible && (
                      <Button
                        className="h-11 w-full px-5 text-sm sm:w-auto"
                        disabled={
                          checkoutRecoveryIsChecking ||
                          checkoutRecoveryBlockingMessage !== null ||
                          checkoutAvailability.isChecking ||
                          hasUnavailableCheckoutItems
                        }
                        onClick={() => void payNow()}
                      >
                        {sendInProgress ? (
                          sendingLabel
                        ) : (
                          <>
                            <OrderIcon className="h-4 w-4" />
                            Send order
                          </>
                        )}
                      </Button>
                    )}
                  {pricingOnlyFastCheckoutBlocker &&
                    !directCheckoutEligible && (
                      <Button
                        className="h-11 w-full px-5 text-sm sm:w-auto"
                        disabled={pricingRefreshState === "refreshing"}
                        onClick={() => void refreshCheckoutPricing(true)}
                      >
                        {pricingRefreshState === "refreshing" ? (
                          <>
                            <SpinnerIcon className="h-4 w-4 animate-spin" />
                            Refreshing total...
                          </>
                        ) : (
                          <>
                            <LightningIcon className="h-4 w-4" />
                            Refresh total
                          </>
                        )}
                      </Button>
                    )}

                  {orderFirstOffered &&
                    isGuestCheckout &&
                    !fastEligible &&
                    !manualInvoiceEligible && (
                      <Button
                        variant={
                          pricingOnlyFastCheckoutBlocker ? "outline" : "primary"
                        }
                        className="h-11 w-full px-5 text-sm sm:w-auto"
                        disabled={hasUnpricedCheckoutItems}
                        onClick={() => setConnectOpen(true)}
                      >
                        <KeyRound className="h-4 w-4" />
                        {hasUnpricedCheckoutItems
                          ? "Price unavailable"
                          : "Connect signer to send order"}
                      </Button>
                    )}

                  {orderFirstOffered && !isGuestCheckout && (
                    <Button
                      variant={
                        directCheckoutEligible || pricingOnlyFastCheckoutBlocker
                          ? "outline"
                          : "primary"
                      }
                      className="h-11 w-full px-5 text-sm sm:w-auto"
                      disabled={
                        checkoutRecoveryIsChecking ||
                        checkoutRecoveryBlockingMessage !== null ||
                        checkoutEvidenceIsChecking ||
                        hasUnavailableCheckoutItems ||
                        hasUnpricedCheckoutItems ||
                        authPending ||
                        !!signerBlockedMessage
                      }
                      onClick={placeOrder}
                    >
                      {sendInProgress ? (
                        sendingLabel
                      ) : (
                        <>
                          <OrderIcon className="h-4 w-4" />
                          {checkoutEvidenceCheckingLabel
                            ? checkoutEvidenceCheckingLabel
                            : hasUnavailableCheckoutItems
                              ? "Update cart quantities"
                              : hasUnpricedCheckoutItems
                                ? "Price unavailable"
                                : "Send order"}
                        </>
                      )}
                    </Button>
                  )}
                </div>
              </div>
            </>
          }
        </section>
      </div>

      <SignerSwitch
        open={connectOpen}
        onOpenChange={setConnectOpen}
        hideTrigger
      />
    </div>
  )
}
