/**
 * Known issues batch 2, from the 2026-11-24 real-payment run: a Connected
 * Wallet whose NWC relay dropped showed the browser's raw Promise.any text
 * ("No Promise in Promise.any was resolved") and stayed "Unavailable" until
 * the page was reloaded; the buyer app asked the wallet for its balance and
 * budget again on every visit to cart, checkout or orders.
 *
 * The real Connected Wallet session runs over a fake NWC client whose relay
 * is up or down as the scenario says and which counts the wallet requests.
 * No relay is opened.
 */
import { afterEach, describe, expect, it, setSystemTime } from "bun:test"
import {
  __buyerNwcSessionTestInternals as internals,
  closeBuyerNwcSession,
  getBuyerNwcSession,
} from "../packages/core/src/wallets/nwc/buyer-nwc-session"

const WALLET_ID = "session-wallet"
const PREIMAGE = "ab".repeat(32)
const RELAY_DOWN = "Couldn't reach this wallet's relay. Trying again."
/** What the wallet hook passes on a route mount. */
const MOUNT_MAX_AGE_MS = 30_000

/** A Connected Wallet whose relay the scenario turns on and off. */
function fakeWallet() {
  const wallet = { relayUp: true, requests: [] as string[] }
  internals.__setClientFactory(
    () =>
      ({
        pool: {
          ensureRelay: async () => {
            if (!wallet.relayUp) throw new Error("relay closed")
          },
        },
        getInfo: async () => {
          wallet.requests.push("get_info")
          return { methods: ["pay_invoice", "get_balance", "get_budget"] }
        },
        getBalance: async () => {
          wallet.requests.push("get_balance")
          return { balance: 1_000_000 }
        },
        getBudget: async () => {
          wallet.requests.push("get_budget")
          return { used_budget: 0, total_budget: 5_000_000 }
        },
        payInvoice: async () => {
          wallet.requests.push("pay_invoice")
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

/** What the wallet hook does when cart, checkout or orders mounts. */
async function visit(session: ReturnType<typeof fakeWallet>["session"]) {
  const snapshot = await session.ensureWarm(MOUNT_MAX_AGE_MS)
  if (snapshot.info) await session.refreshBalanceIfStale(MOUNT_MAX_AGE_MS)
}

function settle(ms = 5) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

afterEach(() => {
  setSystemTime()
  closeBuyerNwcSession(WALLET_ID)
  internals.__setClientFactory(null)
  internals.__setRewarmDelayMs(null)
})

describe("a wallet whose relay cannot be reached", () => {
  it("says so in words, not the browser's Promise.any text", async () => {
    const { wallet, session } = fakeWallet()
    wallet.relayUp = false
    await session.ensureWarm(MOUNT_MAX_AGE_MS)
    expect(session.getSnapshot()).toMatchObject({
      status: "unreachable",
      error: RELAY_DOWN,
    })
    expect(wallet.requests).toEqual([])
  })

  it("is tried again while a screen shows it, and reads ready once the relay is back", async () => {
    internals.__setRewarmDelayMs(20)
    const { wallet, session } = fakeWallet()
    const seen: string[] = []
    const unsubscribe = session.subscribe((snapshot) =>
      seen.push(snapshot.status)
    )
    wallet.relayUp = false
    await session.ensureWarm(MOUNT_MAX_AGE_MS)
    expect(session.getSnapshot().status).toBe("unreachable")

    wallet.relayUp = true
    await settle(60)
    expect(session.getSnapshot()).toMatchObject({
      status: "reachable",
      error: null,
    })
    expect(seen).toContain("warming")
    unsubscribe()
  })

  it("known issues 23: once it answers again, its balance and budget are read as after a mount (was: left unchecked, so checkout had nothing to compare with the order total)", async () => {
    internals.__setRewarmDelayMs(20)
    const { wallet, session } = fakeWallet()
    const unsubscribe = session.subscribe(() => {})
    wallet.relayUp = false
    await visit(session)
    expect(session.getSnapshot().balance.status).toBe("unchecked")

    wallet.relayUp = true
    await settle(60)
    expect(session.getSnapshot()).toMatchObject({
      status: "reachable",
      balance: { status: "available", balanceMsats: 1_000_000 },
      budget: { status: "available", remainingMsats: 5_000_000 },
    })
    unsubscribe()
  })

  it("is not tried again once no screen shows it", async () => {
    internals.__setRewarmDelayMs(20)
    const { wallet, session } = fakeWallet()
    wallet.relayUp = false
    await session.ensureWarm(MOUNT_MAX_AGE_MS)
    wallet.relayUp = true
    await settle(60)
    expect(session.getSnapshot().status).toBe("unreachable")
    expect(wallet.requests).toEqual([])
  })
})

describe("visits to cart, checkout and orders", () => {
  it("a second visit within 30 s asks the wallet nothing; a later one reads it again", async () => {
    const { wallet, session } = fakeWallet()
    await visit(session)
    expect(wallet.requests.sort()).toEqual([
      "get_balance",
      "get_budget",
      "get_info",
    ])

    wallet.requests = []
    await visit(session)
    await visit(session)
    expect(wallet.requests).toEqual([])

    setSystemTime(new Date(Date.now() + 31_000))
    await visit(session)
    expect(wallet.requests.sort()).toEqual([
      "get_balance",
      "get_budget",
      "get_info",
    ])
  })

  it("after a payment the next visit reads the balance again", async () => {
    const { wallet, session } = fakeWallet()
    await visit(session)
    await session.payInvoice({
      invoice: "lnbc1session",
      timeoutMs: 60_000,
      appId: "market",
    })
    wallet.requests = []
    await visit(session)
    expect(wallet.requests.sort()).toEqual(["get_balance", "get_budget"])
  })

  it("an explicit refresh always asks the wallet", async () => {
    const { wallet, session } = fakeWallet()
    await visit(session)
    wallet.requests = []
    await session.refreshBalance()
    expect(wallet.requests.sort()).toEqual(["get_balance", "get_budget"])
  })
})
