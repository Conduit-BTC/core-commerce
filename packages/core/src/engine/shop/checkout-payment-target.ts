import type { ShopperPaymentRail } from "../../protocol/identity/shopper-presets"
import type { WalletDescriptor } from "../wallet/index"
import type { CheckoutPaymentTarget } from "../../protocol/checkout/payment-rails"
import {
  getCheckoutPaymentTargetValue,
  type CheckoutPaymentTargetOption,
} from "../../protocol/checkout/checkout-payment-target"

function getPreferredWallet(
  eligibleWallets: readonly WalletDescriptor[]
): WalletDescriptor | null {
  return (
    eligibleWallets.find((wallet) =>
      wallet.defaultIntents.includes("pay_invoice")
    ) ??
    eligibleWallets[0] ??
    null
  )
}

function getPreferredNwcWallet(
  eligibleWallets: readonly WalletDescriptor[]
): WalletDescriptor | null {
  return getPreferredWallet(
    eligibleWallets.filter((wallet) => wallet.providerId === "nwc")
  )
}

function getAutomaticPaymentTarget(input: {
  eligibleWallets: readonly WalletDescriptor[]
  weblnAvailable: boolean
}): CheckoutPaymentTarget {
  const preferredWallet = getPreferredWallet(input.eligibleWallets)
  if (preferredWallet) {
    return {
      type: "wallet",
      walletId: preferredWallet.id,
      providerId: preferredWallet.providerId,
    }
  }
  return input.weblnAvailable ? { type: "webln" } : { type: "manual" }
}

export function resolveCheckoutPaymentTarget(input: {
  selection: CheckoutPaymentTarget | null
  preferredRail?: ShopperPaymentRail
  eligibleWallets: readonly WalletDescriptor[]
  readyWalletIds?: ReadonlySet<string>
  weblnAvailable: boolean
}): CheckoutPaymentTarget {
  if (input.selection) {
    return input.selection
  }

  const readyWallets = input.readyWalletIds
    ? input.eligibleWallets.filter((wallet) =>
        input.readyWalletIds?.has(wallet.id)
      )
    : input.eligibleWallets

  if (input.preferredRail === "manual") return { type: "manual" }
  if (input.preferredRail === "webln") {
    if (input.weblnAvailable) return { type: "webln" }
  }
  if (input.preferredRail === "nwc") {
    const preferredNwcWallet = getPreferredNwcWallet(readyWallets)
    if (preferredNwcWallet) {
      return {
        type: "wallet",
        walletId: preferredNwcWallet.id,
        providerId: preferredNwcWallet.providerId,
      }
    }
  }

  return getAutomaticPaymentTarget({
    eligibleWallets: readyWallets,
    weblnAvailable: input.weblnAvailable,
  })
}

export function getCheckoutPaymentTargetOptions(input: {
  eligibleWallets: readonly WalletDescriptor[]
  selectedTarget: CheckoutPaymentTarget
  weblnAvailable: boolean
}): CheckoutPaymentTargetOption[] {
  const options: CheckoutPaymentTargetOption[] = input.eligibleWallets.map(
    (wallet) => {
      const target: CheckoutPaymentTarget = {
        type: "wallet",
        walletId: wallet.id,
        providerId: wallet.providerId,
      }
      return {
        target,
        value: getCheckoutPaymentTargetValue(target),
      }
    }
  )

  if (input.weblnAvailable || input.selectedTarget.type === "webln") {
    const target: CheckoutPaymentTarget = { type: "webln" }
    options.push({
      target,
      value: getCheckoutPaymentTargetValue(target),
    })
  }

  const manualTarget: CheckoutPaymentTarget = { type: "manual" }
  options.push({
    target: manualTarget,
    value: getCheckoutPaymentTargetValue(manualTarget),
  })

  return options
}
