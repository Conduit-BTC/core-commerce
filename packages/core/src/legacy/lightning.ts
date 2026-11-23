import { config } from "../config"
import {
  getCashAppLightningUrl as getCashAppLightningUrlOn,
  getExpectedLightningNetworks as getExpectedLightningNetworksOn,
  getLightningNetworkMismatchMessage as getLightningNetworkMismatchMessageOn,
  isInvoiceCompatibleWithCurrentNetwork as isInvoiceCompatibleWithNetwork,
  parseOmfZapoutReceipt as parseOmfZapoutReceiptOn,
  parseVerifiedOmfZapoutReceipt as parseVerifiedOmfZapoutReceiptOn,
  validateLightningInvoiceForPayment as validateLightningInvoiceForPaymentOn,
  validateZapReceiptEvent,
  verifyOmfZapoutReceiptAuthority as verifyOmfZapoutReceiptAuthorityOn,
  type LightningInvoiceNetwork,
  type LightningInvoiceValidation,
  type OmfZapoutReceipt,
  type OmfZapoutReceiptAuthorityVerificationResult,
  type OmfZapoutReceiptEvent,
  type ParseVerifiedOmfZapoutReceiptOptions,
} from "../protocol/checkout"
import { EVENT_KINDS, type SignedPublicNostrEvent } from "../protocol/kernel"
import {
  fetchPublicEvents,
  type PublicRelayReadOptions,
} from "../platform-web/relay/relay-reader"
import { relayTargetsFromUrls } from "../protocol/network/relay-authority"
import { normalizeSecureOrIsolatedE2eRelayUrls } from "./relay-settings"

// What is left of the old lightning module. Invoice decoding and validation
// are in protocol/checkout/lightning-invoice.ts and the LNURL HTTP calls in
// wallets/lightning-address/lnurl.ts; both are re-exported here so existing
// importers keep working. This file keeps:
//   - the entry points that use the configured Lightning network, as thin
//     wrappers over the pure versions, which take the network as an argument;
//   - waitForZapReceipt, which reads relays.

export {
  OMF_ZAPOUT_MARKER_TAG,
  OMF_ZAPOUT_PROVIDER_TAG,
  normalizeSafeLnurlPayRequestUrl,
  isValidLud16Address,
  hasOmfZapoutMarker,
  appendOmfZapoutMarker,
  isSatsCurrency,
  isUsdCurrency,
  convertCommerceAmountToSats,
  normalizeLightningInvoice,
  isAmountlessLightningInvoice,
  isValidLightningInvoice,
  encodeLnurl,
  decodeLnurl,
  getLightningInvoiceNetwork,
  decodeLightningInvoiceAmount,
  decodeLightningInvoicePaymentHash,
  isLightningPaymentPreimageForInvoice,
  ZapInvoiceBindingError,
  validateZapInvoiceDescriptionBinding,
  decodeLightningInvoiceMetadata,
  parseZapReceiptDescription,
  validateZapReceiptEvent,
  type LnurlPayMetadata,
  type ZapRequestParams,
  type OmfZapoutReceipt,
  type OmfZapoutReceiptEvent,
  type LnurlNostrPubkeyResolution,
  type ResolveLnurlNostrPubkeyResult,
  type ResolveLnurlNostrPubkey,
  type VerifyProviderAttestation,
  type ParseVerifiedOmfZapoutReceiptOptions,
  type OmfZapoutReceiptAuthorityVerificationResult,
  type LightningInvoiceNetwork,
  type DecodedLightningInvoiceAmount,
  type LightningInvoiceMetadata,
  type ZapInvoiceBindingErrorCode,
  type ZapInvoiceBindingValidation,
  type LightningInvoiceValidation,
} from "../protocol/checkout/lightning-invoice"
export {
  LnurlMetadataTransportUnavailableError,
  fetchLnurlPayMetadataFromUrl,
  fetchLnurlPayMetadata,
  fetchLnurlInvoice,
  fetchZapInvoice,
  type FetchLnurlPayMetadataOptions,
  type FetchZapInvoiceResult,
  type FetchLnurlInvoiceOptions,
} from "../wallets/lightning-address/lnurl"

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

export function getExpectedLightningNetworks(): LightningInvoiceNetwork[] {
  return getExpectedLightningNetworksOn(config.lightningNetwork)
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

export function parseOmfZapoutReceipt(
  event: OmfZapoutReceiptEvent
): OmfZapoutReceipt | null {
  return parseOmfZapoutReceiptOn(event, config.lightningNetwork)
}

export async function verifyOmfZapoutReceiptAuthority(
  event: OmfZapoutReceiptEvent,
  options: ParseVerifiedOmfZapoutReceiptOptions = {}
): Promise<OmfZapoutReceiptAuthorityVerificationResult> {
  return verifyOmfZapoutReceiptAuthorityOn(
    event,
    config.lightningNetwork,
    options
  )
}

export async function parseVerifiedOmfZapoutReceipt(
  event: OmfZapoutReceiptEvent,
  options: ParseVerifiedOmfZapoutReceiptOptions = {}
): Promise<OmfZapoutReceipt | null> {
  return parseVerifiedOmfZapoutReceiptOn(
    event,
    config.lightningNetwork,
    options
  )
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
  const startedAt = Date.now()
  const stopAt = startedAt + Math.max(0, timeoutMs)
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

  do {
    const events = (await fetchPublicEvents(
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
      }
    )) as SignedPublicNostrEvent[]

    const receipt = events.find((event) =>
      validateZapReceiptEvent({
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
    )
    if (receipt) return receipt

    const remainingMs = stopAt - Date.now()
    if (remainingMs > 0) {
      await new Promise((resolve) =>
        setTimeout(resolve, Math.min(800, remainingMs))
      )
    }
  } while (Date.now() < stopAt)

  return null
}
