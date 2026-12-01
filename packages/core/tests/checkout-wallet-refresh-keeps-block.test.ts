/**
 * Known issues batch 26 (Devin's review of #60): reading a blocked wallet
 * again lifted the block while the read ran. Checkout reads a saved wallet
 * again when its balance or budget is below the order total; the read marks
 * them "checking" and keeps the amounts last read, but the wallet's
 * constraint counted only amounts marked available, so for the length of the
 * read the wallet looked able to pay and Pay now was offered for it.
 *
 * The last amounts read now stand until a read replaces them: the block, and
 * its sentence beside the payment target, stay through a read and a failed
 * one, and go once a read shows enough.
 *
 * The real Connected Wallet session over a fake NWC client whose balance
 * reads the test answers; the checkout's real eligibility over it.
 */
import { afterEach, expect, it } from "bun:test"
import {
  DEFAULT_CHECKOUT_SHIPPING,
  deriveCheckoutEligibility,
  getCheckoutWalletState,
  getCheckoutZapVisibility,
  getKnownWalletPaymentConstraint,
  type CheckoutPaymentTarget,
} from "../src/internal"
import type { WalletDescriptor } from "../src/engine/wallet/index"
import {
  __buyerNwcSessionTestInternals as internals,
  closeBuyerNwcSession,
  getBuyerNwcSession,
} from "../src/wallets/nwc/buyer-nwc-session"

const WALLET = {
  id: "refresh-block-wallet",
  kind: "nwc",
  providerId: "nwc",
  label: "coinos",
  network: "mainnet",
  capabilities: ["pay_invoice"],
  status: "ready",
  defaultIntents: ["pay_invoice"],
  createdAt: 1,
  updatedAt: 1,
} as unknown as WalletDescriptor
const WALLET_TARGET: CheckoutPaymentTarget = {
  type: "wallet",
  walletId: WALLET.id,
  providerId: "nwc",
}
const ORDER_MSATS = 21_000

afterEach(() => {
  closeBuyerNwcSession(WALLET.id)
  internals.__setClientFactory(null)
})

/** A wallet whose balance reads wait for `answer`. */
function walletWithHeldReads() {
  const pending: Array<(balance: number | Error) => void> = []
  internals.__setClientFactory(
    () =>
      ({
        pool: { ensureRelay: async () => {} },
        getInfo: async () => ({
          methods: ["pay_invoice", "get_balance"],
          network: "mainnet",
        }),
        getBalance: () =>
          new Promise((resolve, reject) =>
            pending.push((balance) =>
              balance instanceof Error ? reject(balance) : resolve({ balance })
            )
          ),
        close() {},
      }) as never
  )
  const session = getBuyerNwcSession(WALLET.id)
  session.setConnection({
    walletPubkey: "f".repeat(64),
    secret: "1".repeat(64),
    relays: ["wss://relay.wallet.example"],
  })
  return {
    session,
    /** A balance read as checkout starts it: held until answered. */
    read() {
      const done = session.refreshBalance()
      return {
        answer: async (balance: number | Error) => {
          while (pending.length === 0) await Promise.resolve()
          pending.shift()!(balance)
          await done
        },
      }
    },
  }
}

/** The checkout over the session's snapshot: a 21 sat digital order. */
function checkout(session: ReturnType<typeof getBuyerNwcSession>) {
  const wallet = getCheckoutWalletState({
    wallet: WALLET,
    nwcSnapshot: session.getSnapshot(),
    configuredNetwork: "mainnet",
  })
  const walletPaymentConstraint = getKnownWalletPaymentConstraint({
    amountMsats: ORDER_MSATS,
    balance: wallet.balance,
    budget: wallet.budget,
    methods: wallet.info?.methods,
  })
  return deriveCheckoutEligibility({
    form: {
      shipping: DEFAULT_CHECKOUT_SHIPPING,
      note: "",
      isGuestCheckout: false,
      isShippingCheckout: false,
      isAllDigital: true,
      guestContactRequirements: { requirePhone: false },
    },
    checkoutItems: [],
    shippingOptionsIsFetching: false,
    physicalItemsMissingShippingZone: false,
    shippingOptionsAvailable: true,
    paymentPathEnabled: true,
    selectedWallet: WALLET,
    wallet,
    walletPaymentConstraint,
    wallets: { loading: false },
    selectedPaymentTarget: WALLET_TARGET,
    selectedPaymentTargetIsStale: false,
    weblnAvailable: false,
    selectedZapMode: "private_checkout",
    zapVisibility: getCheckoutZapVisibility("private_checkout"),
    lnurlPayAvailable: true,
    lnurlAllowsNostr: false,
    lnurlPayMetadata: {
      minSendable: 1_000,
      maxSendable: 1_000_000,
    } as never,
    publicZapPolicy: { publicZapsAllowed: true } as never,
    pricingPreview: { status: "ok", totalMsats: ORDER_MSATS } as never,
    pricingPreviewIsStale: false,
    merchantLud16: "merchant@wallet.example",
    merchantTrust: { profileEvidenceState: "available" },
    checkoutShippingCost: { status: "not_required" } as never,
    payNowOffered: true,
  })
}

it("known issues 26: a low balance keeps Pay now off while it is read again, and after a failed read; a read showing enough offers it (was: offered while the read ran)", async () => {
  const wallet = walletWithHeldReads()
  await wallet.session.warm()
  await wallet.read().answer(0)
  expect(checkout(wallet.session).fastEligible).toBe(false)
  expect(checkout(wallet.session).selectedWalletConstraint?.code).toBe(
    "insufficient_balance"
  )

  // Checkout reads the blocked wallet again (useBlockedWalletRefresh).
  const reading = wallet.read()
  expect(wallet.session.getSnapshot().balance.status).toBe("checking")
  const during = checkout(wallet.session)
  expect(during.fastEligible).toBe(false)
  expect(during.showFastCheckoutSurface).toBe(false)
  expect(during.selectedWalletConstraint).toMatchObject({
    code: "insufficient_balance",
    detail: "0 sats available for a 21 sats order.",
  })

  // The read fails: the balance last read still stands.
  await reading.answer(new Error("relay closed"))
  expect(wallet.session.getSnapshot().balance.status).toBe("error")
  expect(checkout(wallet.session).fastEligible).toBe(false)

  // The buyer topped up; the next read says so.
  await wallet.read().answer(50_000)
  const after = checkout(wallet.session)
  expect(after.selectedWalletConstraint).toBeNull()
  expect(after.fastEligible).toBe(true)
  expect(after.showFastCheckoutSurface).toBe(true)
})
