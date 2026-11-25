/**
 * Known issues batch 3: the seller app's NWC calls (wallet status, invoices
 * from a connected wallet, payment checks, tips) appended the transport's raw
 * text to "Failed to connect to NWC relay(s).", for example Firefox's "No
 * Promise in Promise.any was resolved". They now read "Couldn't reach this
 * wallet's relay. Try again in a moment.", as the shop's wallet does since
 * batch 2, and a tip still treats it as "no payment moved".
 *
 * A fake NWC client whose relays refuse at once; no relay is opened and no
 * timeout is waited for.
 */
import { afterEach, describe, expect, it } from "bun:test"
import { Nip47NetworkError } from "@getalby/sdk/nwc"
import {
  __nwcTestInternals,
  nwcGetInfo,
  nwcPayInvoice,
} from "../packages/core/src/wallets/nwc/nwc"
import { classifyMerchantTipPaymentError } from "../packages/core/src/engine/merchant/merchant-tip-payment"

const RELAY_DOWN = "Couldn't reach this wallet's relay. Try again in a moment."
const connection = {
  walletPubkey: "f".repeat(64),
  secret: "1".repeat(64),
  relays: ["wss://relay.wallet.example"],
}

function wallet(input: {
  ensureRelay: () => Promise<unknown>
  getInfo?: () => Promise<unknown>
}) {
  __nwcTestInternals.__setClientFactory(
    () =>
      ({
        pool: { ensureRelay: input.ensureRelay },
        getInfo: input.getInfo ?? (async () => ({ methods: ["make_invoice"] })),
        payInvoice: async () => ({ preimage: "ab".repeat(32) }),
        close() {},
      }) as never
  )
}

afterEach(() => {
  __nwcTestInternals.__setClientFactory(null)
})

describe("the seller's connected wallet when its relay cannot be reached", () => {
  it("says so plainly when every relay refuses", async () => {
    wallet({ ensureRelay: async () => Promise.reject(new Error("closed")) })
    await expect(nwcGetInfo(connection, 1_000, "merchant")).rejects.toThrow(
      new Error(RELAY_DOWN)
    )
  })

  it("never shows the browser's own Promise.any text", async () => {
    wallet({ ensureRelay: () => new Promise(() => {}) })
    const any = Promise.any
    // Firefox's rejection when no relay connects.
    Promise.any = (() =>
      Promise.reject(
        new AggregateError([], "No Promise in Promise.any was resolved")
      )) as typeof Promise.any
    try {
      await expect(nwcGetInfo(connection, 1_000, "merchant")).rejects.toThrow(
        new Error(RELAY_DOWN)
      )
    } finally {
      Promise.any = any
    }
  })

  it("a request the wallet's relay drops reads the same", async () => {
    wallet({
      ensureRelay: async () => undefined,
      getInfo: async () => {
        throw new Nip47NetworkError("relay connection lost", "OTHER")
      },
    })
    await expect(nwcGetInfo(connection, 1_000, "merchant")).rejects.toThrow(
      new Error(RELAY_DOWN)
    )
  })

  it("a tip is still told no payment moved, so it offers another wallet", async () => {
    wallet({ ensureRelay: async () => Promise.reject(new Error("closed")) })
    const error = await nwcPayInvoice(
      connection,
      { invoice: "lnbc1fixture" },
      1_000,
      "merchant"
    ).catch((caught: unknown) => caught)
    expect(error).toEqual(new Error(RELAY_DOWN))
    expect(classifyMerchantTipPaymentError(error, connection)).toEqual({
      status: "manual",
      reason: "This app could not reach the wallet relay before payment moved.",
    })
  })
})
