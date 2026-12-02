/**
 * Owner decision D3 (2026-12-02): when a Connected Wallet answers a payment
 * with an error code the app does not map, the payment stays "unclear", and
 * the unclear screen now shows the wallet's own code (and its message when
 * short and safe), so the next paid run can capture the real empty-wallet
 * code. How a code is classified does not change.
 *
 * The real Connected Wallet session, market NWC provider, payment rail,
 * payment service and lifecycle repository run over a fake NWC client and
 * in-memory IndexedDB; the buyer's order view and the shop's wording read
 * the saved order. No relay is opened.
 */
import { afterEach, describe, expect, it } from "bun:test"
import { Nip47WalletError } from "@getalby/sdk/nwc"
import { config } from "../packages/core/src/config"
import {
  buildOrderViewModel,
  payCheckoutInvoice,
  runOrderPayment,
} from "../packages/core/src/internal"
import { getWalletNetworkFromLightningConfig } from "../packages/core/src/engine/wallet/index"
import {
  WalletPaymentCoordinator,
  marketWalletProviderRegistry,
} from "../packages/core/src/engine/wallet/wallet-payment-coordinator"
import {
  __buyerNwcSessionTestInternals as internals,
  closeBuyerNwcSession,
  getBuyerNwcSession,
} from "../packages/core/src/wallets/nwc/buyer-nwc-session"
import { describeUnclearWalletAnswer } from "../templates/shop/src/lib/order-view"
import {
  fixture,
  installOrderPaymentTestDb,
} from "./support/order-payment-fixture"

installOrderPaymentTestDb()

/** The payment fixture's saved wallet. */
const WALLET_ID = "wallet-1"

/** A Connected Wallet that answers pay_invoice with `error`. */
async function walletAnswering(error: Error) {
  const paid: string[] = []
  internals.__setClientFactory(
    () =>
      ({
        getInfo: async () => ({
          methods: ["pay_invoice"],
          network: getWalletNetworkFromLightningConfig(config.lightningNetwork),
        }),
        payInvoice: async (request: { invoice: string }) => {
          paid.push(request.invoice)
          throw error
        },
        close() {},
      }) as never
  )
  const session = getBuyerNwcSession(WALLET_ID)
  session.setConnection({
    walletPubkey: "f".repeat(64),
    secret: "1".repeat(64),
    relays: ["wss://relay.wallet.example"],
  })
  await session.ensureWarm(30_000)
  return paid
}

/** Pay the fixture order through the real rail and the market NWC provider. */
async function payOrder() {
  const f = await fixture()
  f.dependencies.payCheckoutInvoice = (params) =>
    payCheckoutInvoice(params, {
      walletPaymentCoordinator: new WalletPaymentCoordinator(
        marketWalletProviderRegistry
      ),
      hasWebLN: () => false,
      weblnSendPayment: async () => {
        throw new Error("Unexpected WebLN payment")
      },
    })
  await runOrderPayment(f.context, f.dependencies)
  const lifecycle = await f.saved()
  const vm = buildOrderViewModel({
    orderId: f.context.orderId,
    merchantPubkey: f.context.merchantPubkey,
    lifecycle,
  })
  return { lifecycle, vm }
}

afterEach(() => {
  closeBuyerNwcSession(WALLET_ID)
  internals.__setClientFactory(null)
})

describe("an unclear payment shows the wallet's own error code", () => {
  it("an unknown NWC code: still unclear, and the code and short message are on the order view and in the wording", async () => {
    const paid = await walletAnswering(
      new Nip47WalletError("Not enough sats", "WALLET_EMPTY")
    )
    const { lifecycle, vm } = await payOrder()

    expect(paid).toHaveLength(1)
    // Classified as before: unclear, not refused.
    expect(lifecycle?.paymentStatus).toBe("ambiguous")
    expect(vm.paymentStatus).toBe("ambiguous")
    expect(vm.unclearWalletAnswer).toEqual({
      code: "WALLET_EMPTY",
      message: "Not enough sats",
    })
    expect(describeUnclearWalletAnswer(vm)).toBe(
      'Your wallet answered with code WALLET_EMPTY: "Not enough sats".'
    )
  })

  it("a long message, or one carrying an invoice or a secret, is not shown; the code still is", async () => {
    for (const message of [
      "no route ".repeat(14),
      `Cannot pay ${"lnbc1000n1p" + "q".repeat(60)}`,
      `secret ${"ab".repeat(32)}`,
    ]) {
      await walletAnswering(new Nip47WalletError(message, "OTHER_ERROR"))
      const { vm } = await payOrder()
      expect(vm.paymentStatus).toBe("ambiguous")
      expect(vm.unclearWalletAnswer).toEqual({
        code: "OTHER_ERROR",
        message: null,
      })
      expect(describeUnclearWalletAnswer(vm)).toBe(
        "Your wallet answered with code OTHER_ERROR."
      )
      closeBuyerNwcSession(WALLET_ID)
    }
  })

  it("a code NIP-47 documents as a refusal is still a refusal, and an unclear payment without a wallet code shows none", async () => {
    await walletAnswering(
      new Nip47WalletError("Insufficient balance", "INSUFFICIENT_BALANCE")
    )
    const refused = await payOrder()
    expect(refused.lifecycle?.paymentStatus).toBe("failed")
    expect(refused.vm.unclearWalletAnswer).toBeUndefined()
    closeBuyerNwcSession(WALLET_ID)

    await walletAnswering(new Error("socket closed"))
    const unclear = await payOrder()
    expect(unclear.vm.paymentStatus).toBe("ambiguous")
    expect(unclear.vm.unclearWalletAnswer).toBeUndefined()
    expect(describeUnclearWalletAnswer(unclear.vm)).toBeNull()
  })
})
