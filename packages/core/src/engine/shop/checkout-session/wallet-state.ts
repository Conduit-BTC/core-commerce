// The selected saved wallet as checkout sees it: its connection, info,
// balance and budget, and whether it can pay. The checkout screen's own
// declarations.
import type { NwcConnection, NwcGetInfoResult } from "../../../wallets/nwc/nwc"
import type {
  NwcSessionBalanceState,
  NwcSessionBudgetState,
  NwcSessionSnapshot,
} from "../../../wallets/nwc/buyer-nwc-session"
import type { WalletDescriptor, WalletNetwork } from "../../wallet/index"
import { getNwcPaymentReadiness } from "../../wallet/wallet-payment-coordinator"

export type WalletConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "pay-capable"
  | "unsupported"
  | "unreachable"
  | "error"

export type WalletBalanceState = NwcSessionBalanceState
export type WalletBudgetState = NwcSessionBudgetState

export interface CheckoutWalletState {
  status: WalletConnectionStatus
  connection: NwcConnection | null
  info: NwcGetInfoResult | null
  balance: WalletBalanceState
  budget: WalletBudgetState
}

export function getCheckoutWalletState(input: {
  wallet: WalletDescriptor | null
  nwcSnapshot: NwcSessionSnapshot | null | undefined
  configuredNetwork: WalletNetwork
}): CheckoutWalletState {
  // Every connected wallet is NWC and gets its snapshot with its descriptor.
  if (
    !input.wallet ||
    input.wallet.providerId !== "nwc" ||
    !input.nwcSnapshot
  ) {
    return {
      status: "disconnected",
      connection: null,
      info: null,
      balance: emptyCheckoutWalletBalance("unavailable"),
      budget: emptyCheckoutWalletBudget("unavailable"),
    }
  }
  return {
    status: getCheckoutNwcStatus(
      input.nwcSnapshot,
      input.wallet.network,
      input.configuredNetwork
    ),
    connection: input.nwcSnapshot.connection,
    info: input.nwcSnapshot.info,
    balance: input.nwcSnapshot.balance,
    budget: input.nwcSnapshot.budget,
  }
}

export function getCheckoutNwcStatus(
  snapshot: NwcSessionSnapshot,
  walletNetwork: WalletNetwork,
  configuredNetwork: WalletNetwork
): WalletConnectionStatus {
  switch (snapshot.status) {
    case "reachable": {
      const readiness = getNwcPaymentReadiness({
        snapshot,
        walletNetwork,
        configuredNetwork,
      })
      return readiness.ready ? "pay-capable" : "error"
    }
    case "warming":
      return "connecting"
    case "unsupported":
      return "unsupported"
    case "unreachable":
      return "unreachable"
    case "error":
      return "error"
    case "disconnected":
      return "disconnected"
  }
}

function emptyCheckoutWalletBalance(
  status: Extract<WalletBalanceState["status"], "checking" | "unavailable">
): WalletBalanceState {
  return {
    status,
    balanceMsats: null,
    fetchedAt: null,
    error: null,
  }
}

function emptyCheckoutWalletBudget(
  status: Extract<WalletBudgetState["status"], "unavailable">
): WalletBudgetState {
  return {
    status,
    usedMsats: null,
    totalMsats: null,
    remainingMsats: null,
    renewsAt: null,
    renewalPeriod: null,
    fetchedAt: null,
    error: null,
  }
}
