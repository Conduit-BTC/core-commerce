import { cn } from "../utils"
import {
  ArrowRight,
  Check,
  Link2,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
} from "lucide-react"
import { useCallback, useLayoutEffect, useRef, useState } from "react"
import {
  formatBitcoinBaseUnits,
  type AuthContextValue,
  getWalletDisplayLabels,
  type WalletDescriptor,
} from "@conduit/core"
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./Dialog"
import { Button } from "./Button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "./DropdownMenu"
import { Input } from "./Input"
import { Label } from "./Label"
import { StatusPill } from "./StatusPill"

import type {
  WalletAddressController,
  WalletAddressSuggestion,
} from "@conduit/core/hooks/useWalletAddress"
import { ProfileLightningAddressEditor } from "./ProfileLightningAddressEditor"
import {
  type UseWalletsReturn,
  type WalletRuntimeState,
} from "@conduit/core/hooks/useWallets"
import type { NwcSessionSnapshot } from "@conduit/core/wallets/buyer-nwc-session"
import { getWalletProviderDescription } from "@conduit/core/wallets/wallet-provider-label"
import { PageLayout } from "./Layout"

export function Wallets({
  auth,
  wallets,
  addressController,
  onSuggestAddress,
  formatSats = (sats: number) => formatBitcoinBaseUnits(sats, "sats"),
  footer,
}: {
  auth: AuthContextValue
  wallets: UseWalletsReturn
  addressController: WalletAddressController
  onSuggestAddress(suggestion: WalletAddressSuggestion): void
  formatSats?: (sats: number) => string
  footer?: React.ReactNode
}) {
  const [profileReviewOpen, setProfileReviewOpen] = useState(false)
  const profileAddress = addressController.confirmed
    ? addressController.existing
    : null
  const [renameWallet, setRenameWallet] = useState<WalletDescriptor | null>(
    null
  )
  const addWalletTriggerRef = useRef<HTMLButtonElement>(null)
  const addWalletTouchRef = useRef(false)
  const [addWalletMenuOpen, setAddWalletMenuOpen] = useState(false)
  const profileTriggerRef = useRef<HTMLElement>(null)
  const walletsHeadingRef = useRef<HTMLHeadingElement>(null)
  const dialogTriggerRef = useRef<HTMLButtonElement | null>(null)
  const [connectedOpen, setConnectedOpen] = useState(false)
  const [removeWallet, setRemoveWallet] = useState<WalletDescriptor | null>(
    null
  )
  const authScopeRef = useRef({
    account: auth.accountPubkey,
    generation: auth.authGeneration,
  })
  useLayoutEffect(() => {
    authScopeRef.current = {
      account: auth.accountPubkey,
      generation: auth.authGeneration,
    }
    setProfileReviewOpen(false)
    setConnectedOpen(false)
    dialogTriggerRef.current = null
    profileTriggerRef.current = null
    setRemoveWallet(null)
    setRenameWallet(null)
  }, [auth.accountPubkey, auth.authGeneration])
  const isDialogScopeCurrent = () =>
    authScopeRef.current.account === auth.accountPubkey &&
    authScopeRef.current.generation === auth.authGeneration
  const openWalletDialog = (
    setter: React.Dispatch<React.SetStateAction<WalletDescriptor | null>>,
    wallet: WalletDescriptor,
    trigger: HTMLButtonElement
  ) => {
    dialogTriggerRef.current = trigger
    setter(wallet)
  }
  const restoreDialogFocus = () => {
    const trigger = dialogTriggerRef.current
    const scope = authScopeRef.current
    dialogTriggerRef.current = null
    requestAnimationFrame(() => {
      if (authScopeRef.current !== scope) return
      if (trigger?.isConnected && !trigger.disabled) {
        trigger.focus()
        return
      }
      walletsHeadingRef.current?.focus()
    })
  }

  return (
    <PageLayout className="max-w-6xl px-0 py-2 sm:px-0 sm:py-6">
      <div className="space-y-6">
        <section className="min-w-0">
          <div className="flex items-center justify-between gap-4 px-0 pt-5 sm:px-8 sm:pt-8">
            <h1
              ref={walletsHeadingRef}
              tabIndex={-1}
              className="text-balance font-heading text-3xl font-semibold text-[var(--text-primary)]"
            >
              Wallets
            </h1>
            <div className="flex items-center gap-1">
              <DropdownMenu
                open={addWalletMenuOpen}
                onOpenChange={setAddWalletMenuOpen}
              >
                <DropdownMenuTrigger asChild>
                  <Button
                    ref={addWalletTriggerRef}
                    onPointerDownCapture={(event) => {
                      addWalletTouchRef.current = event.pointerType === "touch"
                      // Let touch finish its native click before mounting a menu
                      // that can move underneath the release. Keep mouse handling.
                      if (addWalletTouchRef.current) event.stopPropagation()
                    }}
                    onClick={() => {
                      if (addWalletTouchRef.current)
                        setAddWalletMenuOpen((open) => !open)
                    }}
                    onKeyDownCapture={() => {
                      addWalletTouchRef.current = false
                    }}
                    variant="outline"
                    disabled={wallets.loading || !!wallets.initializationError}
                  >
                    <Plus className="size-4" aria-hidden="true" />
                    Add wallet
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onSelect={() => {
                      dialogTriggerRef.current = addWalletTriggerRef.current
                      setConnectedOpen(true)
                    }}
                  >
                    <Link2 className="mr-2 size-4" aria-hidden="true" />
                    Connect an external wallet
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
          <div className="space-y-8 py-5 sm:p-8">
            {wallets.initializationError ? (
              <div
                role="alert"
                className="flex flex-col gap-4 rounded-[var(--radius-md)] border border-[var(--error)] bg-[color-mix(in_srgb,var(--error)_8%,transparent)] p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className="font-medium text-[var(--text-primary)]">
                    Wallets are temporarily unavailable
                  </p>
                  <p className="mt-1 text-sm leading-6 text-[var(--text-secondary)]">
                    {wallets.initializationError}
                  </p>
                </div>
                <Button
                  variant="outline"
                  className="shrink-0"
                  disabled={wallets.loading}
                  onClick={() => void wallets.retryInitialization()}
                >
                  <RefreshCw className="h-4 w-4" />
                  Retry
                </Button>
              </div>
            ) : null}

            {!wallets.initializationError && (
              <>
                <WalletSection
                  title="Wallet list"
                  profileAddress={profileAddress}
                  onPublicAddress={
                    auth.accountPubkey
                      ? (address, trigger) => {
                          profileTriggerRef.current = trigger
                          setProfileReviewOpen(true)
                          onSuggestAddress({
                            address,
                            ownerPubkey: auth.accountPubkey!,
                            authGeneration: auth.authGeneration,
                            firstWallet: false,
                            imported: false,
                          })
                        }
                      : undefined
                  }
                  description="External wallet authorizations are stored on this device."
                  empty="Connect your first wallet."
                  onRename={(wallet, trigger) =>
                    openWalletDialog(setRenameWallet, wallet, trigger)
                  }
                  loading={wallets.loading}
                  wallets={wallets.connectedWallets}
                  runtime={wallets.runtime}
                  nwcSnapshots={wallets.nwcSnapshots}
                  formatSats={formatSats}
                  onDefault={wallets.setDefaultPaymentWallet}
                  onReceiving={wallets.setReceivingWallet}
                  onRefresh={wallets.refreshBalance}
                  onRemove={(wallet, trigger) =>
                    openWalletDialog(setRemoveWallet, wallet, trigger)
                  }
                />
              </>
            )}
          </div>
        </section>

        <div className="px-0 sm:px-8">
          <ProfileLightningAddressEditor
            key={`${auth.accountPubkey}:${auth.authGeneration}`}
            controller={addressController}
            returnFocusRef={profileTriggerRef}
            reviewOpen={profileReviewOpen}
            onReviewOpenChange={setProfileReviewOpen}
          />
        </div>
        {footer}
      </div>

      <RenameWalletDialog
        key={`rename:${auth.accountPubkey}:${auth.authGeneration}:${renameWallet?.id ?? "closed"}`}
        wallet={renameWallet}
        wallets={wallets}
        onOpenChange={(open) => {
          if (!isDialogScopeCurrent()) return
          if (!open) {
            setRenameWallet(null)
            restoreDialogFocus()
          }
        }}
      />
      <ConnectedWalletDialog
        key={`${auth.accountPubkey}:${auth.authGeneration}:${connectedOpen}`}
        open={connectedOpen}
        onOpenChange={(open) => {
          if (!isDialogScopeCurrent()) return
          setConnectedOpen(open)
          if (!open) restoreDialogFocus()
        }}
        wallets={wallets}
      />
      <RemoveWalletDialog
        auth={auth}
        key={`remove:${auth.accountPubkey}:${auth.authGeneration}:${removeWallet?.id ?? "closed"}`}
        wallet={removeWallet}
        onOpenChange={(open) => {
          if (!isDialogScopeCurrent()) return
          if (!open) {
            setRemoveWallet(null)
            restoreDialogFocus()
          }
        }}
        wallets={wallets}
      />
    </PageLayout>
  )
}

type WalletDialogAction = (
  wallet: WalletDescriptor,
  trigger: HTMLButtonElement
) => void | Promise<void>

function WalletSection({
  title,
  profileAddress,
  description,
  empty,
  loading,
  wallets,
  runtime,
  nwcSnapshots,
  onRename,
  formatSats,
  onDefault,
  onReceiving,
  onRefresh,
  onRemove,
  onPublicAddress,
}: {
  onPublicAddress?: (address: string, trigger: HTMLElement) => void
  title: string
  profileAddress: string | null
  description: string
  empty: string
  loading: boolean
  wallets: WalletDescriptor[]
  runtime: Record<string, WalletRuntimeState>
  nwcSnapshots: Record<string, NwcSessionSnapshot>
  onRename: WalletDialogAction
  formatSats: (sats: number) => string
  onDefault: (walletId: string) => Promise<void>
  onReceiving: (walletId: string) => Promise<void>
  onRefresh: (walletId: string) => Promise<void>
  onRemove: WalletDialogAction
}) {
  const displayLabels = getWalletDisplayLabels(wallets)
  const row = (wallet: WalletDescriptor) => (
    <WalletRow
      key={wallet.id}
      wallet={wallet}
      profileAddress={profileAddress}
      displayLabel={displayLabels.get(wallet.id) ?? wallet.label}
      runtime={runtime[wallet.id] ?? lockedRuntime()}
      nwcSnapshot={nwcSnapshots[wallet.id]}
      formatSats={formatSats}
      onPublicAddress={onPublicAddress}
      onRename={onRename}
      onDefault={onDefault}
      onReceiving={onReceiving}
      onRefresh={onRefresh}
      onRemove={onRemove}
    />
  )
  return (
    <section aria-label={title}>
      <h2 className="sr-only">{title}</h2>
      {loading ? (
        <WalletSectionLoading title={title} />
      ) : wallets.length === 0 ? (
        <div className="grid gap-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-8 text-pretty text-sm">
          <p>{empty}</p>
          <p className="text-[var(--text-secondary)]">{description}</p>
        </div>
      ) : (
        <div className="grid min-w-0 gap-8">{wallets.map(row)}</div>
      )}
    </section>
  )
}

function WalletSectionLoading({ title }: { title: string }) {
  return (
    <div
      role="status"
      aria-label={`Loading ${title} Wallets`}
      className="space-y-3 p-5"
    >
      {[0, 1].map((index) => (
        <div key={index} className="flex items-center gap-3" aria-hidden="true">
          <div className="h-11 w-11 shrink-0 rounded-[var(--radius-md)] bg-[var(--surface-elevated)]" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-4 w-36 max-w-full rounded bg-[var(--surface-elevated)]" />
            <div className="h-3 w-52 max-w-full rounded bg-[var(--surface-elevated)]" />
          </div>
        </div>
      ))}
      <span className="sr-only">Loading saved wallets</span>
    </div>
  )
}

function WalletRow({
  wallet,
  profileAddress,
  displayLabel,
  runtime,
  nwcSnapshot,
  formatSats,
  onDefault,
  onReceiving,
  onRefresh,
  onRemove,
  onRename,
  onPublicAddress,
}: {
  onPublicAddress?: (address: string, trigger: HTMLElement) => void
  wallet: WalletDescriptor
  profileAddress: string | null
  displayLabel: string
  runtime: WalletRuntimeState
  nwcSnapshot?: NwcSessionSnapshot
  formatSats: (sats: number) => string
  onDefault: (walletId: string) => Promise<void>
  onReceiving: (walletId: string) => Promise<void>
  onRefresh: (walletId: string) => Promise<void>
  onRemove: WalletDialogAction
  onRename: WalletDialogAction
}) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const menuTrigger = useRef<HTMLButtonElement>(null)
  const ready = runtime.status === "ready"
  const isDefault = wallet.defaultIntents.includes("pay_invoice")
  const receivesByDefault = wallet.defaultIntents.includes("receive")
  const run = async (action: () => Promise<void>) => {
    setPending(true)
    setError(null)
    try {
      await action()
    } catch (caught) {
      setError(getErrorMessage(caught, "Wallet action failed."))
    } finally {
      setPending(false)
    }
  }
  const dialog = (action: WalletDialogAction) => {
    if (menuTrigger.current) action(wallet, menuTrigger.current)
  }
  const receivingAddress =
    nwcSnapshot?.info?.lud16 ?? nwcSnapshot?.connection?.lud16 ?? null
  const inUse =
    !!receivingAddress &&
    profileAddress?.toLowerCase() === receivingAddress.toLowerCase()
  const balanceSupported = !!nwcSnapshot?.info?.methods.includes("get_balance")
  const balanceChecking =
    refreshing || nwcSnapshot?.balance.status === "checking"
  const balanceNeedsAttention =
    balanceSupported &&
    (nwcSnapshot?.balance.status === "error" || runtime.status === "error")
  const balanceLabel = `${balanceChecking ? "Refreshing" : "Refresh"} ${displayLabel} balance`
  const formattedBalance =
    runtime.balanceMsats === null
      ? null
      : formatSats(Math.floor(runtime.balanceMsats / 1000))
  return (
    <div className="min-w-0" data-wallet-group>
      <article
        data-wallet-state={runtime.status}
        data-wallet-id={wallet.id}
        aria-label={`${displayLabel} wallet`}
        className="min-w-0 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-7"
      >
        <div
          data-wallet-header
          className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 sm:grid-cols-[minmax(0,1fr)_auto_auto]"
        >
          <h3
            aria-label={displayLabel}
            className="col-start-1 row-start-1 min-w-0 text-lg font-semibold sm:text-2xl"
          >
            <Button
              variant="ghost"
              className="max-w-full justify-start gap-2 p-0 text-left text-lg font-semibold sm:text-2xl"
              aria-label={`Rename ${displayLabel}`}
              disabled={pending}
              onClick={(event) => onRename(wallet, event.currentTarget)}
            >
              <span className="min-w-0 truncate">{displayLabel}</span>
              <Pencil
                className="size-4 shrink-0 text-[var(--text-secondary)]"
                aria-hidden="true"
              />
            </Button>
          </h3>
          <div className="col-start-1 row-start-2 min-w-0">
            <p className="text-sm text-[var(--text-secondary)]">
              {getWalletProviderDescription(wallet)}
            </p>
            {runtime.status !== "ready" && (
              <div className="mt-2">
                <WalletRuntimePill runtime={runtime} />
              </div>
            )}
            <span className="sr-only">
              {runtime.status === "ready" ? "Ready" : ""}
            </span>
          </div>
          <div className="col-start-2 row-start-1 flex shrink-0 items-center justify-self-end gap-1 sm:col-start-3">
            {balanceSupported && (
              <Button
                size="icon"
                variant="ghost"
                aria-label={balanceLabel}
                title={balanceLabel}
                aria-description={
                  balanceNeedsAttention
                    ? "The last balance check failed. Try again."
                    : "Balances update automatically while this page is visible."
                }
                disabled={
                  pending ||
                  balanceChecking ||
                  runtime.status === "locked" ||
                  runtime.status === "connecting"
                }
                className={cn(
                  "relative",
                  balanceNeedsAttention &&
                    "bg-[color-mix(in_srgb,var(--warning)_9%,transparent)] text-[var(--warning-text)]"
                )}
                onClick={() => {
                  setRefreshing(true)
                  void run(() => onRefresh(wallet.id)).finally(() =>
                    setRefreshing(false)
                  )
                }}
              >
                <RefreshCw
                  className={cn(
                    "size-4",
                    balanceChecking && "motion-safe:animate-spin"
                  )}
                  aria-hidden="true"
                />
                {balanceNeedsAttention && (
                  <span
                    aria-hidden="true"
                    className="absolute right-1 top-1 text-xs font-semibold"
                  >
                    !
                  </span>
                )}
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  ref={menuTrigger}
                  size="icon"
                  variant="ghost"
                  aria-label={`Manage ${displayLabel}`}
                  disabled={pending}
                >
                  <MoreHorizontal className="size-4" aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="max-w-[calc(100vw-2rem)]"
              >
                {isDefault && (
                  <DropdownMenuLabel>Default for spending</DropdownMenuLabel>
                )}
                {receivesByDefault && (
                  <DropdownMenuLabel>
                    Default for merchant invoices
                  </DropdownMenuLabel>
                )}
                {wallet.capabilities.includes("pay_invoice") && !isDefault && (
                  <DropdownMenuItem
                    onSelect={() => void run(() => onDefault(wallet.id))}
                  >
                    Make default for spending
                  </DropdownMenuItem>
                )}
                {wallet.capabilities.includes("receive") &&
                  !receivesByDefault && (
                    <DropdownMenuItem
                      onSelect={() => void run(() => onReceiving(wallet.id))}
                    >
                      Make default for merchant invoices
                    </DropdownMenuItem>
                  )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-[var(--error-text)] focus:text-[var(--error-text)]"
                  onSelect={() => dialog(onRemove)}
                >
                  Disconnect
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        <div
          className={cn(
            "mt-6 grid min-w-0 gap-6",
            receivingAddress && "md:grid-cols-2 md:gap-7"
          )}
        >
          <div className="min-w-0">
            <p className="text-sm text-[var(--text-secondary)]">Balance</p>
            <p
              data-wallet-balance
              className={cn(
                "mt-2 break-words tabular-nums",
                runtime.balanceMsats === null
                  ? "text-lg text-[var(--text-secondary)]"
                  : "font-heading text-5xl font-semibold sm:text-6xl"
              )}
            >
              {runtime.balanceMsats === null ? (
                runtime.status === "connecting" ||
                nwcSnapshot?.balance.status === "checking" ? (
                  "Loading balance…"
                ) : nwcSnapshot?.balance.status === "unavailable" ? (
                  "Balance not shared"
                ) : (
                  "Balance unavailable"
                )
              ) : formattedBalance?.endsWith(" sats") ? (
                <>
                  {formattedBalance.slice(0, -5)}
                  <span className="text-xl font-normal text-[var(--text-secondary)]">
                    {" "}
                    sats
                  </span>
                </>
              ) : (
                formattedBalance
              )}
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              {wallet.capabilities.includes("pay_invoice") ? (
                isDefault ? (
                  <p className="text-sm text-[var(--text-secondary)]">
                    Used for spending at checkout
                  </p>
                ) : (
                  <Button
                    variant="outline"
                    disabled={pending || !ready}
                    onClick={() => void run(() => onDefault(wallet.id))}
                  >
                    Use for spending
                  </Button>
                )
              ) : (
                <p className="text-sm text-[var(--text-secondary)]">
                  Receiving connection
                </p>
              )}
            </div>
          </div>
          {receivingAddress && (
            <div className="min-w-0 border-t border-[var(--border)] pt-6 md:border-l md:border-t-0 md:pl-7 md:pt-0">
              <h4 className="text-base font-semibold">Lightning address</h4>
              <WalletAddressActions address={receivingAddress} />
            </div>
          )}
        </div>
        {(error || runtime.error) && (
          <p
            role="alert"
            className="mt-4 text-pretty text-sm text-[var(--error-text)]"
          >
            {error ?? runtime.error}
          </p>
        )}
      </article>
      {receivingAddress && onPublicAddress && (
        <div
          data-wallet-profile-row
          tabIndex={-1}
          className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 pt-3 text-sm sm:px-7"
        >
          <span className="text-[var(--text-secondary)]">
            {inUse ? "Receiving sats on Nostr" : "Receive sats on Nostr"}
          </span>
          {inUse ? (
            <span className="inline-flex items-center gap-1 text-[var(--success-text)]">
              <Check className="size-4" aria-hidden="true" />
              In use
            </span>
          ) : (
            <Button
              variant="ghost"
              className="px-0"
              onClick={(event) => {
                const row = event.currentTarget.closest(
                  "[data-wallet-profile-row]"
                )
                onPublicAddress(
                  receivingAddress,
                  row instanceof HTMLElement ? row : event.currentTarget
                )
              }}
            >
              Use this address{" "}
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

function WalletAddressActions({ address }: { address: string }) {
  const [feedback, setFeedback] = useState("")
  return (
    <div className="grid min-w-0 gap-3 text-sm">
      <p data-wallet-address className="mt-3 break-all text-base">
        {address}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(address)
              setFeedback("Address copied.")
            } catch {
              setFeedback("Could not copy. Select the address to copy it.")
            }
          }}
        >
          Copy address
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={async () => {
            try {
              if (navigator.share) await navigator.share({ text: address })
              else {
                await navigator.clipboard.writeText(address)
                setFeedback("Address copied for sharing.")
              }
            } catch (error) {
              if (!(
                error instanceof DOMException && error.name === "AbortError"
              ))
                setFeedback("Could not share the address.")
            }
          }}
        >
          Share address
        </Button>
      </div>
      {feedback && <p role="status">{feedback}</p>}
    </div>
  )
}

function RenameWalletDialog({
  wallet,
  wallets,
  onOpenChange,
}: {
  wallet: WalletDescriptor | null
  wallets: UseWalletsReturn
  onOpenChange(open: boolean): void
}) {
  const [name, setName] = useState(wallet?.label ?? "")
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  return (
    <Dialog open={!!wallet} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rename wallet</DialogTitle>
          <DialogDescription>
            Saved on this device immediately.
          </DialogDescription>
        </DialogHeader>
        <Label htmlFor="wallet-name">Wallet name</Label>
        <Input
          id="wallet-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={80}
        />
        {error && <p role="alert">{error}</p>}
        <DialogFooter>
          <Button
            variant="ghost"
            disabled={pending}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            disabled={pending || !name.trim()}
            onClick={async () => {
              if (!wallet) return
              setPending(true)
              try {
                await wallets.renameWallet(wallet.id, name)
                onOpenChange(false)
              } catch (caught) {
                setError(getErrorMessage(caught, "Could not rename wallet."))
              } finally {
                setPending(false)
              }
            }}
          >
            Save name
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function WalletRuntimePill({ runtime }: { runtime: WalletRuntimeState }) {
  switch (runtime.status) {
    case "ready":
      return <StatusPill variant="success">Ready</StatusPill>
    case "connecting":
      return (
        <StatusPill variant="neutral">
          <Loader2 className="h-3 w-3 animate-spin" />
          Connecting
        </StatusPill>
      )
    case "locked":
      return <StatusPill variant="neutral">Locked</StatusPill>
    case "unavailable":
      return <StatusPill variant="warning">Unavailable</StatusPill>
    case "error":
      return <StatusPill variant="error">Needs attention</StatusPill>
  }
}

function ConnectedWalletDialog({
  open,
  onOpenChange,
  wallets,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  wallets: UseWalletsReturn
}) {
  const [label, setLabel] = useState("")
  const [uri, setUri] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const close = () => {
    setLabel("")
    setUri("")
    setPending(false)
    setError(null)
    onOpenChange(false)
  }

  const submit = async () => {
    setPending(true)
    setError(null)
    try {
      await wallets.connectNwc(uri, label)
      close()
    } catch (caught) {
      setError(getErrorMessage(caught, "Could not connect wallet."))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !pending) close()
      }}
    >
      <DialogContent showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle>Connect wallet</DialogTitle>
          <DialogDescription>
            Add another external wallet using its private NWC authorization.
          </DialogDescription>
        </DialogHeader>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor="connected-label">Wallet label</Label>
            <Input
              id="connected-label"
              value={label}
              onChange={(event) => {
                setLabel(event.target.value)
                setError(null)
              }}
              placeholder="Zeus"
              autoComplete="off"
              disabled={pending}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="nwc-uri">NWC connection string</Label>
            <Input
              id="nwc-uri"
              type="password"
              value={uri}
              onChange={(event) => {
                setUri(event.target.value)
                setError(null)
              }}
              placeholder="nostr+walletconnect://..."
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              required
              disabled={pending}
              aria-invalid={!!error}
              aria-describedby={
                error ? "connected-wallet-form-error" : undefined
              }
            />
          </div>
          {error && (
            <p
              id="connected-wallet-form-error"
              role="alert"
              className="text-sm text-[var(--text-secondary)]"
            >
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={close}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="h-4 w-4 animate-spin" />}
              Connect
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function useWalletDialogCurrent(
  auth: AuthContextValue,
  wallet: WalletDescriptor | null
) {
  const scope = `${auth.accountPubkey}:${auth.authGeneration}:${wallet?.id ?? "closed"}`
  const scopeRef = useRef<string | null>(scope)
  useLayoutEffect(() => {
    scopeRef.current = scope
    return () => {
      scopeRef.current = null
    }
  }, [scope])
  // Replacement or unmount retires these results; core enforces signer authority.
  return useCallback(() => scopeRef.current === scope, [scope])
}

function RemoveWalletDialog({
  auth,
  wallet,
  onOpenChange,
  wallets,
}: {
  auth: AuthContextValue
  wallet: WalletDescriptor | null
  onOpenChange: (open: boolean) => void
  wallets: UseWalletsReturn
}) {
  const current = useWalletDialogCurrent(auth, wallet)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const close = () => {
    if (!current()) return
    setPending(false)
    setError(null)
    onOpenChange(false)
  }

  const remove = async () => {
    if (!wallet || !current()) return
    setPending(true)
    setError(null)
    try {
      await wallets.removeWallet(wallet.id)
      close()
    } catch (caught) {
      if (!current()) return
      setError(getErrorMessage(caught, "Could not remove wallet."))
    } finally {
      if (current()) setPending(false)
    }
  }

  return (
    <AlertDialog
      open={!!wallet}
      onOpenChange={(open) => {
        if (!open && !pending) close()
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Disconnect wallet?</AlertDialogTitle>
          <AlertDialogDescription>
            This removes the private NWC authorization from this browser. The
            external wallet and its funds are unchanged.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p role="alert" className="text-sm text-[var(--text-secondary)]">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <Button variant="ghost" onClick={close} disabled={pending}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={() => void remove()}
            disabled={pending}
          >
            {pending && <Loader2 className="h-4 w-4 animate-spin" />}
            Disconnect
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function lockedRuntime(): WalletRuntimeState {
  return { status: "locked", balanceMsats: null, error: null }
}

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}
