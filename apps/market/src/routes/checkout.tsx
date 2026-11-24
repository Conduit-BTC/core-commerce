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
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  SHIPPING_COUNTRIES,
  getBtcUsdRateQueryKey,
  config,
  fetchLnurlPayMetadata,
  formatNpub,
  getWalletDisplayLabels,
  getWalletNetworkFromLightningConfig,
  hasWebLN,
  getShippingOptionsByCoordinates,
  normalizePubkey,
  normalizePublicMediaUrl,
  pubkeyToNpub,
  resolveWalletPaymentInstance,
  useAuth,
  useConduitSession,
  usePrivateInboxSetup,
  useProfile,
  type CommercePriceLike,
  type Profile,
  type PricingRateInput,
  type ShopperPriceDisplay,
  type ShopperPriceDisplayOptions,
  getCartShippingOptionCoordinates,
  getCartShippingOptionsAvailable,
  hasPhysicalItemsMissingShippingZone,
  prepareCartFulfillment,
  getCartFulfillmentLane,
  getCartItemKey,
  getCartPurchaseReference,
  getCartPublicZapPolicy,
  groupCartPurchases,
  isCartProductAvailabilityBlocking,
  type CartAvailabilityReadDecision,
  type CartProductAvailability,
  getShippingStepBlockingMessage,
  getShippingRegionRequirement,
  getValidationErrorFields,
  sanitizeShippingPhoneInput,
  normalizeCheckoutPhone,
  validateGuestContactFields,
  validateGuestShippingFields,
  validateShippingFields,
  type ShippingFormState,
  type ShippingFieldKey,
  type ShippingValidationError,
  getMerchantPaymentLud16,
  getMerchantPaymentReadiness,
  consumeHudZapIntent,
  getHudZapAuthorizationRejection,
  type HudZapAuthorization,
  checkoutReferralSessionFence,
  getCheckoutReferralClaim,
  clearCheckoutShippingSession,
  DEFAULT_CHECKOUT_SHIPPING,
  getIdentityBoundShippingPreset,
  getShippingFormFromPreset,
  initializeCheckoutShippingSession,
  writeCheckoutShippingSession,
  getKnownWalletPaymentConstraint,
  type WalletPaymentConstraint,
  buildCheckoutPricingIntent,
  buildDefaultZapContent,
  getCheckoutShippingCost,
  getCheckoutZapVisibility,
  isCheckoutPublicZapMode,
  isPublicZapContentEditable,
  type CheckoutZapMode,
  getCheckoutPaymentTargetOptions,
  getCheckoutPaymentTargetValue,
  resolveCheckoutPaymentTarget,
  type CheckoutPaymentTarget,
  type CartItem,
  useCart,
  useMerchantTrustContext,
  useShopperPricing,
  useShopperPresets,
  merchantLnurlPreflightQueryOptions,
  normalizeMerchantLnurlAddress,
  useCartReadiness,
  useMerchantLnurlPreflight,
  type MerchantCartRefreshResult,
  SHIPPING_VALIDATION_FIELDS,
  isValidationField,
  validateCheckoutDetails,
  getCheckoutEvidenceCheckingLabel,
  type CheckoutStep,
  deriveCheckoutEligibility,
  deriveCheckoutAutoZapState,
  type CheckoutPricingRefreshState,
  getCheckoutWalletState,
  type WalletBalanceState,
  type WalletBudgetState,
  CHECKOUT_PRICE_REFRESH_TIMEOUT_MS,
  findCheckoutOrderRecoveryForPurchase,
  payCheckoutNow,
  placeCheckoutOrder,
  type CheckoutScope,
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
import { useWallets } from "@conduit/core/react/useWallets"
import {
  SHIPPING_EMAIL_ERROR_ID,
  SHIPPING_PHONE_ERROR_ID,
  shippingFieldLabel,
} from "../lib/checkout-validation"
import { useCheckoutIntentImport } from "../hooks/useCheckoutIntentImport"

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

/** Priced "ok" intent — the only shape we proceed to payment with. */
const CHECKOUT_PRICE_REFRESH_RETRY_MS = 30_000

function getCheckoutPaymentTargetDescription(input: {
  target: CheckoutPaymentTarget
  zapMode: CheckoutZapMode
  walletConstraint: WalletPaymentConstraint | null
  weblnAvailable: boolean
  walletTargetStale: boolean
}): string {
  const invoiceDescription =
    input.zapMode === "public_zap_as_shopper"
      ? `${config.app.name} will deliver the order and request a shopper-signed public zap invoice.`
      : `${config.app.name} will deliver the order and request a private LNURL invoice.`

  if (input.target.type === "manual") {
    return `${invoiceDescription} The invoice will be shown for manual payment.`
  }
  if (input.target.type === "webln") {
    return input.weblnAvailable
      ? `${invoiceDescription} Your selected browser wallet will ask you to approve the payment.`
      : `${invoiceDescription} The selected browser wallet is unavailable now. The payment will remain retryable from Orders.`
  }
  if (input.walletTargetStale) {
    return `${invoiceDescription} The previously selected saved wallet is unavailable. Choose another payment target before zap out. You can still send the order first.`
  }
  if (input.walletConstraint) {
    return `${invoiceDescription} Only the selected saved wallet will be used, and it cannot pay this total until the issue below is resolved.`
  }
  return `${invoiceDescription} Only the selected saved wallet will be used for this payment attempt.`
}

// Sentences on this screen that point the buyer to the order-first flow.
// `withoutOrderFirstHint` drops them from a message for an app that does not
// offer that flow (config.checkout.flows).
const ORDER_FIRST_HINTS = [
  " You can still send the order first.",
  " You can send the order first.",
  " Send the order first.",
]

function withoutOrderFirstHint(message: string): string {
  return ORDER_FIRST_HINTS.reduce(
    (text, hint) => text.replace(hint, ""),
    message
  )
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
  const handoff = useCheckoutIntentImport()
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
  const session = useConduitSession()
  const {
    accountPubkey,
    connect,
    remoteSignerRecovery,
    restorePendingPubkey,
    signer,
    authGeneration,
    method: authMethod,
    isAuthGenerationCurrent,
    isGuestGenerationCurrent,
    signerReadiness: authSignerReadiness,
    status: authStatus,
  } = useAuth()
  const authGenerationRef = useRef(authGeneration)
  useLayoutEffect(() => {
    authGenerationRef.current = authGeneration
  }, [authGeneration])
  const privateInboxSetup = usePrivateInboxSetup()
  const [privateInboxSigning, setPrivateInboxSigning] = useState(false)
  const cart = useCart()
  const search = Route.useSearch()
  const navigate = useNavigate()
  const shopperPricing = useShopperPricing()
  const shopperPresets = useShopperPresets()
  const btcUsdRateQuery = shopperPricing.rateQuery
  const wallets = useWallets()
  const checkoutWalletNetwork = getWalletNetworkFromLightningConfig(
    config.lightningNetwork
  )
  const eligibleWallets = wallets.wallets.filter(
    (candidate) =>
      candidate.network === checkoutWalletNetwork &&
      candidate.capabilities.includes("pay_invoice")
  )
  const readyWalletIds = new Set(
    eligibleWallets
      .filter(
        (wallet) =>
          getCheckoutWalletState({
            wallet,
            nwcSnapshot: wallets.nwcSnapshots[wallet.id],
            configuredNetwork: checkoutWalletNetwork,
          }).status === "pay-capable"
      )
      .map((wallet) => wallet.id)
  )
  const eligibleWalletDisplayLabels = getWalletDisplayLabels(eligibleWallets)
  const [weblnAvailable, setWeblnAvailable] = useState(false)
  const [paymentTargetSelection, setPaymentTargetSelection] =
    useState<CheckoutPaymentTarget | null>(null)
  const selectedPaymentTarget = resolveCheckoutPaymentTarget({
    selection: paymentTargetSelection,
    preferredRail: shopperPresets.preset.preferredRail,
    eligibleWallets,
    readyWalletIds,
    weblnAvailable,
  })
  const paymentTargetOptions = getCheckoutPaymentTargetOptions({
    eligibleWallets,
    selectedTarget: selectedPaymentTarget,
    weblnAvailable,
  })
  const selectedWalletTarget =
    selectedPaymentTarget.type === "wallet" ? selectedPaymentTarget : null
  const selectedWallet = resolveWalletPaymentInstance(wallets.wallets, {
    walletId: selectedWalletTarget?.walletId,
    providerId: selectedWalletTarget?.providerId,
    network: checkoutWalletNetwork,
  })
  const selectedPaymentTargetIsStale =
    selectedWalletTarget !== null && selectedWallet === null
  const selectedNwcSnapshot =
    selectedWallet?.providerId === "nwc"
      ? wallets.nwcSnapshots[selectedWallet.id]
      : null
  const wallet = getCheckoutWalletState({
    wallet: selectedWallet,
    nwcSnapshot: selectedNwcSnapshot,
    configuredNetwork: checkoutWalletNetwork,
  })

  const [step, setStep] = useState<CheckoutStep>("shipping")
  const checkoutWorkOwnerRef = useRef<string | null>(null)
  const checkoutWorkOwnerInitializedRef = useRef(false)
  const checkoutShippingInitializedRef = useRef(false)
  const presetMaySeedShippingRef = useRef(false)
  const presetSeededShippingRef = useRef(false)
  const presetIdentityRef = useRef<string | null>(null)
  const [shipping, setShipping] = useState<ShippingFormState>(
    DEFAULT_CHECKOUT_SHIPPING
  )
  const [note, setNote] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [shippingAttempted, setShippingAttempted] = useState(false)
  const [shippingErrors, setShippingErrors] = useState<
    ShippingValidationError[]
  >([])
  const [touchedShippingFields, setTouchedShippingFields] = useState<
    Set<ShippingFieldKey>
  >(() => new Set())
  const [connectOpen, setConnectOpen] = useState(false)
  const [signerReconnectPending, setSignerReconnectPending] = useState(false)
  // Synchronous re-entrancy guard for the payment flow. A `step`/`disabled`
  // check can't prevent a double-click because the state change doesn't commit
  // until React re-renders; this ref flips synchronously inside the click's
  // first tick so a second click is rejected before it can publish a duplicate
  // order (CND-89).
  const paymentInFlightRef = useRef(false)
  const autoZapStartedRef = useRef(false)
  const autoZapAuthorizationGenerationRef = useRef<number | null>(null)
  const payNowRef = useRef<
    (zapAuthorization?: HudZapAuthorization | null) => Promise<void>
  >(async () => undefined)
  const [autoZapAuthorization, setAutoZapAuthorization] =
    useState<HudZapAuthorization | null>(null)
  const [zapMode, setZapMode] = useState<CheckoutZapMode>("private_checkout")
  const [zapContent, setZapContent] = useState("")
  const [zapContentEdited, setZapContentEdited] = useState(false)
  const [pricingRefreshPending, setPricingRefreshPending] = useState(false)
  const [pricingRefreshFailedAt, setPricingRefreshFailedAt] = useState<
    number | null
  >(null)
  const btcUsdRate = btcUsdRateQuery.data ?? null
  const refetchBtcUsdRate = btcUsdRateQuery.refetch
  const btcUsdRateIsFetching = btcUsdRateQuery.isFetching
  const signerConnected = authSignerReadiness === "ready"
  const signedBuyerPubkey = signerConnected ? accountPubkey : null
  const draftOwnerIdentity = accountPubkey
  const authPending =
    authSignerReadiness === "pending" || restorePendingPubkey !== null
  // The app's checkout settings (config.checkout). With the defaults both
  // flows are offered and a visitor who is not signed in checks out as a
  // guest, so every value below is what it was before the settings existed.
  const payNowOffered = config.checkout.flows.includes("pay_now")
  const orderFirstOffered = config.checkout.flows.includes("order_first")
  const guestContactRequirements = {
    requirePhone: config.checkout.guest.requirePhone,
  }
  const signedOutVisitor =
    !authPending && !accountPubkey && authSignerReadiness === "disconnected"
  const isGuestCheckout = config.checkout.guest.enabled && signedOutVisitor
  // Guest checkout is off: the visitor must sign in before anything is sent.
  const signInRequiredForCheckout =
    !config.checkout.guest.enabled && signedOutVisitor
  const flowCopy = (message: string): string =>
    orderFirstOffered ? message : withoutOrderFirstHint(message)
  const shouldContinueBuyerSession = () =>
    signedBuyerPubkey
      ? isAuthGenerationCurrent(authGeneration)
      : isGuestGenerationCurrent(authGeneration)
  const signerBlockedMessage =
    authSignerReadiness === "unavailable"
      ? "Your Nostr account is connected, but its signer is unavailable. Reconnect it before sending this order. Nothing will be sent or paid until you reconnect."
      : authSignerReadiness === "incompatible"
        ? "This signer cannot encrypt private Nostr orders. Connect a signer with NIP-44 support before sending. Nothing will be sent or paid until you reconnect."
        : null

  const reconnectCheckoutSigner = useCallback(async () => {
    setSignerReconnectPending(true)
    try {
      await connect({ mode: "restore" })
    } finally {
      setSignerReconnectPending(false)
    }
  }, [connect])

  useEffect(() => {
    const authorityChanged =
      autoZapAuthorizationGenerationRef.current !== null &&
      autoZapAuthorizationGenerationRef.current !== authGeneration
    if (
      !accountPubkey ||
      !autoZapAuthorization ||
      (signerConnected && !authorityChanged)
    )
      return
    autoZapAuthorizationGenerationRef.current = null
    setAutoZapAuthorization(null)
    setError(
      "Signer recovery interrupted zap out. Review checkout and hold again after reconnecting."
    )
  }, [accountPubkey, authGeneration, autoZapAuthorization, signerConnected])

  useEffect(() => {
    if (authPending) return

    const preset = getIdentityBoundShippingPreset(
      draftOwnerIdentity,
      shopperPresets.presetOwnerPubkey,
      shopperPresets.preset.shipping
    )
    if (!checkoutShippingInitializedRef.current) {
      // The first settled identity decides the storage boundary. Until then,
      // checkout renders defaults and never reads draft address/contact values.
      const initialized = initializeCheckoutShippingSession(
        preset,
        draftOwnerIdentity
      )
      checkoutShippingInitializedRef.current = true
      presetIdentityRef.current = draftOwnerIdentity
      presetSeededShippingRef.current =
        !initialized.hasActiveDraft && preset !== null
      presetMaySeedShippingRef.current =
        !initialized.hasActiveDraft && preset === null
      setShipping(initialized.value)
      return
    }

    const previousIdentity = presetIdentityRef.current
    if (previousIdentity === draftOwnerIdentity) return
    presetIdentityRef.current = draftOwnerIdentity

    if (!previousIdentity && draftOwnerIdentity) {
      const initialized = initializeCheckoutShippingSession(
        preset,
        draftOwnerIdentity
      )
      presetSeededShippingRef.current =
        !initialized.hasActiveDraft && preset !== null
      presetMaySeedShippingRef.current =
        !initialized.hasActiveDraft && preset === null
      setShipping(initialized.value)
      return
    }

    clearCheckoutShippingSession()
    presetMaySeedShippingRef.current = !preset
    presetSeededShippingRef.current = preset !== null
    const next = preset
      ? getShippingFormFromPreset(preset)
      : DEFAULT_CHECKOUT_SHIPPING
    setShipping(next)
  }, [
    shopperPresets.preset.shipping,
    shopperPresets.presetOwnerPubkey,
    authPending,
    draftOwnerIdentity,
  ])

  useLayoutEffect(() => {
    if (authPending) return

    const previousOwner = checkoutWorkOwnerRef.current
    checkoutWorkOwnerRef.current = draftOwnerIdentity
    if (!checkoutWorkOwnerInitializedRef.current) {
      checkoutWorkOwnerInitializedRef.current = true
      return
    }
    if (previousOwner === draftOwnerIdentity) return
    setStep("shipping")
    if (previousOwner !== null) {
      setShipping(DEFAULT_CHECKOUT_SHIPPING)
    }
    setNote("")
    setPaymentTargetSelection(null)
    setAutoZapAuthorization(null)
    setZapContent("")
    setZapContentEdited(false)
    setError(null)
    setShippingAttempted(false)
    setShippingErrors([])
    setTouchedShippingFields(new Set())
  }, [authPending, draftOwnerIdentity])

  useEffect(() => {
    const preset = getIdentityBoundShippingPreset(
      draftOwnerIdentity,
      shopperPresets.presetOwnerPubkey,
      shopperPresets.preset.shipping
    )
    if (!preset) {
      if (presetSeededShippingRef.current) {
        presetSeededShippingRef.current = false
        setShipping(DEFAULT_CHECKOUT_SHIPPING)
      }
      return
    }
    if (!presetMaySeedShippingRef.current) return
    presetMaySeedShippingRef.current = false
    presetSeededShippingRef.current = true
    const next = getShippingFormFromPreset(preset)
    setShipping(next)
  }, [
    shopperPresets.preset.shipping,
    shopperPresets.presetOwnerPubkey,
    draftOwnerIdentity,
  ])

  const purchaseGroups = useMemo(
    () => groupCartPurchases(cart.items),
    [cart.items]
  )
  const matchingMerchantPurchases = search.merchant
    ? purchaseGroups.filter((group) => group.merchantPubkey === search.merchant)
    : purchaseGroups
  const selectedPurchase = search.purchase
    ? matchingMerchantPurchases.find((group) => group.id === search.purchase)
    : matchingMerchantPurchases.length === 1
      ? matchingMerchantPurchases[0]
      : undefined
  const selectedMerchant = selectedPurchase?.merchantPubkey
  // Async work must keep its originating buyer frame, not adopt a newer session.
  const getCheckoutReferralScope = useCallback(
    () => checkoutReferralSessionFence.getScope(accountPubkey, authGeneration),
    [accountPubkey, authGeneration]
  )
  useEffect(() => {
    if (!cart.hydrated || authPending) return
    getCheckoutReferralClaim(
      selectedMerchant,
      selectedPurchase?.id,
      selectedPurchase?.items ?? [],
      getCheckoutReferralScope()
    )
  }, [
    cart.hydrated,
    authPending,
    selectedMerchant,
    selectedPurchase?.id,
    selectedPurchase?.items,
    accountPubkey,
    authGeneration,
    getCheckoutReferralScope,
  ])
  const checkoutRecoveryScope = `${authGeneration}:${search.merchant ?? "none"}:${search.purchase ?? "none"}:${selectedPurchase?.id ?? "none"}:${cart.mutationSequence}`
  const [checkoutRecoveryResolution, setCheckoutRecoveryResolution] = useState<{
    scope: string
    blockingMessage: string | null
  } | null>(null)
  const checkoutRecoveryIsChecking =
    checkoutRecoveryResolution?.scope !== checkoutRecoveryScope
  const checkoutRecoveryBlockingMessage =
    checkoutRecoveryResolution?.scope === checkoutRecoveryScope
      ? checkoutRecoveryResolution.blockingMessage
      : null

  useEffect(() => {
    if (!cart.hydrated || authPending || paymentInFlightRef.current) return
    if (!accountPubkey && !isGuestCheckout) return
    let active = true
    const resolveRecovery = async (): Promise<void> => {
      const now = Date.now()
      const found = await findCheckoutOrderRecoveryForPurchase({
        purchase: selectedPurchase,
        accountPubkey,
        nowMs: now,
      })
      if (!active || authGenerationRef.current !== authGeneration) return
      if (paymentInFlightRef.current) return
      if (!found) {
        setCheckoutRecoveryResolution({
          scope: checkoutRecoveryScope,
          blockingMessage: null,
        })
        return
      }
      const blockingMessage = found.ownsOrder
        ? "A saved order must be continued in Orders before creating another order."
        : "This cart has a saved order under another buyer session. Switch back to that session and recover it in Orders."
      setCheckoutRecoveryResolution({
        scope: checkoutRecoveryScope,
        blockingMessage,
      })
      if (found.ownsOrder) {
        void navigate({
          to: "/orders",
          search: {
            order: found.order.orderId,
            counterparty: found.order.merchantPubkey,
          },
          replace: true,
        })
      }
    }
    void resolveRecovery().catch(() => {
      if (!active || authGenerationRef.current !== authGeneration) return
      const blockingMessage =
        "Order recovery state could not be checked. Reload before creating another order."
      setCheckoutRecoveryResolution({
        scope: checkoutRecoveryScope,
        blockingMessage,
      })
      setError(blockingMessage)
    })
    return () => {
      active = false
    }
  }, [
    accountPubkey,
    authGeneration,
    authPending,
    cart.hydrated,
    checkoutRecoveryScope,
    isGuestCheckout,
    navigate,
    selectedPurchase,
  ])

  const rawCheckoutItems = useMemo(() => {
    return selectedPurchase?.items ?? []
  }, [selectedPurchase])
  // Checkout consumes the same prepared per-merchant readiness the HUD and
  // cart warmed, so arriving within the freshness lease starts no new
  // blocking read. The authoritative live refresh still happens immediately
  // before order publication.
  const checkoutReadiness = useCartReadiness(rawCheckoutItems)
  const selectedMerchantReadiness = selectedPurchase
    ? checkoutReadiness.byPurchase.get(selectedPurchase.id)
    : undefined
  const emptyAvailability = useMemo(
    () => new Map<string, CartProductAvailability>(),
    []
  )
  const isAllDigital = useMemo(
    () =>
      rawCheckoutItems.length > 0 &&
      rawCheckoutItems.every((item) => item.format === "digital"),
    [rawCheckoutItems]
  )
  const shippingOptionCoordinates = useMemo(
    () => getCartShippingOptionCoordinates(rawCheckoutItems),
    [rawCheckoutItems]
  )
  const shippingRevisionKey = rawCheckoutItems
    .map(
      (item) =>
        `${item.productId}:${item.productUpdatedAt ?? 0}:${item.productEventId ?? "legacy"}`
    )
    .sort()
    .join("|")
  const {
    data: shippingOptionsData,
    isFetching: shippingOptionsIsFetching,
    isError: shippingOptionsIsError,
  } = useQuery({
    queryKey: [
      "canonicalShippingOptions",
      selectedMerchant,
      shippingOptionCoordinates,
      shippingRevisionKey,
      session.relayScope ?? "no-relay-scope",
    ],
    queryFn: ({ signal }) =>
      getShippingOptionsByCoordinates(shippingOptionCoordinates, {
        accountPubkey: signedBuyerPubkey,
        authenticatedPubkey: signedBuyerPubkey,
        shouldContinue: () => authGenerationRef.current === authGeneration,
        signal,
      }),
    enabled:
      !!selectedMerchant &&
      !isAllDigital &&
      shippingOptionCoordinates.length > 0,
    staleTime: 0,
    refetchOnMount: "always",
  })
  const preparedFulfillment = useMemo(
    () =>
      prepareCartFulfillment(
        rawCheckoutItems,
        shippingOptionsIsFetching || shippingOptionsIsError
          ? []
          : (shippingOptionsData ?? []),
        {
          country: shipping.country,
          subdivision: shipping.state,
          postalCode: shipping.postalCode,
        },
        btcUsdRate
      ),
    [
      rawCheckoutItems,
      shippingOptionsData,
      shippingOptionsIsError,
      shippingOptionsIsFetching,
      shipping.country,
      shipping.state,
      shipping.postalCode,
      btcUsdRate,
    ]
  )
  const checkoutItems = preparedFulfillment.items
  const fulfillmentLane = useMemo(
    () => getCartFulfillmentLane(checkoutItems),
    [checkoutItems]
  )
  const isShippingCheckout = fulfillmentLane === "shipping"
  const checkoutForm = {
    shipping,
    note,
    isGuestCheckout,
    isShippingCheckout,
    isAllDigital,
    guestContactRequirements,
  }
  const checkoutAvailability = {
    availabilityByProductId:
      selectedMerchantReadiness?.availabilityByProductId ?? emptyAvailability,
    readDecision:
      selectedMerchantReadiness?.readDecision ??
      ({
        status: "unverified",
        reason: "query_failed",
        diagnostics: [],
      } satisfies CartAvailabilityReadDecision),
    // Initial no-evidence read only; a background refresh keeps the prepared
    // evidence actionable instead of blocking every control.
    isChecking: selectedMerchantReadiness?.isChecking ?? false,
    refresh:
      selectedMerchantReadiness?.refresh ??
      (async (): Promise<MerchantCartRefreshResult> => ({
        availability: [],
        products: [],
        decision: {
          status: "unverified",
          reason: "query_failed",
          diagnostics: [],
        },
      })),
  }
  const checkoutAvailabilityMessage =
    selectedMerchantReadiness?.blockingMessage ?? null
  const checkoutEvidenceCheckingLabel = getCheckoutEvidenceCheckingLabel({
    availabilityChecking: checkoutAvailability.isChecking,
  })
  const checkoutEvidenceIsChecking = checkoutEvidenceCheckingLabel !== null
  const hasUnavailableCheckoutItems = checkoutAvailabilityMessage !== null
  const hasShippingPolicyQuote = checkoutItems.some(
    (item) => !!item.shippingPolicyQuote
  )
  const publicZapPolicy = useMemo(
    () => getCartPublicZapPolicy(checkoutItems),
    [checkoutItems]
  )
  const publicZapPolicyMessage =
    publicZapPolicy.disabledProductIds.length > 0
      ? "At least one product in this cart does not allow public zaps, so checkout will use a private invoice."
      : publicZapPolicy.missingPolicyProductIds.length > 0
        ? "At least one product is missing public zap policy metadata, so checkout will use a private invoice."
        : null
  const requiresCheckoutDetailsStep = isShippingCheckout || isGuestCheckout
  const requiresGuestEmail = isGuestCheckout
  const requiresGuestPhone =
    isGuestCheckout && guestContactRequirements.requirePhone
  const liveShippingErrors = (() => {
    if (isAllDigital) {
      return isGuestCheckout
        ? validateGuestContactFields(shipping, guestContactRequirements)
        : []
    }
    return isGuestCheckout
      ? validateGuestShippingFields(shipping, guestContactRequirements)
      : validateShippingFields(shipping)
  })()

  const physicalItemsMissingShippingZone =
    isShippingCheckout && hasPhysicalItemsMissingShippingZone(checkoutItems)
  const shippingOptionsAvailable =
    !isShippingCheckout || getCartShippingOptionsAvailable(checkoutItems)

  const checkoutShippingCost = useMemo(
    () => getCheckoutShippingCost(checkoutItems, btcUsdRate),
    [btcUsdRate, checkoutItems]
  )
  const pricingPreview = useMemo(
    () => buildCheckoutPricingIntent(checkoutItems, btcUsdRate, Date.now()),
    [btcUsdRate, checkoutItems]
  )
  const paymentPathEnabled = pricingPreview.status === "ok"
  const hasUnpricedCheckoutItems = pricingPreview.status !== "ok"
  const merchantTrust = useMerchantTrustContext({
    merchantPubkey: selectedMerchant ?? null,
    requireCompleteProfileEvidence: true,
  })
  const merchantLud16 = getMerchantPaymentLud16({
    profileState: merchantTrust.profileEvidenceState,
    lud16: merchantTrust.profileEvidenceLud16,
  })
  // Shared LNURL-pay metadata preflight: the same cached read the HUD and
  // cart warmed while this merchant had items in the cart. The lease and
  // Lightning-address key control refresh; no invoice is requested here.
  const queryClient = useQueryClient()
  const lnurlPreflight = useMerchantLnurlPreflight(merchantLud16)
  const lnurlProbing = lnurlPreflight.status === "pending"
  const lnurlPayAvailable = lnurlPreflight.status === "ready"
  const lnurlPayMetadata = lnurlPreflight.metadata
  const lnurlAllowsNostr = lnurlPayMetadata?.allowsNostr === true
  const merchantPaymentReadiness = getMerchantPaymentReadiness({
    profileState: merchantTrust.profileEvidenceState,
    lud16: merchantLud16,
    lnurlStatus: lnurlPreflight.status,
  })
  const guestZapMode: CheckoutZapMode = "private_checkout"
  const selectedZapMode = hasShippingPolicyQuote
    ? "private_checkout"
    : isGuestCheckout
      ? guestZapMode
      : zapMode

  const zapVisibility = getCheckoutZapVisibility(selectedZapMode)
  const zapContentEditable = isPublicZapContentEditable(
    selectedZapMode,
    publicZapPolicy.effectiveZapMessagePolicy
  )
  const shopperZapContentEditable =
    publicZapPolicy.effectiveZapMessagePolicy === "custom"
  const publicZapModeDescription = publicZapPolicyMessage
    ? publicZapPolicyMessage
    : !lnurlAllowsNostr
      ? "This merchant wallet does not advertise public zap receipts."
      : shopperZapContentEditable
        ? "Include an editable public zap comment."
        : "Use the merchant's generic public zap comment."
  const merchantName = merchantTrust.merchantName
  const selectZapMode = useCallback(
    (nextMode: CheckoutZapMode) => {
      setZapMode(nextMode)
      setZapContent(
        buildDefaultZapContent({
          items: checkoutItems,
          merchantName,
          mode: nextMode,
        })
      )
      setZapContentEdited(false)
    },
    [checkoutItems, merchantName]
  )

  useEffect(() => {
    if (zapContentEdited || checkoutItems.length === 0) return
    setZapContent(
      buildDefaultZapContent({
        items: checkoutItems,
        merchantName,
        mode: selectedZapMode,
      })
    )
  }, [checkoutItems, merchantName, selectedZapMode, zapContentEdited])

  useEffect(() => {
    if (isGuestCheckout) return
    if (
      !publicZapPolicy.publicZapsAllowed &&
      isCheckoutPublicZapMode(zapMode)
    ) {
      setZapMode("private_checkout")
    }
  }, [isGuestCheckout, publicZapPolicy.publicZapsAllowed, zapMode])

  useEffect(() => {
    if (!zapContentEditable && zapContentEdited) {
      setZapContentEdited(false)
    }
  }, [zapContentEditable, zapContentEdited])

  useEffect(() => {
    if (!paymentPathEnabled) {
      setWeblnAvailable(false)
      return
    }
    const check = () => setWeblnAvailable(hasWebLN())
    check()
    const timer = window.setTimeout(check, 1000)
    window.addEventListener("focus", check)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener("focus", check)
    }
  }, [paymentPathEnabled])

  useEffect(() => {
    if (isGuestCheckout) return
    if (lnurlPayAvailable && !lnurlAllowsNostr) {
      setZapMode("private_checkout")
    }
  }, [isGuestCheckout, lnurlAllowsNostr, lnurlPayAvailable])

  const pricingPreviewIsStale =
    pricingPreview.status === "error" && pricingPreview.code === "stale_quote"
  const pricingRefreshState: CheckoutPricingRefreshState =
    pricingPreview.status === "ok"
      ? "ready"
      : pricingPreview.code === "stale_quote"
        ? pricingRefreshPending || btcUsdRateIsFetching
          ? "refreshing"
          : "stale_retryable"
        : "unavailable"

  const refreshCheckoutPricing = useCallback(
    async (force = false): Promise<void> => {
      if (pricingRefreshPending) return

      const now = Date.now()
      if (
        !force &&
        pricingRefreshFailedAt !== null &&
        now - pricingRefreshFailedAt < CHECKOUT_PRICE_REFRESH_RETRY_MS
      ) {
        return
      }

      setPricingRefreshPending(true)
      try {
        const refetched = await Promise.race([
          refetchBtcUsdRate().then((result) => result.data ?? null),
          new Promise<null>((resolve) =>
            window.setTimeout(
              () => resolve(null),
              CHECKOUT_PRICE_REFRESH_TIMEOUT_MS
            )
          ),
        ])
        const next = buildCheckoutPricingIntent(
          checkoutItems,
          refetched,
          Date.now()
        )
        setPricingRefreshFailedAt(next.status === "ok" ? null : Date.now())
      } catch {
        setPricingRefreshFailedAt(Date.now())
      } finally {
        setPricingRefreshPending(false)
      }
    },
    [
      checkoutItems,
      pricingRefreshFailedAt,
      pricingRefreshPending,
      refetchBtcUsdRate,
    ]
  )

  useEffect(() => {
    if (!pricingPreviewIsStale) {
      if (pricingRefreshFailedAt !== null) setPricingRefreshFailedAt(null)
      return
    }
    void refreshCheckoutPricing(false)
  }, [pricingPreviewIsStale, pricingRefreshFailedAt, refreshCheckoutPricing])

  const shippingRegionRequirement = getShippingRegionRequirement(
    shipping.country
  )
  const walletPaymentConstraint = paymentPathEnabled
    ? getKnownWalletPaymentConstraint({
        amountMsats:
          pricingPreview.status === "ok" ? pricingPreview.totalMsats : null,
        balance: wallet.balance,
        budget: wallet.budget,
        methods: wallet.info?.methods,
        formatSatsAmount: (sats) =>
          shopperPricing.formatSatsAmount(sats).primary,
      })
    : null
  const selectedPaymentTargetDescription = getCheckoutPaymentTargetDescription({
    target: selectedPaymentTarget,
    zapMode: selectedZapMode,
    walletConstraint: walletPaymentConstraint,
    weblnAvailable,
    walletTargetStale: selectedPaymentTargetIsStale,
  })
  const {
    shippingCheckoutState,
    shippingEligibleForFastCheckout,
    currentAddressValidity,
    canAttemptLightningPayment,
    requiresPublicZap,
    fastEligibilityInput,
    fastEligible,
    firstFastUnavailableReason,
    manualInvoiceEligible,
    directCheckoutEligible,
    pricingOnlyFastCheckoutBlocker,
    showFastCheckoutSurface,
  } = deriveCheckoutEligibility({
    form: checkoutForm,
    checkoutItems,
    shippingOptionsIsFetching,
    physicalItemsMissingShippingZone,
    shippingOptionsAvailable,
    paymentPathEnabled,
    selectedWallet,
    wallet,
    walletPaymentConstraint,
    wallets,
    selectedPaymentTarget,
    selectedPaymentTargetIsStale,
    weblnAvailable,
    selectedZapMode,
    zapVisibility,
    lnurlPayAvailable,
    lnurlAllowsNostr,
    lnurlPayMetadata,
    publicZapPolicy,
    pricingPreview,
    pricingPreviewIsStale,
    merchantLud16,
    merchantTrust,
    checkoutShippingCost,
    payNowOffered,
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
  const shippingStatusMessage = (() => {
    switch (shippingCheckoutState) {
      case "not_required":
        return "This cart does not require shipping."
      case "loading":
        return "Checking signed shipping terms before direct payment is offered."
      case "missing_product_zone":
        return "Shipping needs coordination with the merchant for one or more products. You can send the order first."
      case "no_published_rule":
        return "The signed shipping terms could not be resolved. You can still send the order first."
      case "allowed":
        return currentAddressValidity.canDirectPay
          ? "The signed shipping terms cover this destination."
          : "Shipping may cover this destination, but address validity still needs attention."
      case "country_unsupported":
        return "Zap out is unavailable for this destination. You can still send the order first."
      case "postal_restricted":
        return "Zap out is unavailable for this postal code. You can still send the order first."
    }
  })()

  function updateShipping<K extends keyof ShippingFormState>(
    field: K,
    value: ShippingFormState[K]
  ): void {
    presetMaySeedShippingRef.current = false
    presetSeededShippingRef.current = false
    const normalizedValue =
      field === "phone"
        ? (sanitizeShippingPhoneInput(String(value)) as ShippingFormState[K])
        : value
    const next = {
      ...shipping,
      [field]: normalizedValue,
      ...(field === "firstName" || field === "lastName" ? { name: "" } : {}),
    }
    setShipping(next)
    writeCheckoutShippingSession(next, undefined, undefined, draftOwnerIdentity)
    setShippingErrors(validateCheckoutDetails(checkoutForm, next))
    if (isValidationField(field)) {
      markShippingFieldTouched(field)
    }
    // An armed zap out was authorized against the details the shopper held on.
    // Editing delivery details withdraws that authorization.
    if (autoZapAuthorization) {
      setAutoZapAuthorization(null)
      setError(
        "Delivery details changed after zap out was armed. Review checkout before paying."
      )
    }
  }

  function validateCheckoutDetailsForSubmit(): boolean {
    if (!requiresCheckoutDetailsStep) return true
    if (checkoutEvidenceIsChecking) {
      setError(
        `Wait while ${config.app.name} checks current product and fulfillment evidence.`
      )
      return false
    }
    if (checkoutAvailabilityMessage) {
      setError(checkoutAvailabilityMessage)
      return false
    }
    setShippingAttempted(true)
    setTouchedShippingFields(new Set(SHIPPING_VALIDATION_FIELDS))
    const errors = liveShippingErrors
    setShippingErrors(errors)
    const blockingMessage = getShippingStepBlockingMessage({
      hasUnpricedCheckoutItems,
      shippingErrors: errors,
    })
    if (blockingMessage) {
      setError(blockingMessage)
      const firstField = errors[0]?.field
      if (firstField) {
        window.requestAnimationFrame(() => {
          const fieldId: Record<ShippingFieldKey, string> = {
            country: "ship-country",
            firstName: "ship-first-name",
            lastName: "ship-last-name",
            street: "ship-street",
            postalCode: "ship-postal",
            city: "ship-city",
            state: "ship-state",
            email: "ship-email",
            phone: "ship-phone",
          }
          document.getElementById(fieldId[firstField])?.focus()
        })
      }
      return false
    }

    setError(null)
    return true
  }

  function markShippingFieldTouched(field: ShippingFieldKey): void {
    setTouchedShippingFields((current) => {
      if (current.has(field)) return current
      const next = new Set(current)
      next.add(field)
      return next
    })
  }

  // Clear inline error when all validation errors are resolved
  useEffect(() => {
    if (
      shippingAttempted &&
      shippingErrors.length === 0 &&
      error === "Fix the highlighted fields to continue."
    ) {
      setError(null)
    }
  }, [error, shippingAttempted, shippingErrors.length])

  // ─── Order-first path (existing flow) ───────────────────────────────────

  // Merchant replies are private messages to the buyer's declared inbox. A
  // signed-in buyer without one gets it set up here (one signer request).
  // Checkout never waits on the result: Orders shows a notice when the inbox
  // is still not ready.
  async function ensureBuyerPrivateInbox(): Promise<void> {
    try {
      await privateInboxSetup.ensure({
        onSignatureRequest: () => setPrivateInboxSigning(true),
      })
    } catch {
      // Inbox setup is best effort and must not stop the order.
    } finally {
      setPrivateInboxSigning(false)
    }
  }

  // Built every render, not memoised: a send runs with the values of the
  // render that started it, and its session checks compare this render's
  // auth generation with the live one.
  const checkoutScope: CheckoutScope = {
    selectedMerchant,
    selectedPurchase,
    rawCheckoutItems,
    checkoutItems,
    form: checkoutForm,
    signedBuyerPubkey,
    draftOwnerIdentity,
    signer,
    authSignerReadiness,
    signerBlockedMessage,
    authMethod,
    authGeneration,
    authGenerationRef,
    shouldContinueBuyerSession,
    getCheckoutReferralScope,
    payNowOffered,
    orderFirstOffered,
    signInRequiredForCheckout,
    isGuestCheckout,
    checkoutRecoveryIsChecking,
    checkoutRecoveryBlockingMessage,
    checkoutEvidenceIsChecking,
    hasUnpricedCheckoutItems,
    checkoutShippingCost,
    eligibility: { shippingEligibleForFastCheckout, fastEligibilityInput },
    merchantTrust,
    merchantLud16,
    selectedZapMode,
    publicZapPolicy,
    zapContent,
    zapContentEdited,
    selectedPaymentTarget,
    selectedPaymentTargetIsStale,
    selectedWallet,
    wallet,
    weblnAvailable,
    shopperPricing,
    rateQuery: btcUsdRateQuery,
    availability: checkoutAvailability,
    cart,
    paymentInFlight: paymentInFlightRef,
    setError,
    setStep,
    setWeblnAvailable,
    validateCheckoutDetailsForSubmit,
    ensureBuyerPrivateInbox,
    getFreshLnurlMetadata,
    hasWebLN,
    showReviewedRate: (rate) => {
      queryClient.setQueryData(getBtcUsdRateQueryKey(), rate)
    },
    refreshShippingOptions: () => {
      void queryClient.invalidateQueries({
        queryKey: ["canonicalShippingOptions"],
      })
    },
    navigate,
  }

  const placeOrder = (): Promise<void> => placeCheckoutOrder(checkoutScope)

  // ─── Fast zap path ───────────────────────────────────────────────────────

  /**
   * Reuses the shared LNURL preflight result while it is inside its lease and
   * bound to the same Lightning address; otherwise fetches fresh metadata.
   * The payment attempt therefore refetches only when the cached evidence is
   * absent, expired, or changed rather than unconditionally at every layer.
   */
  /**
   * Payment-time metadata read. Reuses the shared preflight cache entry while
   * it is fresh and otherwise makes one direct request with no retry, so the
   * amount-range and public-zap checks below always run on current metadata.
   */
  async function getFreshLnurlMetadata(
    lud16: string
  ): Promise<Awaited<ReturnType<typeof fetchLnurlPayMetadata>>> {
    const normalized = normalizeMerchantLnurlAddress(lud16)
    if (!normalized) return fetchLnurlPayMetadata(lud16)
    return queryClient.fetchQuery(
      merchantLnurlPreflightQueryOptions(normalized, {
        bounded: false,
        retry: false,
      })
    )
  }

  const payNow = (
    zapAuthorization: HudZapAuthorization | null = null
  ): Promise<void> => payCheckoutNow(checkoutScope, zapAuthorization)

  payNowRef.current = payNow
  useEffect(() => {
    if (search.intent !== "zap" || autoZapStartedRef.current) return
    const authorization = consumeHudZapIntent(
      selectedMerchant,
      selectedPurchase?.id
    )
    if (authorization) {
      autoZapAuthorizationGenerationRef.current = authGeneration
      setAutoZapAuthorization(authorization)
    }
    void navigate({
      to: "/checkout",
      search: {
        merchant: selectedMerchant,
        purchase: selectedPurchase?.id,
      },
      replace: true,
    })
  }, [
    authGeneration,
    navigate,
    search.intent,
    selectedMerchant,
    selectedPurchase?.id,
  ])

  const { autoZapInputsResolving, checkoutFlowBlockingMessage } =
    deriveCheckoutAutoZapState({
      authPending,
      wallets,
      wallet,
      merchantTrust,
      lnurlProbing,
      isGuestCheckout,
      lnurlPayAvailable,
      lnurlAllowsNostr,
      selectedZapMode,
      shippingOptionsIsFetching,
      shippingCheckoutState,
      checkoutAvailability,
      pricingRefreshState,
      orderFirstOffered,
      directCheckoutEligible,
      pricingOnlyFastCheckoutBlocker,
      firstFastUnavailableReason,
    })

  useEffect(() => {
    if (
      !autoZapAuthorization ||
      autoZapStartedRef.current ||
      autoZapInputsResolving
    ) {
      return
    }
    if (!signerConnected) {
      autoZapAuthorizationGenerationRef.current = null
      setAutoZapAuthorization(null)
      setError(
        "Signer recovery interrupted zap out. Review checkout and hold again after reconnecting."
      )
      return
    }
    if (autoZapAuthorizationGenerationRef.current !== authGeneration) {
      autoZapAuthorizationGenerationRef.current = null
      setAutoZapAuthorization(null)
      setError(
        "Signer recovery interrupted zap out. Review checkout and hold again after reconnecting."
      )
      return
    }
    if (hasUnavailableCheckoutItems) {
      setAutoZapAuthorization(null)
      setError(
        "An item in this order is unavailable. Review checkout before paying."
      )
      return
    }
    if (!fastEligible) {
      setAutoZapAuthorization(null)
      setError(
        firstFastUnavailableReason ??
          "Zap out is unavailable for this order. Review checkout before paying."
      )
      setStep("payment")
      return
    }
    const rejection = getHudZapAuthorizationRejection(autoZapAuthorization, {
      merchantPubkey: selectedMerchant,
      purchaseId: selectedPurchase?.id,
      buyerPubkey: signedBuyerPubkey,
      items: checkoutItems,
      totalMsats:
        pricingPreview.status === "ok" ? pricingPreview.totalMsats : null,
    })
    if (rejection) {
      setAutoZapAuthorization(null)
      setError(
        rejection === "expired"
          ? "Zap out expired while checkout confirmed payment details. Review checkout before paying."
          : "Cart or payment details changed after zap out was armed. Review checkout before paying."
      )
      return
    }
    // Claim the authorization into this automatic attempt. It is consumed
    // exactly once: state clears before the attempt starts, so every
    // success, failure, or cancellation leaves no armed token behind and a
    // later manual hold starts a fresh attempt without inheriting it.
    autoZapStartedRef.current = true
    autoZapAuthorizationGenerationRef.current = null
    setAutoZapAuthorization(null)
    void payNowRef.current(autoZapAuthorization)
  }, [
    autoZapAuthorization,
    autoZapInputsResolving,
    authGeneration,
    checkoutItems,
    fastEligible,
    firstFastUnavailableReason,
    hasUnavailableCheckoutItems,
    pricingPreview,
    selectedMerchant,
    selectedPurchase?.id,
    signerConnected,
    signedBuyerPubkey,
  ])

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
                        <Label htmlFor="ship-country">
                          Country{" "}
                          <span className="text-[var(--error-text)]">*</span>
                        </Label>
                        <Combobox
                          id="ship-country"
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
                          <Label htmlFor="ship-first-name">
                            First name{" "}
                            <span className="text-[var(--error-text)]">*</span>
                          </Label>
                          <Input
                            id="ship-first-name"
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
                          <Label htmlFor="ship-last-name">
                            Last name{" "}
                            <span className="text-[var(--error-text)]">*</span>
                          </Label>
                          <Input
                            id="ship-last-name"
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
                        <Label htmlFor="ship-street">
                          Street address{" "}
                          <span className="text-[var(--error-text)]">*</span>
                        </Label>
                        <Input
                          id="ship-street"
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
                          <Label htmlFor="ship-postal">
                            Postal/ZIP code{" "}
                            <span className="text-[var(--error-text)]">*</span>
                          </Label>
                          <Input
                            id="ship-postal"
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
                          <Label htmlFor="ship-city">
                            City{" "}
                            <span className="text-[var(--error-text)]">*</span>
                          </Label>
                          <Input
                            id="ship-city"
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
                          <Label htmlFor="ship-state">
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
                            id="ship-state"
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
                        <Label htmlFor="ship-phone">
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
                          id="ship-phone"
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
                        <Label htmlFor="ship-email">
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
                          id="ship-email"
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
                            <div>{flowCopy(shippingStatusMessage)}</div>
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
                            {flowCopy(
                              "Choose another payment target before zap out. You can still send the order first."
                            )}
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
                            : "Zap out with Lightning"}
                        </div>
                      </div>
                      <p className="mt-2 text-sm leading-6 text-[var(--text-secondary)]">
                        {pricingOnlyFastCheckoutBlocker
                          ? `The cart total is visible, but direct payment needs a fresh conversion before funds can move. ${config.app.name} is refreshing it now.`
                          : flowCopy(selectedPaymentTargetDescription)}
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
                    {flowCopy(
                      error ||
                        checkoutRecoveryBlockingMessage ||
                        checkoutFlowBlockingMessage ||
                        ""
                    )}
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
                        <OrderIcon className="h-4 w-4" />
                        Send order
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
                      <OrderIcon className="h-4 w-4" />
                      {checkoutEvidenceCheckingLabel
                        ? checkoutEvidenceCheckingLabel
                        : hasUnavailableCheckoutItems
                          ? "Update cart quantities"
                          : hasUnpricedCheckoutItems
                            ? "Price unavailable"
                            : "Send order"}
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
