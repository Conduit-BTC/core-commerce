/**
 * Owner ruling 2026-11-24: a saved-wallet payment waits for a wallet refresh
 * in flight instead of failing. Seen live with coinos: pay now opened Orders,
 * whose wallet hook re-warmed a session last warmed over 30 s earlier, and
 * the payment read "warming" as "not currently reachable"; a retry paid.
 *
 * The real Connected Wallet session and the market NWC provider run over a
 * fake NWC client: get_info answers when the scenario says, pay_invoice
 * records the invoice and pays. No relay is opened.
 */
import { afterEach, describe, expect, it, setSystemTime } from "bun:test"
import { config } from "../packages/core/src/config"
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

const WALLET_ID = "warming-wallet"
const INVOICE = "lnbc1warming"
const PREIMAGE = "ab".repeat(32)
const INFO = {
  methods: ["pay_invoice", "get_balance"],
  network: getWalletNetworkFromLightningConfig(config.lightningNetwork),
}
const NOT_REACHABLE =
  "The Connected Wallet is not currently reachable. Reconnect it before paying."

type Reply = { resolve(value: unknown): void; reject(error: Error): void }
type Wallet = ReturnType<typeof fakeWallet>["wallet"]

/** A Connected Wallet whose get_info replies wait for the scenario. */
function fakeWallet() {
  const wallet = { infoRequests: [] as Reply[], paid: [] as string[] }
  internals.__setClientFactory(
    () =>
      ({
        getInfo: () =>
          new Promise((resolve, reject) =>
            wallet.infoRequests.push({ resolve, reject })
          ),
        getBalance: async () => ({ balance: 1_000_000 }),
        payInvoice: async (request: { invoice: string }) => {
          wallet.paid.push(request.invoice)
          return { preimage: PREIMAGE }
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
  return { wallet, session }
}

/** Answer get_info request number `index` once the session has sent it. */
async function answer(wallet: Wallet, index: number, reply: "info" | "fails") {
  for (let tries = 0; !wallet.infoRequests[index]; tries++) {
    if (tries > 100) throw new Error(`get_info ${index} was never sent`)
    await settle()
  }
  if (reply === "info") wallet.infoRequests[index]!.resolve(INFO)
  else wallet.infoRequests[index]!.reject(new Error("relay closed"))
}

/** The wallet was opened once; the clock is past the hook's 30 s reuse. */
async function openedLongAgo(
  wallet: Wallet,
  session: ReturnType<typeof fakeWallet>["session"],
  firstWarm: "info" | "fails" = "info"
) {
  const opened = session.ensureWarm(30_000)
  await answer(wallet, 0, firstWarm)
  await opened
  setSystemTime(new Date(Date.now() + 31_000))
}

/** Pay through the market's NWC provider, as checkout's payment service does. */
function pay() {
  return new WalletPaymentCoordinator(marketWalletProviderRegistry).payInvoice(
    { walletId: WALLET_ID, providerId: "nwc" },
    {
      invoice: INVOICE,
      amountMsats: 100_000,
      idempotencyKey: "attempt-1",
      timeoutMs: 60_000,
      appId: "market",
    }
  )
}

function settle() {
  return new Promise((resolve) => setTimeout(resolve, 5))
}

afterEach(() => {
  setSystemTime()
  closeBuyerNwcSession(WALLET_ID)
  internals.__setClientFactory(null)
  internals.__setPaymentWarmWaitMs(null)
})

describe("a saved-wallet payment while the wallet refreshes", () => {
  it("waits for the refresh in flight, then pays once", async () => {
    const { wallet, session } = fakeWallet()
    await openedLongAgo(wallet, session)
    // Orders mounts its wallet hook as the payment starts.
    void session.ensureWarm(30_000)
    expect(session.getSnapshot().status).toBe("warming")

    const payment = pay()
    await settle()
    expect(wallet.paid).toEqual([])
    await answer(wallet, 1, "info")

    expect(await payment).toEqual({
      status: "paid",
      preimage: PREIMAGE,
      paymentHash: undefined,
      feeMsats: undefined,
    })
    expect(wallet.paid).toEqual([INVOICE])
    expect(wallet.infoRequests).toHaveLength(2)
  })

  it("a wallet an earlier refresh left unreachable gets one fresh refresh, then pays once", async () => {
    const { wallet, session } = fakeWallet()
    await openedLongAgo(wallet, session)
    const refresh = session.ensureWarm(30_000)
    await answer(wallet, 1, "fails")
    await refresh
    expect(session.getSnapshot().status).toBe("unreachable")

    const payment = pay()
    await answer(wallet, 2, "info")

    expect((await payment).status).toBe("paid")
    expect(wallet.paid).toEqual([INVOICE])
  })

  it("when the refresh in flight fails, the payment fails before publish and the wallet is not asked to pay", async () => {
    const { wallet, session } = fakeWallet()
    await openedLongAgo(wallet, session)
    void session.ensureWarm(30_000)

    const payment = pay()
    await settle()
    await answer(wallet, 1, "fails")

    expect(await payment).toEqual({
      status: "failed",
      phase: "before_publish",
      reason: NOT_REACHABLE,
    })
    expect(wallet.paid).toEqual([])
    // No second refresh after the one the payment waited for.
    expect(wallet.infoRequests).toHaveLength(2)
  })

  it("when the wallet never answers, the bounded wait ends and the payment fails before publish", async () => {
    internals.__setPaymentWarmWaitMs(50)
    const { wallet, session } = fakeWallet()
    await openedLongAgo(wallet, session)
    void session.ensureWarm(30_000)

    expect(await pay()).toEqual({
      status: "failed",
      phase: "before_publish",
      reason: NOT_REACHABLE,
    })
    expect(wallet.paid).toEqual([])
    expect(session.getSnapshot().status).toBe("warming")
    await answer(wallet, 1, "info")
  })

  it("a wallet that never answered at all gets one fresh refresh and still fails when that fails", async () => {
    const { wallet, session } = fakeWallet()
    await openedLongAgo(wallet, session, "fails")

    const payment = pay()
    await answer(wallet, 1, "fails")

    expect((await payment).status).toBe("failed")
    expect(wallet.paid).toEqual([])
    expect(wallet.infoRequests).toHaveLength(2)
  })
})
