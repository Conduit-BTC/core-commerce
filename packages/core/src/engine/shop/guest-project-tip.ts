import {
  fetchLnurlInvoice,
  fetchLnurlPayMetadata,
} from "../../wallets/lightning-address/lnurl"
import { config } from "../../config"
import { validateProjectTipAmount } from "../../protocol/checkout/project-tip-authorization"
import { isValidLightningInvoice } from "../../protocol/checkout/lightning-invoice"
import { validateLightningInvoiceForPayment } from "../wallet/lightning-network"
import { getProjectTipRecipient, type PreparedProjectTip } from "./project-tip"

/** Guest tips are ordinary Lightning payments, without a public zap message. */
export async function prepareGuestProjectTip(
  amountSats: number
): Promise<PreparedProjectTip> {
  // The app's `tips` settings: off, no tip is prepared.
  const { lightningAddress } = getProjectTipRecipient()
  const amountMsats = validateProjectTipAmount(amountSats, config.tips.minSats)
  const metadata = await fetchLnurlPayMetadata(lightningAddress)
  if (
    amountMsats < metadata.minSendable ||
    amountMsats > metadata.maxSendable
  ) {
    throw new Error(
      "That tip amount is outside the Lightning provider's range."
    )
  }
  const result = await fetchLnurlInvoice(metadata.callback, amountMsats)
  if (!isValidLightningInvoice(result.invoice)) {
    throw new Error("The Lightning provider returned an invalid invoice.")
  }
  const payment = validateLightningInvoiceForPayment({
    invoice: result.invoice,
    expectedAmountMsats: amountMsats,
  })
  if (!payment.ok) throw new Error(payment.reason)
  return {
    invoice: result.invoice,
    amountMsats,
    zapRequestId: null,
    requestCreatedAt: Math.floor(Date.now() / 1_000),
    lnurl: metadata.lnurl,
    lnurlNostrPubkey: null,
    relayUrls: [],
  }
}
