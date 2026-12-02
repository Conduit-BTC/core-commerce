import { createFileRoute, Link, useNavigate } from "@tanstack/react-router"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  config,
  formatNpub,
  formatPubkey,
  getProductImageCandidates,
  pubkeyToNpub,
  useAuth,
  type CommercePriceLike,
  type Product,
  type ShopperPriceDisplay,
  type ShopperPriceDisplayOptions,
  findRequestedBuyerOrder,
  type BuyerOrderRow,
  type BuyerOrders,
  getOrderFilterPhase,
  getPaymentEvidenceLabel,
  isBuyerOrderPaid,
  type OrderHeaderStatus,
  type OrderViewModel,
  useBuyerOrderDetail,
  useBuyerOrders,
  useSelectedBuyerOrder,
  useShopperPricing,
} from "@conduit-markets/core"

import {
  CommerceInboxRecovery,
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  LightningStrikeOverlay,
  OrderMessagesWidget,
  ProtectedInboxNotice,
  SearchInput,
  SignerRecoveryNotice,
  RefreshChip,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  StatusPill,
  StatusStepper,
} from "@conduit-markets/ui"
import {
  Check,
  ChevronRight,
  LoaderCircle,
  MessageCircle,
  ReceiptText,
  RotateCw,
  ShoppingBag,
  Trash2,
} from "lucide-react"
import { ConversationProfilePicture } from "../components/ConversationProfilePicture"
import { MarketProjectTip } from "../components/MarketProjectTip"
import { CopyButton } from "../components/CopyButton"
import { ExternalWalletPanel } from "../components/ExternalWalletPanel"
import { getMerchantDisplayName } from "../components/MerchantIdentity"
import {
  PAYMENT_TARGET_SELECT_TRIGGER_CLASS_NAME,
  PaymentTargetSelectContent,
  PaymentTargetSelectValue,
} from "../components/PaymentTargetSelectContent"
import { getOrderReplyInboxNotice } from "../lib/order-reply-inbox-notice"
import {
  buildOrderTimeline,
  describeUnclearWalletAnswer,
  getOrderPaymentFailureDetail,
  getOrderPaymentMethodLabel,
} from "../lib/order-view"

type PriceFormatter = (
  price: CommercePriceLike,
  options?: ShopperPriceDisplayOptions
) => ShopperPriceDisplay

type OrdersSearch = {
  order?: string
  counterparty?: string
  focus?: "payment"
}

const ORDERS_SEARCH_DEFAULT: OrdersSearch = {}

export const Route = createFileRoute("/orders")({
  validateSearch: (search: Record<string, unknown>): OrdersSearch => {
    const order = search.order
    if (typeof order !== "string" || order.length === 0) {
      return ORDERS_SEARCH_DEFAULT
    }
    return {
      order,
      ...(typeof search.counterparty === "string" &&
      /^[0-9a-f]{64}$/.test(search.counterparty)
        ? { counterparty: search.counterparty }
        : {}),
      ...(search.focus === "payment" ? { focus: "payment" as const } : {}),
    }
  },
  component: OrdersPage,
})

const TONE_VARIANT: Record<
  OrderHeaderStatus["tone"],
  "warning" | "success" | "info" | "error" | "neutral"
> = {
  success: "success",
  info: "info",
  warning: "warning",
  error: "error",
  neutral: "neutral",
}

function formatOrderTotal(
  vm: OrderViewModel,
  formatSats: (sats: number) => string
): string {
  return formatSats(vm.totalSats!)
}

function OrderHeaderPill({ status }: { status: OrderHeaderStatus }) {
  const showCustomSpinner = status.showSpinner

  return (
    <span className="inline-flex items-center gap-2">
      <StatusPill
        variant={TONE_VARIANT[status.tone]}
        className="capitalize"
        noIcon={showCustomSpinner}
      >
        {showCustomSpinner ? (
          <LoaderCircle className="h-3 w-3 animate-spin" />
        ) : null}
        {status.primaryLabel}
      </StatusPill>
      <span className="text-xs text-[var(--text-secondary)]">
        · {status.detailLabel}
      </span>
    </span>
  )
}

function StatusNotice({
  variant,
  title,
  detail,
  children,
}: {
  variant: "warning" | "success" | "info" | "error" | "neutral"
  title: string
  detail?: string
  children: React.ReactNode
}) {
  return (
    <section className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <StatusPill variant={variant}>{title}</StatusPill>
          {detail ? (
            <span className="text-sm text-[var(--text-secondary)]">
              {detail}
            </span>
          ) : null}
        </div>
        <div>{children}</div>
      </div>
    </section>
  )
}

function MerchantAvatar({
  pubkey,
  name,
  picture,
}: {
  pubkey: string
  name: string
  picture?: string
}) {
  return (
    <div className="h-11 w-11 shrink-0 overflow-hidden rounded-full border border-[var(--border)] bg-[var(--surface-elevated)]">
      <ConversationProfilePicture
        src={picture}
        alt={name || formatNpub(pubkey, 8)}
      />
    </div>
  )
}

function OrderListCard({
  row,
  merchantName,
  merchantPicture,
  active,
  formatSats,
  onClick,
}: {
  row: BuyerOrderRow
  merchantName: string
  merchantPicture?: string
  active: boolean
  formatSats: (sats: number) => string
  onClick: () => void
}) {
  const itemTitle = row.vm.items[0]?.displayTitle ?? "Order"
  return (
    // eslint-disable-next-line no-restricted-syntax -- Legacy control; adopt @conduit-markets/ui when this surface changes.
    <button
      type="button"
      onClick={onClick}
      data-order-id={row.orderId}
      className={[
        "w-full rounded-[var(--radius-md)] border p-3 text-left transition-[border-color,background-color]",
        active
          ? // Selected: subtle purple wash from the primary token.
            "border-[color-mix(in_srgb,var(--primary-500)_40%,transparent)] bg-[color-mix(in_srgb,var(--primary-500)_2%,transparent)]"
          : "border-[var(--border)] bg-[var(--surface-elevated)] hover:border-[var(--text-secondary)] hover:bg-[var(--surface)]",
      ].join(" ")}
    >
      <div className="flex items-start gap-3">
        <MerchantAvatar
          pubkey={row.merchantPubkey}
          name={merchantName}
          picture={merchantPicture}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <div className="truncate text-sm font-medium text-[var(--text-primary)]">
              {merchantName}
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">
              {new Date(row.updatedAt).toLocaleDateString()}
            </div>
          </div>
          <div className="mt-0.5 truncate text-sm text-[var(--text-secondary)]">
            {itemTitle}
          </div>
          {typeof row.vm.totalSats === "number" && (
            <div className="mt-0.5 text-sm font-medium text-secondary-300">
              {formatOrderTotal(row.vm, formatSats)}
            </div>
          )}
          <div className="mt-2 flex items-center gap-2">
            <StatusPill
              variant={TONE_VARIANT[row.headerStatus.tone]}
              className="capitalize"
              noIcon={row.headerStatus.showSpinner}
            >
              {row.headerStatus.showSpinner ? (
                <LoaderCircle className="h-3 w-3 animate-spin" />
              ) : null}
              {row.headerStatus.primaryLabel}
            </StatusPill>
            {row.headerStatus.actionNeeded && (
              <span className="h-2 w-2 shrink-0 rounded-full bg-warning" />
            )}
          </div>
        </div>
      </div>
    </button>
  )
}

function MobileOrderFilterPills({
  tab,
  onChange,
}: {
  tab: PhaseTab
  onChange: (tab: PhaseTab) => void
}) {
  const options: Array<{ value: PhaseTab; label: string }> = [
    { value: "all", label: "All" },
    { value: "pending", label: "Pending" },
    { value: "in_progress", label: "In Progress" },
    { value: "completed", label: "Completed" },
  ]

  return (
    <div className="py-1">
      <div
        className="flex gap-2 overflow-x-auto overscroll-x-contain px-1 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={{
          maskImage:
            "linear-gradient(to right, black 0, black calc(100% - 12px), transparent 100%)",
          WebkitMaskImage:
            "linear-gradient(to right, black 0, black calc(100% - 12px), transparent 100%)",
        }}
      >
        {options.map((option) => {
          const active = tab === option.value
          return (
            // eslint-disable-next-line no-restricted-syntax -- Legacy control; adopt @conduit-markets/ui when this surface changes.
            <button
              key={option.value}
              type="button"
              onClick={() => onChange(option.value)}
              className={[
                "shrink-0 rounded-[var(--radius-sm)] border px-4 py-2 text-sm font-medium transition-[border-color,background-color,color]",
                active
                  ? "border-[color-mix(in_srgb,var(--primary-500)_40%,transparent)] bg-[color-mix(in_srgb,var(--primary-500)_12%,transparent)] text-[var(--text-primary)]"
                  : "border-[var(--border)] bg-[color-mix(in_srgb,var(--surface-elevated)_92%,transparent)] text-[var(--text-secondary)] hover:border-[var(--text-secondary)] hover:text-[var(--text-primary)]",
              ].join(" ")}
              aria-pressed={active}
            >
              {option.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function MobileOrdersScroller({
  rows,
  selectedOrderId,
  merchantName,
  formatSats,
  onSelect,
}: {
  rows: BuyerOrderRow[]
  selectedOrderId: string | null
  merchantName: (pk: string) => string
  formatSats: (sats: number) => string
  onSelect: (orderId: string) => void
}) {
  const cardRefs = useRef<Map<string, HTMLButtonElement>>(new Map())

  // Keep the natural order; scroll the selected order into view instead.
  useEffect(() => {
    if (!selectedOrderId) return
    cardRefs.current.get(selectedOrderId)?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
      inline: "center",
    })
  }, [selectedOrderId])

  return (
    <section className="min-w-0 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-4">
      {rows.length === 0 ? (
        <div className="rounded-[var(--radius-md)] border border-dashed border-[var(--border)] bg-[var(--surface-elevated)] px-4 py-5 text-sm text-[var(--text-secondary)]">
          No orders match this filter.
        </div>
      ) : (
        <div
          className="min-w-0 overflow-x-auto overscroll-x-contain touch-pan-x [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          style={{
            maskImage:
              "linear-gradient(to right, black 0, black calc(100% - 20px), transparent 100%)",
            WebkitMaskImage:
              "linear-gradient(to right, black 0, black calc(100% - 20px), transparent 100%)",
          }}
        >
          <div className="flex min-w-max gap-3 pb-1 pr-14 snap-x snap-mandatory">
            {rows.map((row) => {
              const active = row.id === selectedOrderId
              return (
                // eslint-disable-next-line no-restricted-syntax -- Legacy control; adopt @conduit-markets/ui when this surface changes.
                <button
                  key={row.id}
                  type="button"
                  ref={(el) => {
                    if (el) cardRefs.current.set(row.id, el)
                    else cardRefs.current.delete(row.id)
                  }}
                  onClick={() => onSelect(row.id)}
                  className={[
                    "w-[16.5rem] shrink-0 snap-start rounded-[var(--radius-md)] border p-4 text-left transition-[border-color,background-color,transform]",
                    active
                      ? "border-[color-mix(in_srgb,var(--primary-500)_45%,transparent)] bg-[color-mix(in_srgb,var(--primary-500)_7%,transparent)]"
                      : "border-[var(--border)] bg-[var(--surface-elevated)] hover:border-[var(--text-secondary)] hover:bg-[var(--surface)]",
                  ].join(" ")}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-[var(--text-primary)]">
                        {merchantName(row.merchantPubkey)}
                      </div>
                      <div className="mt-1 truncate text-sm text-[var(--text-secondary)]">
                        {row.vm.items[0]?.displayTitle ?? "Order"}
                      </div>
                    </div>
                    <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                  </div>
                  <div className="mt-3 flex items-center gap-2">
                    <StatusPill
                      variant={TONE_VARIANT[row.headerStatus.tone]}
                      className="capitalize"
                      noIcon={row.headerStatus.showSpinner}
                    >
                      {row.headerStatus.showSpinner ? (
                        <LoaderCircle className="h-3 w-3 animate-spin" />
                      ) : null}
                      {row.headerStatus.primaryLabel}
                    </StatusPill>
                    {typeof row.vm.totalSats === "number" && (
                      <span className="text-xs font-medium text-secondary-300">
                        {formatOrderTotal(row.vm, formatSats)}
                      </span>
                    )}
                    {row.headerStatus.actionNeeded ? (
                      <span className="h-2 w-2 shrink-0 rounded-full bg-warning" />
                    ) : null}
                  </div>
                </button>
              )
            })}
          </div>
        </div>
      )}
    </section>
  )
}

function OrderItemsSection({
  vm,
  productsById,
  formatPrice,
  formatSats,
}: {
  vm: OrderViewModel
  productsById: Map<string, Product>
  formatPrice: PriceFormatter
  formatSats: (sats: number) => string
}) {
  return (
    <section className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-5">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
        <ShoppingBag className="h-4 w-4" /> Items
      </h3>
      <div className="mt-3 space-y-3">
        {vm.items.map((item, index) => {
          const product = productsById.get(item.productId)
          const image = product
            ? getProductImageCandidates(product)[0]
            : undefined
          const price = formatPrice({
            price: item.priceAtPurchase,
            currency: item.currency,
            priceSats:
              item.currency === "SATS" ? item.priceAtPurchase : undefined,
            sourcePrice: item.sourcePrice,
          })
          return (
            <div
              key={`${item.productId}-${index}`}
              className="flex items-start justify-between gap-3 text-sm"
            >
              <div className="flex min-w-0 items-start gap-3">
                <div className="h-12 w-12 shrink-0 overflow-hidden rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-elevated)]">
                  {image ? (
                    <img
                      src={image.url}
                      alt={image.alt ?? product?.title ?? item.displayTitle}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : null}
                </div>
                <div className="min-w-0">
                  <div className="text-[var(--text-primary)]">
                    {product?.title ?? item.displayTitle}
                  </div>
                  {(item.selectedSpecifications?.length ?? 0) > 0 ? (
                    <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      {item.selectedSpecifications
                        ?.map(
                          (specification) =>
                            `${specification.key}: ${specification.value}`
                        )
                        .join(" · ")}
                    </div>
                  ) : null}
                  <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    Qty {item.quantity}
                  </div>
                </div>
              </div>
              <div className="shrink-0 text-right text-[var(--text-secondary)]">
                <div>{price.primary}</div>
                {price.secondary && (
                  <div className="mt-0.5 text-xs text-[var(--text-muted)]">
                    {price.secondary}
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>
      {typeof vm.totalSats === "number" ? (
        <div className="mt-4 flex items-center justify-between border-t border-[var(--border)] pt-4 text-sm">
          <span className="font-medium text-[var(--text-secondary)]">
            Total
          </span>
          <span className="text-base font-semibold text-[var(--text-primary)]">
            {formatOrderTotal(vm, formatSats)}
          </span>
        </div>
      ) : null}
    </section>
  )
}

function OrderTimeline({
  vm,
  formatSats,
}: {
  vm: OrderViewModel
  formatSats: (sats: number) => string
}) {
  const rows = useMemo(
    () => buildOrderTimeline(vm, formatSats),
    [formatSats, vm]
  )
  return (
    <section className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-5">
      <h2 className="text-lg font-semibold text-[var(--text-primary)]">
        Order progress
      </h2>
      <p className="mt-1 text-sm text-[var(--text-secondary)]">
        Here's where your order stands.
      </p>
      <div className="mt-5">
        <StatusStepper rows={rows} ariaLabel="Order progress" />
      </div>
      {vm.paymentEvidence ? (
        <p className="mt-3 text-sm text-[var(--text-secondary)]">
          {getPaymentEvidenceLabel(vm.paymentEvidence)}
        </p>
      ) : null}
    </section>
  )
}

function OrderDetail({
  row,
  buyerPubkey,
  guestIdentity,
  accountPubkey,
  authenticatedPubkey,
  paymentFocused = false,
  signerReady,
  historyIncomplete,
}: {
  row: BuyerOrderRow
  buyerPubkey: string
  guestIdentity?: BuyerOrders["guestIdentity"]
  accountPubkey?: string | null
  authenticatedPubkey?: string | null
  paymentFocused?: boolean
  signerReady: boolean
  historyIncomplete: boolean
}) {
  const {
    vm,
    headerStatus,
    pricing: shopperPricing,
    formatSats,
    merchantProfile: profile,
    productsById,
    actionsReady,
    busy,
    error: recoveryError,
    discardOffered,
    flags,
    payment,
    addressUpdate: paymentAddressUpdate,
    dismissAddressUpdate,
    privateFallbackOpen,
    setPrivateFallbackOpen,
    priorInvoice,
    preparationScope,
    run,
    beginMerchantInvoicePayment,
    prepareMerchantInvoice,
    reply,
  } = useBuyerOrderDetail(row, {
    buyerPubkey,
    guestIdentity,
    accountPubkey,
    authenticatedPubkey,
    signerReady,
  })
  const merchantName = getMerchantDisplayName(profile, row.merchantPubkey)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [messagesOpen, setMessagesOpen] = useState(false)
  const [discardOpen, setDiscardOpen] = useState(false)
  const {
    manualInvoiceAccess,
    boundMerchantInvoiceExpiresAt,
    showRetryPayment,
    recoveredBeforeWallet,
    showAnonPaymentRecovery,
    showAmbiguousPayment,
    showUnclearInvoice,
    showExternalWallet,
    showMerchantInvoiceWalletPay,
    priorInvoiceChoices,
    showPriorExpiredInvoiceReport,
    autoDetectPublicReceipt,
    publicReceiptNotObserved,
    showResendProof,
    showRetryOrderDelivery,
    showContinueAcceptedCheckout,
    showFinishAcceptedOrderRecovery,
    showPaymentRecoveryAction,
    merchantInvoicePrepared,
  } = flags

  const paymentRecoveryError =
    recoveryError ??
    (!busy && showRetryPayment && !recoveredBeforeWallet
      ? getOrderPaymentFailureDetail(row.lifecycle, vm)
      : null)

  const messageMerchant = guestIdentity ? null : (
    <Button
      variant="outline"
      className="h-10 px-4 text-sm"
      onClick={() => setMessagesOpen(true)}
    >
      <MessageCircle className="h-4 w-4" />
      Message merchant
    </Button>
  )

  return (
    <div className="space-y-4">
      {/* Hero */}
      {!paymentFocused && (
        <>
          <section className="hidden rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-5 xl:block">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div className="flex min-w-0 items-center gap-3">
                <MerchantAvatar
                  pubkey={row.merchantPubkey}
                  name={merchantName}
                  picture={profile?.picture}
                />
                <div className="min-w-0">
                  <Link
                    to="/$identityRef"
                    params={{ identityRef: pubkeyToNpub(row.merchantPubkey) }}
                    className="truncate text-lg font-semibold text-[var(--text-primary)] underline-offset-2 hover:underline"
                  >
                    {merchantName}
                  </Link>
                  <div className="mt-0.5 text-sm text-[var(--text-secondary)]">
                    {vm.items[0]?.displayTitle ?? "Order"}
                  </div>
                  {typeof vm.totalSats === "number" && (
                    <div className="text-sm font-medium text-secondary-300">
                      {formatOrderTotal(vm, formatSats)}
                    </div>
                  )}
                  <div className="mt-2">
                    <OrderHeaderPill status={headerStatus} />
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 lg:justify-end">
                {messageMerchant}
              </div>
            </div>
          </section>

          <section className="xl:hidden">
            <OrderItemsSection
              vm={vm}
              productsById={productsById}
              formatPrice={(price, options) =>
                shopperPricing.formatPrice(price, {
                  ...options,
                  settledSatsAreAuthoritative: true,
                })
              }
              formatSats={formatSats}
            />
          </section>
        </>
      )}

      {paymentFocused && !showExternalWallet && !headerStatus.actionNeeded && (
        <div>
          <OrderHeaderPill status={headerStatus} />
        </div>
      )}

      {config.tips.enabled && isBuyerOrderPaid(vm) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
          <p className="text-sm text-[var(--text-secondary)]">
            Had a good experience?
          </p>
          <MarketProjectTip className="min-h-11 text-[var(--link-text)]" />
        </div>
      )}

      {showRetryOrderDelivery && (
        <StatusNotice
          variant="warning"
          title="Order delivery not confirmed"
          detail="Saved encrypted order"
        >
          <p className="text-pretty text-sm text-[var(--text-secondary)]">
            No merchant relay ACK was recorded. Retry reuses the exact encrypted
            order and cannot create a second semantic order.
          </p>
          <Button
            variant="outline"
            className="mt-4 h-10 px-4 text-sm"
            disabled={busy}
            onClick={() => void run.retryOrderDelivery()}
          >
            <RotateCw className="h-4 w-4" />
            Retry saved order
          </Button>
          {recoveryError && (
            <p
              role="alert"
              className="mt-3 text-pretty text-sm text-[var(--error-text)]"
            >
              {recoveryError}
            </p>
          )}
          {discardOffered && (
            <>
              <p className="mt-3 text-pretty text-sm text-[var(--text-secondary)]">
                Contact the seller, or discard this unsent order and order
                again.
              </p>
              <Button
                variant="outline"
                className="mt-3 h-10 px-4 text-sm"
                disabled={busy}
                onClick={() => setDiscardOpen(true)}
              >
                <Trash2 className="h-4 w-4" />
                Discard
              </Button>
            </>
          )}
        </StatusNotice>
      )}

      <AlertDialog open={discardOpen} onOpenChange={setDiscardOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard this unsent order?</AlertDialogTitle>
            <AlertDialogDescription className="leading-6">
              No relay accepted it and nothing was paid. It is removed from this
              device, and you can order the same cart again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setDiscardOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => {
                setDiscardOpen(false)
                void run.discardUnsentOrder()
              }}
            >
              Discard order
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {showFinishAcceptedOrderRecovery && !showExternalWallet && (
        <StatusNotice variant="info" title="Finish saving this order">
          <p className="text-pretty text-sm text-[var(--text-secondary)]">
            Finish saving this order before starting another checkout from the
            same cart.
          </p>
          <Button
            variant="outline"
            className="mt-4 h-10 px-4 text-sm"
            disabled={busy}
            onClick={() => void run.finishRecovery()}
          >
            <Check className="h-4 w-4" />
            Finish order recovery
          </Button>
          {recoveryError && (
            <p
              role="alert"
              className="mt-3 text-pretty text-sm text-[var(--error-text)]"
            >
              {recoveryError}
            </p>
          )}
        </StatusNotice>
      )}

      {(manualInvoiceAccess === "report_only" ||
        manualInvoiceAccess === "receipt_only") && (
        <StatusNotice
          variant="warning"
          title="Order no longer accepts payment"
          detail={
            vm.merchantStatus === "refund_requested"
              ? "Refund requested"
              : "Order cancelled"
          }
        >
          <p className="text-pretty text-sm text-[var(--text-secondary)]">
            {manualInvoiceAccess === "receipt_only"
              ? `Do not pay this invoice. If your wallet already confirms payment, report it for merchant verification while ${config.app.name} continues checking for a public receipt.`
              : "Do not pay this invoice. If your wallet already confirms a payment, report it so the merchant can verify what happened."}
          </p>
          {(manualInvoiceAccess === "report_only" ||
            manualInvoiceAccess === "receipt_only") && (
            <Button
              variant="outline"
              className="mt-4 h-10 px-4 text-sm"
              disabled={busy}
              onClick={() => void run.reportExternalPayment()}
            >
              Report a payment already made
            </Button>
          )}
        </StatusNotice>
      )}

      {showPriorExpiredInvoiceReport && (
        <StatusNotice
          variant="warning"
          title="Report payment for an earlier invoice"
        >
          <p className="text-pretty text-sm text-[var(--text-secondary)]">
            Do not pay the new invoice if your wallet already paid an earlier
            one. Select the earlier invoice expiry date to report it for
            merchant verification.
          </p>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <div className="grid min-w-[15rem] gap-1">
              <label
                htmlFor={`prior-invoice-${vm.orderId}`}
                className="text-xs font-medium text-[var(--text-secondary)]"
              >
                Previously expired invoice
              </label>
              <Select
                value={String(
                  priorInvoiceChoices.find(
                    ({ index }) => index === Number(priorInvoice.value)
                  )?.index ??
                    priorInvoiceChoices[0]?.index ??
                    0
                )}
                onValueChange={priorInvoice.select}
                disabled={busy}
              >
                <SelectTrigger
                  id={`prior-invoice-${vm.orderId}`}
                  className="h-10 w-full"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {priorInvoiceChoices.map(({ entry, index }) => (
                    <SelectItem
                      key={`${entry.paymentHash}-${entry.expiresAt}`}
                      value={String(index)}
                    >
                      Invoice {index + 1} . Expires{" "}
                      {new Date(entry.expiresAt * 1000).toLocaleString()}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              variant="outline"
              className="h-10 px-4 text-sm"
              disabled={busy}
              onClick={() => void run.reportPriorInvoice()}
            >
              Report selected earlier invoice payment
            </Button>
          </div>
        </StatusNotice>
      )}

      {!showExternalWallet &&
        showPriorExpiredInvoiceReport &&
        recoveryError && (
          <StatusNotice variant="warning" title="Payment report not sent">
            <p className="text-pretty text-sm text-[var(--text-secondary)]">
              {recoveryError}
            </p>
          </StatusNotice>
        )}

      {showExternalWallet && (
        <div className="space-y-3">
          <ExternalWalletPanel
            vm={vm}
            walletPayment={
              showMerchantInvoiceWalletPay &&
              payment.walletOptions.length > 0 && (
                <div className="mt-4 flex flex-wrap items-end gap-3">
                  <div className="grid min-w-[15rem] flex-1 gap-1">
                    <label
                      htmlFor={`invoice-wallet-${vm.orderId}`}
                      className="text-xs font-medium text-[var(--text-secondary)]"
                    >
                      Pay with a connected wallet
                    </label>
                    <Select
                      value={payment.value}
                      onValueChange={payment.choose}
                      disabled={busy || payment.walletsLoading}
                    >
                      <SelectTrigger
                        id={`invoice-wallet-${vm.orderId}`}
                        className={PAYMENT_TARGET_SELECT_TRIGGER_CLASS_NAME}
                      >
                        <PaymentTargetSelectValue
                          target={payment.target}
                          eligibleWallets={payment.eligibleWallets}
                          walletDisplayLabels={payment.walletDisplayLabels}
                          weblnAvailable={payment.weblnAvailable}
                          placeholder="Choose a wallet"
                        />
                      </SelectTrigger>
                      <PaymentTargetSelectContent
                        options={payment.walletOptions}
                        eligibleWallets={payment.eligibleWallets}
                        walletDisplayLabels={payment.walletDisplayLabels}
                        staleWalletValue={
                          payment.staleWallet ? payment.value : null
                        }
                        weblnAvailable={payment.weblnAvailable}
                      />
                    </Select>
                  </div>
                  <Button
                    className="h-11 px-4 text-sm"
                    disabled={
                      busy ||
                      !actionsReady ||
                      payment.walletsLoading ||
                      !payment.walletReady
                    }
                    onClick={() => void run.payMerchantInvoice()}
                  >
                    Pay with wallet
                  </Button>
                </div>
              )
            }
            pricing={shopperPricing}
            busy={busy || !actionsReady}
            guestSession={!!guestIdentity}
            autoDetectReceipt={autoDetectPublicReceipt}
            onBeforeInvoiceUse={beginMerchantInvoicePayment}
            onPrepareMerchantInvoice={prepareMerchantInvoice}
            onRenewExpiredInvoice={run.renewExpiredInvoice}
            preparationScope={preparationScope}
            merchantInvoicePrepared={merchantInvoicePrepared}
            boundMerchantInvoiceExpiresAt={boundMerchantInvoiceExpiresAt}
            onMarkPaid={() => void run.reportExternalPayment()}
          />
          {recoveryError && (
            <p
              role="alert"
              className="text-pretty text-sm text-[var(--error-text)]"
            >
              {recoveryError}
            </p>
          )}
        </div>
      )}

      {showFinishAcceptedOrderRecovery && showExternalWallet && (
        <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-3">
          <Button
            variant="outline"
            className="h-10 w-full px-4 text-sm"
            disabled={busy}
            onClick={() => void run.finishRecovery()}
          >
            <Check className="h-4 w-4" />
            Finish saving this order
          </Button>
          {recoveryError && (
            <p
              role="alert"
              className="mt-2 text-pretty text-sm text-[var(--error-text)]"
            >
              {recoveryError}
            </p>
          )}
        </div>
      )}

      {(showPaymentRecoveryAction ||
        showAmbiguousPayment ||
        showResendProof) && (
        <StatusNotice
          variant={TONE_VARIANT[headerStatus.tone]}
          title={headerStatus.primaryLabel}
          detail={headerStatus.detailLabel}
        >
          <div className="flex flex-wrap items-end gap-3">
            {showPaymentRecoveryAction && (
              <div className="grid min-w-[15rem] gap-1">
                <label
                  htmlFor={`retry-wallet-${vm.orderId}`}
                  className="text-xs font-medium text-[var(--text-secondary)]"
                >
                  Pay with
                </label>
                <Select
                  value={payment.value}
                  onValueChange={payment.choose}
                  disabled={busy || payment.walletsLoading}
                >
                  <SelectTrigger
                    id={`retry-wallet-${vm.orderId}`}
                    className={PAYMENT_TARGET_SELECT_TRIGGER_CLASS_NAME}
                  >
                    {payment.walletsLoading ? (
                      <span className="flex items-center gap-2 text-[var(--text-muted)]">
                        <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                        Loading saved wallets
                      </span>
                    ) : (
                      <PaymentTargetSelectValue
                        target={payment.target}
                        eligibleWallets={payment.eligibleWallets}
                        walletDisplayLabels={payment.walletDisplayLabels}
                        weblnAvailable={payment.weblnAvailable}
                        placeholder="Choose a payment target"
                      />
                    )}
                  </SelectTrigger>
                  <PaymentTargetSelectContent
                    options={payment.options}
                    eligibleWallets={payment.eligibleWallets}
                    walletDisplayLabels={payment.walletDisplayLabels}
                    staleWalletValue={
                      payment.staleWallet ? payment.value : null
                    }
                    weblnAvailable={payment.weblnAvailable}
                  />
                </Select>
              </div>
            )}
            {showPaymentRecoveryAction && (
              <Button
                className="h-11 px-4 text-sm"
                disabled={
                  busy ||
                  !actionsReady ||
                  payment.walletsLoading ||
                  !payment.hasStoredTarget ||
                  !payment.contextReady
                }
                onClick={() => void run.payment()}
              >
                <RotateCw className="h-4 w-4" />
                {showContinueAcceptedCheckout || recoveredBeforeWallet
                  ? "Continue payment"
                  : "Try payment again"}
              </Button>
            )}
            {showAnonPaymentRecovery && (
              <Button
                variant="outline"
                className="h-10 px-4 text-sm"
                disabled={
                  busy ||
                  !actionsReady ||
                  payment.walletsLoading ||
                  !payment.hasStoredTarget ||
                  !payment.contextReady
                }
                onClick={() => setPrivateFallbackOpen(true)}
              >
                Use private invoice
              </Button>
            )}
            {showResendProof && (
              <Button
                variant="outline"
                className="h-10 px-4 text-sm"
                disabled={busy || !actionsReady}
                onClick={() => void run.resendProof()}
              >
                <RotateCw className="h-4 w-4" />
                Resend receipt
              </Button>
            )}
            <span className="text-xs text-[var(--text-secondary)]">
              {payment.walletsLoading
                ? `Wait while ${config.app.name} checks the Connected Wallets saved on this device.`
                : publicReceiptNotObserved
                  ? `${config.app.name} did not observe the matching public receipt. If your wallet shows payment, do not pay again. The receipt can still reconcile if it reaches the configured relays while this order remains available on this device.`
                  : showAmbiguousPayment
                    ? [
                        showUnclearInvoice
                          ? `Your wallet may have received the payment request, but ${config.app.name} couldn't confirm whether funds moved. Check your wallet first. If it did not pay, you can pay the same invoice above; an invoice can only be paid once.`
                          : `Your wallet may have received the payment request, but ${config.app.name} couldn't confirm whether funds moved. Check your wallet and merchant messages before trying again.`,
                        describeUnclearWalletAnswer(vm),
                      ]
                        .filter(Boolean)
                        .join(" ")
                    : showPaymentRecoveryAction && payment.staleWallet
                      ? "The previously selected saved wallet is unavailable. Explicitly choose another wallet, browser wallet, or manual payment."
                      : showPaymentRecoveryAction && !payment.hasStoredTarget
                        ? "Choose the exact wallet or manual payment path for this retry."
                        : showPaymentRecoveryAction && !payment.contextReady
                          ? "The saved payment target is unavailable. Unlock or reconnect it, or explicitly choose another option."
                          : showContinueAcceptedCheckout
                            ? "Continue payment for the accepted order. This does not resend the order."
                            : showRetryPayment
                              ? recoveredBeforeWallet
                                ? `${config.app.name} closed before the invoice reached a wallet. Continuing reuses this order; no funds moved.`
                                : showAnonPaymentRecovery
                                  ? "This older anonymous zap attempt failed before automatic fallback was available. No funds moved; retry it or continue with a private invoice."
                                  : "No funds moved. You can retry payment for this order."
                              : "Payment went through; the receipt didn't reach the merchant."}
            </span>
            {paymentRecoveryError && (
              <p
                role="alert"
                className="w-full text-sm text-[var(--error-text)]"
              >
                {paymentRecoveryError}
              </p>
            )}
            {showPaymentRecoveryAction && payment.walletsError && (
              <div
                role="alert"
                className="w-full rounded-[var(--radius-md)] border border-[color-mix(in_srgb,var(--error)_40%,transparent)] bg-[color-mix(in_srgb,var(--error)_6%,transparent)] p-3 text-sm leading-6 text-[var(--text-secondary)]"
              >
                <p className="font-medium text-[var(--text-primary)]">
                  Saved wallets could not be loaded
                </p>
                <p className="mt-1">
                  {payment.walletsError} Browser wallet and manual payment
                  remain available.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  className="mt-2 h-9 px-3 text-xs"
                  disabled={payment.walletsLoading}
                  onClick={() => void payment.retryWallets()}
                >
                  {payment.walletsLoading ? (
                    <>
                      <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                      Retrying
                    </>
                  ) : (
                    "Retry saved wallets"
                  )}
                </Button>
              </div>
            )}
          </div>
        </StatusNotice>
      )}

      <AlertDialog
        open={!!paymentAddressUpdate}
        onOpenChange={(open) => {
          if (!open) dismissAddressUpdate()
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Merchant updated their payment address
            </AlertDialogTitle>
            <AlertDialogDescription className="leading-6">
              Review the new address before retrying this order. The order total
              and payment method stay the same. If you selected a wallet,
              confirming may pay immediately.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <dl className="grid gap-3 text-sm">
            <div>
              <dt className="text-[var(--text-secondary)]">Saved address</dt>
              <dd className="break-all">
                {paymentAddressUpdate?.previousAddress}
              </dd>
            </div>
            <div>
              <dt className="text-[var(--text-secondary)]">Updated address</dt>
              <dd className="break-all">{paymentAddressUpdate?.newAddress}</dd>
            </div>
          </dl>
          <AlertDialogFooter>
            <Button
              variant="outline"
              disabled={busy || !actionsReady}
              onClick={dismissAddressUpdate}
            >
              Cancel
            </Button>
            <Button
              disabled={busy || !actionsReady}
              onClick={() => void run.confirmAddressUpdate()}
            >
              Use updated address and retry
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={privateFallbackOpen}
        onOpenChange={setPrivateFallbackOpen}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Use a private invoice?</AlertDialogTitle>
            <AlertDialogDescription className="leading-6">
              This keeps the existing order but replaces the failed anonymous
              zap attempt with a normal private Lightning invoice. If an
              automatic wallet is available, confirming may pay it immediately.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setPrivateFallbackOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={
                busy ||
                !actionsReady ||
                !payment.hasStoredTarget ||
                !payment.contextReady
              }
              onClick={() => {
                void run.continuePrivateFallback()
              }}
            >
              Continue privately
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {paymentFocused ? (
        <div className="space-y-4">
          {!showExternalWallet && (
            <OrderTimeline vm={vm} formatSats={formatSats} />
          )}
          <OrderItemsSection
            vm={vm}
            productsById={productsById}
            formatPrice={(price, options) =>
              shopperPricing.formatPrice(price, {
                ...options,
                settledSatsAreAuthoritative: true,
              })
            }
            formatSats={formatSats}
          />
          <Button asChild variant="outline" className="h-10 w-full text-sm">
            <Link
              to="/orders"
              search={{ order: vm.orderId, counterparty: row.merchantPubkey }}
            >
              View full order details
            </Link>
          </Button>
        </div>
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
          <OrderTimeline vm={vm} formatSats={formatSats} />

          <div className="space-y-4">
            <div className="hidden xl:block">
              <OrderItemsSection
                vm={vm}
                productsById={productsById}
                formatPrice={(price, options) =>
                  shopperPricing.formatPrice(price, {
                    ...options,
                    settledSatsAreAuthoritative: true,
                  })
                }
                formatSats={formatSats}
              />
            </div>

            {/* Shipping address */}
            {/* Shipping address */}
            {vm.shippingAddress && (
              <section className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-5">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    Shipping address
                  </h3>
                  {!guestIdentity && (
                    <Button
                      variant="ghost"
                      className="h-8 px-3 text-xs"
                      onClick={() => setMessagesOpen(true)}
                    >
                      Send correction
                    </Button>
                  )}
                </div>
                <div className="mt-3 text-sm leading-6 text-[var(--text-secondary)]">
                  <div className="text-[var(--text-primary)]">
                    {vm.shippingAddress.name}
                  </div>
                  <div>{vm.shippingAddress.street}</div>
                  <div>
                    {vm.shippingAddress.city}
                    {vm.shippingAddress.state
                      ? `, ${vm.shippingAddress.state}`
                      : ""}{" "}
                    {vm.shippingAddress.postalCode}
                  </div>
                  <div>{vm.shippingAddress.country}</div>
                </div>
              </section>
            )}

            {/* Order details (technical, collapsed) */}
            <section className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)]">
              {/* eslint-disable-next-line no-restricted-syntax -- Legacy control; adopt @conduit-markets/ui when this surface changes. */}
              <button
                type="button"
                onClick={() => setDetailsOpen((open) => !open)}
                aria-expanded={detailsOpen}
                aria-controls="market-order-details-panel"
                className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left"
              >
                <span className="text-sm font-semibold text-[var(--text-primary)]">
                  Order details
                </span>
                <ChevronRight
                  className={`h-4 w-4 text-[var(--text-muted)] transition-transform ${detailsOpen ? "rotate-90" : ""}`}
                />
              </button>
              {detailsOpen && (
                <div
                  id="market-order-details-panel"
                  className="space-y-2 border-t border-[var(--border)] px-5 py-4 text-sm"
                >
                  <DetailRow label="Order ID">
                    <span className="font-mono text-xs">
                      {formatPubkey(vm.orderId, 8)}
                    </span>
                    <CopyButton value={vm.orderId} label="Copy order id" />
                  </DetailRow>
                  <DetailRow label="Merchant npub">
                    <span className="font-mono text-xs">
                      {formatNpub(row.merchantPubkey, 8)}
                    </span>
                    <CopyButton
                      value={row.merchantPubkey}
                      label="Copy pubkey"
                    />
                  </DetailRow>
                  {typeof vm.totalSats === "number" && (
                    <DetailRow label="Payment">
                      <span>{formatOrderTotal(vm, formatSats)}</span>
                    </DetailRow>
                  )}
                  <DetailRow label="Paid with">
                    <span>{getOrderPaymentMethodLabel(vm)}</span>
                  </DetailRow>
                  <DetailRow label="Ordered">
                    <span>{new Date(vm.createdAt).toLocaleString()}</span>
                  </DetailRow>
                </div>
              )}
            </section>

            <section className="flex items-center gap-3 px-1 xl:hidden">
              <MerchantAvatar
                pubkey={row.merchantPubkey}
                name={merchantName}
                picture={profile?.picture}
              />
              <div className="min-w-0">
                <Link
                  to="/$identityRef"
                  params={{ identityRef: pubkeyToNpub(row.merchantPubkey) }}
                  className="truncate text-base font-semibold text-[var(--text-primary)] underline-offset-2 hover:underline"
                >
                  {merchantName}
                </Link>
              </div>
            </section>

            {/* Need help */}
            <section className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-5">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Need help?
              </h3>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                {guestIdentity
                  ? "The merchant will use the phone and email contact details submitted at checkout for questions and fulfillment updates."
                  : "Message the merchant for any questions or issues."}
              </p>
              {messageMerchant && <div className="mt-3">{messageMerchant}</div>}
            </section>
          </div>
        </div>
      )}

      {!guestIdentity && (
        <OrderMessagesWidget
          open={messagesOpen}
          onOpenChange={setMessagesOpen}
          subtitle={merchantName}
          messages={row.conversation?.messages ?? []}
          selfPubkey={buyerPubkey}
          replyValue={reply.text}
          onReplyChange={reply.setText}
          onSend={reply.send}
          sending={reply.sending}
          historyIncomplete={historyIncomplete}
          notice={
            reply.notice ? (
              <p role="status" className="text-sm text-[var(--warning-text)]">
                {reply.notice}
              </p>
            ) : null
          }
          readOnly={!signerReady}
          error={reply.error}
          placeholder="Message the merchant, then press Enter"
          resolveItem={(id) => {
            const product = productsById.get(id)
            return product
              ? {
                  title: product.title,
                  imageUrl: getProductImageCandidates(product)[0]?.url,
                }
              : undefined
          }}
          formatAmount={(amount, currency, sourcePrice) =>
            shopperPricing.formatPrice(
              {
                price: amount,
                currency,
                priceSats: currency === "SATS" ? amount : undefined,
                sourcePrice,
              },
              { settledSatsAreAuthoritative: true }
            )
          }
        />
      )}
    </div>
  )
}

function DetailRow({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[var(--text-secondary)]">{label}</span>
      <span className="flex items-center gap-2 text-[var(--text-primary)]">
        {children}
      </span>
    </div>
  )
}

type PhaseTab = "all" | "pending" | "in_progress" | "completed"

function OrdersPage() {
  const { connect, remoteSignerRecovery, status } = useAuth()
  const navigate = useNavigate()
  const shopperPricing = useShopperPricing()
  const formatSats = (sats: number) =>
    shopperPricing.formatSatsAmount(sats).primary
  const {
    order: selectedFromUrl,
    counterparty: counterpartyFromUrl,
    focus,
  } = Route.useSearch()
  const paymentFocused = focus === "payment" && !!selectedFromUrl
  const [searchValue, setSearchValue] = useState("")
  const [tab, setTab] = useState<PhaseTab>("all")
  const [changeOrderOpen, setChangeOrderOpen] = useState(false)
  const [signerReconnectPending, setSignerReconnectPending] = useState(false)
  const buyerOrders = useBuyerOrders({ orderId: selectedFromUrl })
  const {
    buyerPubkey: activeBuyerPubkey,
    hasAccount,
    signerConnected,
    guestIdentity,
    rows: orders,
    lifecyclesPending,
    inbox,
    messagesPending,
    messagesRefetching,
    protectedReadState: protectedOrdersReadState,
    decryptFailureCount,
    refreshState: ordersRefreshState,
    refetchAll,
    retryOrdersRead,
    replyInboxStatus,
    merchantProfiles,
  } = buyerOrders
  const replyInboxNotice = replyInboxStatus
    ? getOrderReplyInboxNotice(replyInboxStatus)
    : null

  const reconnectSigner = useCallback(async () => {
    setSignerReconnectPending(true)
    try {
      await connect({ mode: "restore" })
    } finally {
      setSignerReconnectPending(false)
    }
  }, [connect])

  const merchantName = useCallback(
    (pk: string) => getMerchantDisplayName(merchantProfiles?.[pk], pk),
    [merchantProfiles]
  )

  const filteredOrders = useMemo(() => {
    const query = searchValue.trim().toLowerCase()
    return orders.filter((row) => {
      if (tab !== "all" && getOrderFilterPhase(row.vm) !== tab) return false
      if (!query) return true
      return (
        merchantName(row.merchantPubkey).toLowerCase().includes(query) ||
        row.orderId.toLowerCase().includes(query) ||
        row.merchantPubkey.toLowerCase().includes(query) ||
        row.headerStatus.primaryLabel.toLowerCase().includes(query) ||
        row.vm.items.some((item) =>
          item.displayTitle.toLowerCase().includes(query)
        )
      )
    })
  }, [tab, merchantName, orders, searchValue])

  const selectedOrderId = useMemo(() => {
    if (selectedFromUrl) {
      const requested = findRequestedBuyerOrder(orders, {
        orderId: selectedFromUrl,
        counterparty: counterpartyFromUrl,
        buyerPubkey: activeBuyerPubkey,
      })
      if (!requested) return null
      if (
        paymentFocused ||
        filteredOrders.some((row) => row.id === requested.id)
      )
        return requested.id
      return null
    }
    return filteredOrders[0]?.id ?? null
  }, [
    activeBuyerPubkey,
    counterpartyFromUrl,
    filteredOrders,
    orders,
    paymentFocused,
    selectedFromUrl,
  ])

  const selected = useMemo(
    () => orders.find((row) => row.id === selectedOrderId) ?? null,
    [orders, selectedOrderId]
  )
  const selectOrder = useCallback(
    (id: string) => {
      const row = orders.find((candidate) => candidate.id === id)
      if (!row) return
      setChangeOrderOpen(false)
      void navigate({
        to: "/orders",
        search: { order: row.orderId, counterparty: row.merchantPubkey },
        replace: true,
      })
    },
    [navigate, orders]
  )

  const {
    row: selectedRow,
    paidCelebration: lightningPlaying,
    endPaidCelebration,
  } = useSelectedBuyerOrder(buyerOrders, selected, {
    paymentFocused,
    requestedOrderId: selectedFromUrl,
  })

  useEffect(() => {
    if (
      !paymentFocused ||
      !selectedRow ||
      selectedRow.orderId !== selectedFromUrl ||
      selectedRow.lifecycle?.paymentStatus !== "paid"
    ) {
      return
    }
    void navigate({
      to: "/orders",
      search: {
        order: selectedRow.orderId,
        counterparty: selectedRow.merchantPubkey,
      },
      replace: true,
    })
  }, [navigate, paymentFocused, selectedFromUrl, selectedRow])

  const hasOrders = orders.length > 0
  const focusedOrderPending =
    paymentFocused &&
    !selected &&
    (lifecyclesPending ||
      (signerConnected &&
        (messagesPending || protectedOrdersReadState === "pending")))
  const focusedOrderUnavailable =
    paymentFocused && signerConnected && !selected && !focusedOrderPending

  return (
    <div className="space-y-6">
      <CommerceInboxRecovery {...inbox} />
      <LightningStrikeOverlay
        open={lightningPlaying}
        onComplete={endPaidCelebration}
      />
      {paymentFocused && activeBuyerPubkey && (
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            {selected ? "Complete payment" : "Orders"}
          </h1>
          <RefreshChip
            refreshing={ordersRefreshState.refreshing}
            stale={ordersRefreshState.stale}
            onRefresh={refetchAll}
            doneDurationMs={900}
          />
        </div>
      )}
      {!paymentFocused && (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-4xl font-semibold tracking-tight text-[var(--text-primary)]">
              Orders
            </h1>
            <p className="mt-2 text-sm leading-7 text-[var(--text-secondary)]">
              {signerConnected
                ? "Track your purchases, payment status, and shipping progress."
                : "Review this guest order and its locally saved checkout status. The merchant can use your submitted private recovery contact."}
            </p>
          </div>
          <RefreshChip
            refreshing={ordersRefreshState.refreshing}
            stale={ordersRefreshState.stale}
            onRefresh={refetchAll}
            doneDurationMs={900}
            disabled={!activeBuyerPubkey}
          />
        </div>
      )}

      {remoteSignerRecovery ? (
        <SignerRecoveryNotice
          description="Your locally saved orders, selected order, reply draft, and payment choice remain available. Reconnect, review the current order, then explicitly retry or send."
          reconnecting={signerReconnectPending || status === "restoring"}
          restoreFailed={!!remoteSignerRecovery.restoreError}
          restoreFailureDescription="That saved signer connection could not be restored. No message, receipt, or payment retry was sent."
          onReconnect={reconnectSigner}
        />
      ) : null}

      {replyInboxNotice && hasOrders ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--warning)]/40 bg-[var(--warning)]/10 px-4 py-3 text-sm text-[var(--text-primary)]"
        >
          <p className="min-w-0 text-pretty">{replyInboxNotice}</p>
          <Button asChild variant="outline" size="sm">
            <Link to="/network">Open Network settings</Link>
          </Button>
        </div>
      ) : null}

      {!activeBuyerPubkey && (
        <EmptyState
          title={
            selectedFromUrl
              ? "Guest order session not found"
              : "Connect to view your orders"
          }
          body={
            selectedFromUrl
              ? "Guest checkout orders are tied to the browser session that created them. Return from checkout in the same tab before the session expires; the merchant can use the private recovery contact submitted at checkout."
              : "Order updates, invoices, and merchant replies are tied to your signer identity."
          }
        />
      )}

      {!paymentFocused &&
        signerConnected &&
        protectedOrdersReadState !== "pending" && (
          <ProtectedInboxNotice
            state={protectedOrdersReadState}
            subject="orders"
            decryptFailureCount={decryptFailureCount}
            onRetry={retryOrdersRead}
            retrying={messagesRefetching}
          />
        )}

      {activeBuyerPubkey &&
        !lifecyclesPending &&
        !hasOrders &&
        (!signerConnected ||
          (!paymentFocused && protectedOrdersReadState === "complete")) && (
          <EmptyState
            title={hasAccount ? "No orders yet" : "Guest order not found"}
            body={
              hasAccount
                ? "Place your first order and it will appear here with live status."
                : "This guest order is not available in local order history on this device."
            }
            action={
              hasAccount ? (
                <Button asChild className="h-11 px-4 text-sm">
                  <Link to="/products">Browse products</Link>
                </Button>
              ) : undefined
            }
          />
        )}

      {activeBuyerPubkey && focusedOrderPending && (
        <div
          role="status"
          className="mx-auto w-full max-w-3xl py-8 text-center text-sm text-[var(--text-secondary)]"
        >
          Checking order
        </div>
      )}

      {activeBuyerPubkey && focusedOrderUnavailable && (
        <EmptyState
          title="Order unavailable"
          body="This order isn't available in the order data currently on this device or from the available relay reads. Refresh to check again, or return to your full order list."
          action={
            <Button asChild variant="outline" className="h-11 px-4 text-sm">
              <Link to="/orders">View all orders</Link>
            </Button>
          }
        />
      )}

      {activeBuyerPubkey && hasOrders && (!paymentFocused || selectedRow) && (
        <div
          className={
            paymentFocused
              ? "mx-auto max-w-3xl"
              : "grid gap-6 xl:grid-cols-[340px_minmax(0,1fr)]"
          }
        >
          {/* Desktop left rail */}
          {!paymentFocused && (
            <aside className="hidden xl:block">
              <section className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-4">
                <div className="text-sm font-medium text-[var(--text-primary)]">
                  Your orders
                </div>
                <SearchBox value={searchValue} onChange={setSearchValue} />
                <MobileOrderFilterPills tab={tab} onChange={setTab} />
                <OrderList
                  rows={filteredOrders}
                  selectedOrderId={selectedOrderId}
                  merchantName={merchantName}
                  merchantPicture={(pk) => merchantProfiles?.[pk]?.picture}
                  formatSats={formatSats}
                  onSelect={selectOrder}
                />
              </section>
            </aside>
          )}

          {/* Mobile: filter pills + browse sheet + horizontal orders */}
          {!paymentFocused && (
            <div className="min-w-0 space-y-4 overflow-visible xl:hidden">
              <Sheet open={changeOrderOpen} onOpenChange={setChangeOrderOpen}>
                <div className="flex flex-wrap items-center gap-2 overflow-visible">
                  <div className="min-w-full flex-1 overflow-visible sm:min-w-[14rem]">
                    <MobileOrderFilterPills tab={tab} onChange={setTab} />
                  </div>
                  <SheetTrigger asChild>
                    {/* eslint-disable-next-line no-restricted-syntax -- Legacy control; adopt @conduit-markets/ui when this surface changes. */}
                    <button
                      type="button"
                      className="inline-flex h-10 shrink-0 items-center gap-2 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-4 text-sm font-medium text-[var(--text-primary)] transition-[border-color,background-color] hover:border-[var(--text-secondary)] hover:bg-[var(--surface-elevated)]"
                    >
                      Browse
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </SheetTrigger>
                </div>
                <MobileOrdersScroller
                  rows={filteredOrders}
                  selectedOrderId={selectedOrderId}
                  merchantName={merchantName}
                  formatSats={formatSats}
                  onSelect={selectOrder}
                />
                <SheetContent
                  side="bottom"
                  className="h-[100dvh] overflow-y-auto"
                >
                  <SheetHeader>
                    <SheetTitle>Your orders</SheetTitle>
                  </SheetHeader>
                  <SearchBox value={searchValue} onChange={setSearchValue} />
                  <MobileOrderFilterPills tab={tab} onChange={setTab} />
                  <OrderList
                    rows={filteredOrders}
                    selectedOrderId={selectedOrderId}
                    merchantName={merchantName}
                    merchantPicture={(pk) => merchantProfiles?.[pk]?.picture}
                    formatSats={formatSats}
                    onSelect={selectOrder}
                  />
                </SheetContent>
              </Sheet>
            </div>
          )}

          {/* Detail */}
          <section className="min-w-0">
            {selectedRow ? (
              <OrderDetail
                key={`${activeBuyerPubkey}:${selectedRow.merchantPubkey}:${selectedRow.orderId}`}
                row={selectedRow}
                buyerPubkey={activeBuyerPubkey}
                guestIdentity={guestIdentity}
                accountPubkey={hasAccount ? activeBuyerPubkey : null}
                authenticatedPubkey={signerConnected ? activeBuyerPubkey : null}
                paymentFocused={paymentFocused}
                signerReady={signerConnected}
                historyIncomplete={protectedOrdersReadState !== "complete"}
              />
            ) : (
              <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-6 text-center text-sm text-[var(--text-secondary)]">
                Select an order to view its status.
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  )
}

function SearchBox({
  value,
  onChange,
}: {
  value: string
  onChange: (value: string) => void
}) {
  return (
    <SearchInput
      aria-label="Search orders"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder="Search orders"
      containerClassName="mt-3"
      className="bg-[var(--surface-elevated)]"
    />
  )
}

function OrderList({
  rows,
  selectedOrderId,
  merchantName,
  merchantPicture,
  formatSats,
  onSelect,
}: {
  rows: BuyerOrderRow[]
  selectedOrderId: string | null
  merchantName: (pk: string) => string
  merchantPicture: (pk: string) => string | undefined
  formatSats: (sats: number) => string
  onSelect: (orderId: string) => void
}) {
  if (rows.length === 0) {
    return (
      <div className="mt-4 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-elevated)] px-4 py-5 text-sm text-[var(--text-secondary)]">
        No orders match this filter.
      </div>
    )
  }
  return (
    <div className="mt-4 space-y-2">
      {rows.map((row) => (
        <OrderListCard
          key={row.id}
          row={row}
          merchantName={merchantName(row.merchantPubkey)}
          merchantPicture={merchantPicture(row.merchantPubkey)}
          active={row.id === selectedOrderId}
          formatSats={formatSats}
          onClick={() => onSelect(row.id)}
        />
      ))}
    </div>
  )
}

function EmptyState({
  title,
  body,
  action,
}: {
  title: string
  body: string
  action?: React.ReactNode
}) {
  return (
    <section className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-8 text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-elevated)] text-secondary-300">
        <ReceiptText className="h-7 w-7" />
      </div>
      <h2 className="mt-5 text-2xl font-semibold text-[var(--text-primary)]">
        {title}
      </h2>
      <p className="mx-auto mt-3 max-w-2xl text-sm leading-7 text-[var(--text-secondary)]">
        {body}
      </p>
      {action && <div className="mt-6">{action}</div>}
    </section>
  )
}
