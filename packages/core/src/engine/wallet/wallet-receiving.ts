import {
  nwcMakeInvoice,
  nwcLookupInvoice,
  nwcGetInfo,
  parseNwcUri,
  type NwcLookupInvoiceResult,
} from "../../wallets/nwc/nwc"
import { getAccountSigner } from "../account/session-signer"
import { getMarketWalletStore } from "../../platform-web/storage-dexie/wallet-storage"
import { type ReceivingWalletBinding } from "../../protocol/checkout/receiving-wallet-binding"

async function ownedReceivingWallet(
  owner: string,
  walletId: string,
  capability: "receive" | "verify_invoice" = "receive"
) {
  const signer = getAccountSigner()
  if (!signer || signer.pubkey !== owner)
    throw new Error("Reconnect the receiving wallet's Nostr identity.")
  const wallet = (await getMarketWalletStore().listVisible(owner)).find(
    (wallet) =>
      wallet.id === walletId && wallet.capabilities.includes(capability)
  )
  if (!wallet || getAccountSigner() !== signer)
    throw new Error("The original receiving wallet is unavailable.")
  return {
    wallet,
    assertCurrent() {
      if (getAccountSigner() !== signer)
        throw new Error("Your Nostr sign-in changed.")
    },
  }
}
export async function createWalletReceivingInvoice(
  owner: string,
  walletId: string,
  amountSats: number,
  description?: string
) {
  const { wallet, assertCurrent } = await ownedReceivingWallet(owner, walletId)
  let result: { invoice: string; receivingWallet: ReceivingWalletBinding }
  if (wallet.providerId === "nwc") {
    const uri = await getMarketWalletStore().getNwcCredential(walletId)
    assertCurrent()
    if (!uri) throw new Error("Reconnect this external wallet.")
    const connection = parseNwcUri(uri)
    const info = await nwcGetInfo(connection, 10000, "merchant")
    assertCurrent()
    if (!info.methods.includes("make_invoice"))
      throw new Error("Authorize invoice creation for this external wallet.")
    const invoice = await nwcMakeInvoice(
      connection,
      { amountMsats: amountSats * 1000, description },
      null,
      "merchant"
    )
    result = {
      invoice: invoice.invoice,
      receivingWallet: { walletId, providerId: "nwc", network: wallet.network },
    }
  } else throw new Error("Unsupported receiving wallet.")
  assertCurrent()
  return result
}
export async function lookupWalletReceivingInvoice(
  owner: string,
  binding: ReceivingWalletBinding,
  invoice: string
): Promise<NwcLookupInvoiceResult> {
  const { wallet, assertCurrent } = await ownedReceivingWallet(
    owner,
    binding.walletId,
    "verify_invoice"
  )
  if (
    wallet.providerId !== binding.providerId ||
    wallet.network !== binding.network
  )
    throw new Error("The original receiving destination changed.")
  const uri = await getMarketWalletStore().getNwcCredential(wallet.id)
  assertCurrent()
  if (!uri) throw new Error("Reconnect the original external wallet.")
  const result = await nwcLookupInvoice(
    parseNwcUri(uri),
    { invoice },
    10000,
    "merchant"
  )
  assertCurrent()
  return result
}

/** Only device-retained original authority can authorize automatic settlement. */
export async function lookupAccountReceivingInvoice(input: {
  owner: string
  invoice: string
  receivingWallet?: ReceivingWalletBinding
}): Promise<NwcLookupInvoiceResult> {
  const signer = getAccountSigner()
  if (!signer || signer.pubkey !== input.owner)
    throw new Error("Your Nostr sign-in changed.")
  if (!input.receivingWallet)
    throw new Error(
      "The original receiving authority is unavailable. Review this payment manually."
    )
  return lookupWalletReceivingInvoice(
    input.owner,
    input.receivingWallet,
    input.invoice
  )
}
