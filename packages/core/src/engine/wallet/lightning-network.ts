import { config } from "../../config"
import {
  getCashAppLightningUrl as getCashAppLightningUrlOn,
  getLightningNetworkMismatchMessage as getLightningNetworkMismatchMessageOn,
  isInvoiceCompatibleWithCurrentNetwork as isInvoiceCompatibleWithNetwork,
  validateLightningInvoiceForPayment as validateLightningInvoiceForPaymentOn,
  validateZapReceiptEvent,
  type LightningInvoiceNetwork,
  type LightningInvoiceValidation,
} from "../../protocol/checkout"
import { EVENT_KINDS, type SignedPublicNostrEvent } from "../../protocol/kernel"
import {
  fetchPublicEvents,
  PublicRelayReadCancelledError,
  type PublicRelayReadOptions,
} from "../../platform-web/relay/relay-reader"
import { relayTargetsFromUrls } from "../../protocol/network/relay-authority"
import { normalizeSecureOrIsolatedE2eRelayUrls } from "../runtime/relay-settings"

// Invoice decoding and validation are in protocol/checkout/lightning-invoice.ts
// and the LNURL HTTP calls in wallets/lightning-address/lnurl.ts. This file
// holds:
//   - the entry points that use the configured Lightning network, as thin
//     wrappers over the pure versions, which take the network as an argument;
//   - waitForZapReceipt, which reads relays.

/** Cash App consumes an already validated mainnet invoice. */
export function getCashAppLightningUrl(
  invoice: string,
  expectedAmountSats: number | null,
  nowSeconds = Math.floor(Date.now() / 1_000)
): string | null {
  return getCashAppLightningUrlOn(
    invoice,
    expectedAmountSats,
    config.lightningNetwork,
    nowSeconds
  )
}

export function isInvoiceCompatibleWithCurrentNetwork(
  invoice: string
): boolean {
  return isInvoiceCompatibleWithNetwork(invoice, config.lightningNetwork)
}

export function getLightningNetworkMismatchMessage(
  invoice: string
): string | null {
  return getLightningNetworkMismatchMessageOn(invoice, config.lightningNetwork)
}

export function validateLightningInvoiceForPayment(input: {
  invoice: string
  expectedAmountMsats: number
  /** When omitted, retain the deployment network and its compatibility rules. */
  expectedNetwork?: Exclude<LightningInvoiceNetwork, "unknown">
  nowSeconds?: number
  /** Payment reports may preserve an invoice after it expired; payment may not. */
  allowExpired?: boolean
}): LightningInvoiceValidation {
  return validateLightningInvoiceForPaymentOn({
    ...input,
    lightningNetwork: config.lightningNetwork,
  })
}

export async function waitForZapReceipt({
  zapRequestId,
  requestCreatedAt,
  recipientPubkey,
  expectedAmountMsats,
  expectedLnurl,
  expectedInvoice,
  lnurlNostrPubkey,
  relayUrls,
  accountPubkey,
  accountNetworkLocalStateRepository,
  shouldContinue,
  receiptNotAfterSeconds,
  timeoutMs = 5_000,
}: {
  zapRequestId: string
  requestCreatedAt: number
  recipientPubkey: string
  expectedAmountMsats: number
  expectedLnurl: string
  expectedInvoice: string
  lnurlNostrPubkey: string
  relayUrls: string[]
  accountPubkey?: string | null
  accountNetworkLocalStateRepository?: PublicRelayReadOptions["accountNetworkLocalStateRepository"]
  shouldContinue?: PublicRelayReadOptions["shouldContinue"]
  receiptNotAfterSeconds?: number
  timeoutMs?: number
}): Promise<SignedPublicNostrEvent | null> {
  const stopAt = Date.now() + Math.max(0, timeoutMs)
  // Receipt hints may come from a provider. Bound and secure them before
  // granting an account-scoped public observation read; receipt matching below
  // remains the payment proof boundary.
  const receiptRelayUrls = normalizeSecureOrIsolatedE2eRelayUrls(
    relayUrls
  ).slice(0, 12)
  const receiptRelayTargets =
    accountPubkey === undefined || accountPubkey === null
      ? undefined
      : relayTargetsFromUrls(receiptRelayUrls, {
          kind: "public_hint",
          operation: "read",
        })
  const isReceipt = (event: SignedPublicNostrEvent) => {
    try {
      return validateZapReceiptEvent({
        event,
        zapRequestId,
        requestCreatedAt,
        recipientPubkey,
        expectedAmountMsats,
        expectedLnurl,
        expectedInvoice,
        lnurlNostrPubkey,
        receiptNotAfterSeconds,
      })
    } catch {
      return false
    }
  }
  // Every read and pause ends at the deadline, so the wait does too; a
  // timeout of 0 reads nothing. A receipt is checked as soon as a relay
  // sends it, and ends the wait: one sent before the deadline counts even
  // when that relay's read is still open then.
  const deadline = new AbortController()
  const deadlineTimer = setTimeout(
    () => deadline.abort(),
    Math.max(0, timeoutMs)
  )
  let sent: SignedPublicNostrEvent | undefined

  try {
    while (Date.now() < stopAt) {
      let events: SignedPublicNostrEvent[]
      try {
        events = (await fetchPublicEvents(
          {
            kinds: [EVENT_KINDS.ZAP_RECEIPT],
            authors: [lnurlNostrPubkey],
            "#p": [recipientPubkey],
            since: Math.max(0, requestCreatedAt - 5),
            ...(receiptNotAfterSeconds !== undefined
              ? { until: receiptNotAfterSeconds }
              : {}),
          },
          {
            relayUrls: receiptRelayUrls,
            relayTargets: receiptRelayTargets,
            accountPubkey,
            accountNetworkLocalStateRepository,
            shouldContinue,
            connectTimeoutMs: 1_500,
            fetchTimeoutMs: 2_000,
            signal: deadline.signal,
            onCandidateEvent: (event) => {
              if (sent || deadline.signal.aborted || !isReceipt(event)) return
              sent = event
              queueMicrotask(() => deadline.abort())
            },
          }
        )) as SignedPublicNostrEvent[]
      } catch (error) {
        // Cut short by the deadline: keep what the relays that answered sent.
        if (
          !deadline.signal.aborted ||
          shouldContinue?.() === false ||
          !(error instanceof PublicRelayReadCancelledError)
        )
          throw error
        events = error.result.events as SignedPublicNostrEvent[]
      }

      const receipt = sent ?? events.find(isReceipt)
      if (receipt) return receipt

      const remainingMs = stopAt - Date.now()
      if (remainingMs > 0) {
        await new Promise((resolve) =>
          setTimeout(resolve, Math.min(800, remainingMs))
        )
      }
    }
    return null
  } finally {
    clearTimeout(deadlineTimer)
  }
}
