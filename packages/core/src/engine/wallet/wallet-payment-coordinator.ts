import { config } from "../../config"
import {
  classifyNwcPaymentError,
  getNwcErrorCode,
  isNwcPrePublishDiagnosticCode,
  isNwcWalletRefusalErrorCode,
} from "../../wallets/nwc/nwc-diagnostics"
import type { NwcConnection } from "../../wallets/nwc/nwc"
import {
  getWalletNetworkFromLightningConfig,
  isWalletNetwork,
  resolveWalletPaymentInstance,
  type WalletNetwork,
} from "./index"
import type {
  RegisteredWalletProvider,
  WalletPayInvoiceInput,
  WalletPayInvoiceResult,
  WalletPaymentTarget,
} from "../ports/provider"
import type { WalletProviderId } from "../../protocol/checkout/wallet-model"
import type { NwcPaymentReadiness } from "../../protocol/checkout/wallet-readiness"
import {
  getBuyerNwcSession,
  type NwcSessionPaymentResult,
  type NwcSessionSnapshot,
} from "../../wallets/nwc/buyer-nwc-session"
import { getMarketWalletRegistry } from "../../platform-web/storage-dexie/wallet-storage"

export class WalletProviderRegistry {
  readonly #providers = new Map<WalletProviderId, RegisteredWalletProvider>()

  constructor(providers: readonly RegisteredWalletProvider[] = []) {
    for (const provider of providers) {
      if (this.#providers.has(provider.providerId)) {
        throw new Error(
          `Wallet provider "${provider.providerId}" is already registered.`
        )
      }
      this.#providers.set(provider.providerId, provider)
    }
  }

  get(providerId: WalletProviderId): RegisteredWalletProvider | null {
    return this.#providers.get(providerId) ?? null
  }
}

export class WalletPaymentCoordinator {
  readonly #isTargetEligible:
    ((target: WalletPaymentTarget) => Promise<boolean>) | null

  constructor(
    private readonly registry: WalletProviderRegistry,
    options: {
      isTargetEligible?: (target: WalletPaymentTarget) => Promise<boolean>
    } = {}
  ) {
    this.#isTargetEligible = options.isTargetEligible ?? null
  }

  async payInvoice(
    target: WalletPaymentTarget,
    input: WalletPayInvoiceInput
  ): Promise<WalletPayInvoiceResult> {
    if (this.#isTargetEligible) {
      let eligible: boolean
      try {
        eligible = await this.#isTargetEligible(target)
      } catch {
        return {
          status: "failed",
          phase: "before_publish",
          reason: "The selected wallet registration could not be verified.",
        }
      }
      if (!eligible) {
        return {
          status: "failed",
          phase: "before_publish",
          reason:
            "The selected wallet is no longer registered for payments on this device.",
        }
      }
    }

    const provider = this.registry.get(target.providerId)
    if (!provider?.payInvoice) {
      return {
        status: "failed",
        phase: "before_publish",
        reason: "The selected wallet provider is unavailable.",
      }
    }

    try {
      await input.beforeSend?.()
    } catch (error) {
      return {
        status: "failed",
        phase: "before_publish",
        reason:
          error instanceof Error
            ? error.message
            : "Payment is no longer authorized.",
      }
    }
    return provider.payInvoice(target.walletId, input)
  }
}

export function getNwcPaymentReadiness(input: {
  snapshot: NwcSessionSnapshot
  walletNetwork: WalletNetwork
  configuredNetwork: WalletNetwork
}): NwcPaymentReadiness {
  if (input.walletNetwork !== input.configuredNetwork) {
    return {
      ready: false,
      reason: `This Connected Wallet uses ${input.walletNetwork}, but ${config.app.name} is using ${input.configuredNetwork}.`,
    }
  }

  const info = input.snapshot.info
  if (!info) {
    return {
      ready: false,
      reason:
        "Live Connected Wallet information is unavailable. Reconnect it before paying.",
    }
  }

  const liveNetwork = isWalletNetwork(info.network) ? info.network : null
  if (!liveNetwork) {
    return {
      ready: false,
      reason:
        "The Connected Wallet network could not be verified. Reconnect it before paying.",
    }
  }
  if (liveNetwork !== input.walletNetwork) {
    return {
      ready: false,
      reason: `This Connected Wallet uses ${liveNetwork}, but ${config.app.name} is using ${input.configuredNetwork}.`,
    }
  }
  if (!info.methods.includes("pay_invoice")) {
    return {
      ready: false,
      reason:
        "This Connected Wallet does not support outgoing payments via NWC.",
    }
  }
  if (input.snapshot.status !== "reachable") {
    return {
      ready: false,
      reason:
        "The Connected Wallet is not currently reachable. Reconnect it before paying.",
    }
  }

  return { ready: true }
}

function getNwcFailureResult(
  result: Exclude<NwcSessionPaymentResult, { status: "paid" }>,
  connection: NwcConnection
): WalletPayInvoiceResult {
  if (result.status === "pre_publish_failed" && result.admissionRejected) {
    return { status: "failed", phase: "before_publish", reason: result.reason }
  }
  const diagnostic = classifyNwcPaymentError(result.reason, connection)
  if (result.status === "published_timeout") {
    return {
      status: "ambiguous",
      reason: result.reason,
      diagnostics: [diagnostic],
    }
  }

  if (result.status === "wallet_error") {
    if (isNwcWalletRefusalErrorCode(result.errorCode)) {
      return {
        status: "failed",
        phase: result.phase,
        reason: result.reason,
        diagnostics: [diagnostic],
      }
    }
    return {
      status: "ambiguous",
      reason: result.reason,
      diagnostics: [diagnostic],
    }
  }

  return {
    status: "failed",
    phase: result.phase,
    reason: result.reason,
    diagnostics: [diagnostic],
  }
}

async function payInvoiceWithNwcProvider(
  walletId: string,
  input: WalletPayInvoiceInput
): Promise<WalletPayInvoiceResult> {
  const session = getBuyerNwcSession(walletId)
  const connection = session.getSnapshot().connection
  if (!connection) {
    return {
      status: "failed",
      phase: "before_publish",
      reason: "The selected Connected Wallet is unavailable.",
    }
  }

  const configuredNetwork = getWalletNetworkFromLightningConfig(
    config.lightningNetwork
  )
  // A wallet refresh in flight (Orders mounting, a balance read) is awaited.
  const readiness = getNwcPaymentReadiness({
    snapshot: await session.settleForPayment(),
    walletNetwork: configuredNetwork,
    configuredNetwork,
  })
  if (!readiness.ready) {
    return {
      status: "failed",
      phase: "before_publish",
      reason: readiness.reason,
    }
  }

  try {
    const result = await session.payInvoice({
      invoice: input.invoice,
      amountMsats: input.amountMsats,
      timeoutMs: input.timeoutMs,
      appId: input.appId,
      metadata: input.metadata,
      beforeSend: input.beforeSend,
    })
    if (result.status === "paid") {
      return {
        status: "paid",
        preimage: result.preimage,
        paymentHash: result.paymentHash,
        feeMsats: result.feeMsats,
      }
    }
    return getNwcFailureResult(result, connection)
  } catch (error) {
    const diagnostic = classifyNwcPaymentError(error, connection)
    if (
      !isNwcWalletRefusalErrorCode(getNwcErrorCode(error)) &&
      !isNwcPrePublishDiagnosticCode(diagnostic.code)
    ) {
      return {
        status: "ambiguous",
        reason: diagnostic.detail,
        diagnostics: [diagnostic],
      }
    }
    return {
      status: "failed",
      phase: "before_publish",
      reason: diagnostic.detail,
      diagnostics: [diagnostic],
    }
  }
}

const nwcWalletProvider: RegisteredWalletProvider = {
  providerId: "nwc",
  payInvoice: payInvoiceWithNwcProvider,
}

export const marketWalletProviderRegistry = new WalletProviderRegistry([
  nwcWalletProvider,
])

export const marketWalletPaymentCoordinator = new WalletPaymentCoordinator(
  marketWalletProviderRegistry,
  { isTargetEligible: isPersistedMarketPaymentTargetEligible }
)

async function isPersistedMarketPaymentTargetEligible(
  target: WalletPaymentTarget
): Promise<boolean> {
  const network = getWalletNetworkFromLightningConfig(config.lightningNetwork)
  return (
    resolveWalletPaymentInstance(await getMarketWalletRegistry().list(), {
      walletId: target.walletId,
      providerId: target.providerId,
      network,
    }) !== null
  )
}
