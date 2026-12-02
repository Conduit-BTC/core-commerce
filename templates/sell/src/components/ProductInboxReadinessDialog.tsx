import { RefreshCw, Settings2, ShieldCheck } from "lucide-react"
import type { InboxDeclarationStatus } from "@conduit-markets/core"
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from "@conduit-markets/ui"
import {
  getProductInboxPublishGuidance,
  getProductInboxSetupProgress,
} from "../lib/productInboxReadiness"

interface ProductInboxReadinessDialogProps {
  checking: boolean
  error?: string | null
  onKeepEditing: () => void
  onPublish: () => void
  onRetry: () => void
  onSetup: () => void
  open: boolean
  /** Automatic setup is running; publishing continues when it succeeds. */
  settingUp?: boolean
  status: InboxDeclarationStatus
}

export function ProductInboxReadinessDialog({
  checking,
  error,
  onKeepEditing,
  onPublish,
  onRetry,
  onSetup,
  open,
  settingUp = false,
  status,
}: ProductInboxReadinessDialogProps) {
  const guidance = settingUp
    ? getProductInboxSetupProgress()
    : getProductInboxPublishGuidance(status)
  const actionDisabled =
    guidance.action === "wait" || (guidance.action === "retry" && checking)
  const action =
    guidance.action === "setup"
      ? onSetup
      : guidance.action === "retry"
        ? onRetry
        : onPublish

  return (
    <AlertDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onKeepEditing()
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <div className="mx-auto flex size-10 items-center justify-center rounded-full bg-[var(--surface-elevated)] text-[var(--link-text)] sm:mx-0">
            {guidance.action === "setup" ? (
              <Settings2 aria-hidden="true" className="size-5" />
            ) : guidance.action === "continue" ? (
              <ShieldCheck aria-hidden="true" className="size-5" />
            ) : (
              <RefreshCw aria-hidden="true" className="size-5" />
            )}
          </div>
          <AlertDialogTitle className="text-balance">
            {guidance.title}
          </AlertDialogTitle>
          <div aria-live="polite" aria-busy={checking}>
            <AlertDialogDescription className="text-pretty leading-6">
              {guidance.body}
            </AlertDialogDescription>
            {error ? (
              <p className="mt-2 text-pretty text-sm text-[var(--error-text)]">
                {error}
              </p>
            ) : null}
          </div>
        </AlertDialogHeader>

        <AlertDialogFooter>
          <Button type="button" variant="ghost" onClick={onKeepEditing}>
            Keep editing
          </Button>
          {guidance.action !== "continue" && guidance.action !== "wait" ? (
            <Button type="button" variant="outline" onClick={onPublish}>
              Publish anyway
            </Button>
          ) : null}
          <Button type="button" onClick={action} disabled={actionDisabled}>
            {guidance.action === "retry" ? (
              <RefreshCw aria-hidden="true" className="size-4" />
            ) : null}
            {guidance.actionLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
