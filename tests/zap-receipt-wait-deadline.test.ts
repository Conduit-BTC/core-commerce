/**
 * Known issues batch 13 (item 1): `waitForZapReceipt` checked its timeout
 * only between relay reads, and each read could take its own connect and
 * fetch limits (1.5 s + 2 s, more with over 8 relays), so the wait ran up to
 * about 3.5 s past its timeout; a timeout of 0 still did one read. Every read
 * and pause is now cut at the deadline, keeping the receipts the relays that
 * answered sent, and a timeout of 0 reads nothing. The order payment service
 * used the timeout of 0 for its last look after the observation deadline; it
 * now gives that look one full read (3.5 s) explicitly.
 *
 * Known issues batch 23 (Devin's review of batch 13): a receipt a relay sent
 * before the deadline was dropped when that relay had not ended its answer
 * (no EOSE) by then: the cut read discarded what it had buffered. A receipt
 * is now checked as soon as a relay sends it, and ends the wait.
 *
 * Simulated relays (a stub WebSocket); nothing leaves the process.
 */
import { afterEach, beforeEach, expect, test } from "bun:test"
import { finalizeEvent, getPublicKey } from "nostr-tools"
import {
  __resetRelayHealth,
  closePublicRelayConnections,
  type PublicRelayReadSocket,
} from "../packages/core/src/internal"
import { waitForZapReceipt } from "../packages/core/src/engine/wallet/lightning-network"
import { observeOrderPublicZapReceipt } from "../packages/core/src/engine/shop/order-payment-service"
import type { OrderLifecycle } from "../packages/core/src/protocol/checkout/model"
import { makeBoundBolt11Fixture } from "./support/bolt11-fixture"

const answeringRelay = "wss://answers.zap-deadline-fixture.net"
const silentRelay = "wss://silent.zap-deadline-fixture.net"
/** Sends the receipt, then never ends its answer. */
const unendingRelay = "wss://unending.zap-deadline-fixture.net"
const buyerKey = new Uint8Array(32).fill(3)
const lnurlKey = new Uint8Array(32).fill(4)
const recipientPubkey = getPublicKey(new Uint8Array(32).fill(5))
const lnurlNostrPubkey = getPublicKey(lnurlKey)
const expectedLnurl = "lnurl1zapdeadlinefixture"
const expectedAmountMsats = 50_000 // lnbc500n
const requestCreatedAt = Math.floor(Date.now() / 1_000) - 30

const zapRequest = finalizeEvent(
  {
    kind: 9734,
    created_at: requestCreatedAt,
    content: "",
    tags: [
      ["p", recipientPubkey],
      ["amount", String(expectedAmountMsats)],
      ["lnurl", expectedLnurl],
      ["relays", answeringRelay],
    ],
  },
  buyerKey
)
const description = JSON.stringify(zapRequest)
const invoice = makeBoundBolt11Fixture(description)
const receipt = finalizeEvent(
  {
    kind: 9735,
    created_at: requestCreatedAt + 10,
    content: "",
    tags: [
      ["p", recipientPubkey],
      ["bolt11", invoice],
      ["description", description],
    ],
  },
  lnurlKey
)

const originalWebSocket = globalThis.WebSocket
const socketsOpened: string[] = []

class FixtureSocket implements PublicRelayReadSocket {
  readyState = 0
  onopen: PublicRelayReadSocket["onopen"] = null
  onmessage: PublicRelayReadSocket["onmessage"] = null
  onerror: PublicRelayReadSocket["onerror"] = null
  onclose: PublicRelayReadSocket["onclose"] = null
  constructor(readonly url: string) {
    socketsOpened.push(url)
    queueMicrotask(() => {
      if (this.readyState !== 0) return
      this.readyState = 1
      this.onopen?.(new Event("open"))
    })
  }
  send(payload: string) {
    const [type, subscription] = JSON.parse(payload)
    // The silent relay accepts the subscription and never answers.
    if (type !== "REQ" || this.url === silentRelay) return
    queueMicrotask(() => {
      for (const frame of [
        ["EVENT", subscription, receipt],
        ...(this.url === answeringRelay ? [["EOSE", subscription]] : []),
      ])
        this.onmessage?.(
          new MessageEvent("message", { data: JSON.stringify(frame) })
        )
    })
  }
  close() {
    if (this.readyState === 3) return
    this.readyState = 3
    this.onclose?.(new Event("close"))
  }
}

const waitInput = {
  zapRequestId: zapRequest.id,
  requestCreatedAt,
  recipientPubkey,
  expectedAmountMsats,
  expectedLnurl,
  expectedInvoice: invoice,
  lnurlNostrPubkey,
}

beforeEach(() => {
  socketsOpened.length = 0
  globalThis.WebSocket = FixtureSocket as unknown as typeof WebSocket
})

afterEach(() => {
  closePublicRelayConnections()
  __resetRelayHealth()
  globalThis.WebSocket = originalWebSocket
})

test("the wait ends at its deadline and keeps a receipt a relay already sent", async () => {
  const startedAt = Date.now()
  const found = await waitForZapReceipt({
    ...waitInput,
    relayUrls: [answeringRelay, silentRelay],
    timeoutMs: 400,
  })
  const elapsedMs = Date.now() - startedAt

  expect(found?.id).toBe(receipt.id)
  // Before: the silent relay held the read to its 2 s fetch limit.
  expect(elapsedMs).toBeLessThan(1_200)
})

test("known issues 23: a receipt a relay sent before the deadline counts though that relay never ended its answer (was: dropped at the deadline)", async () => {
  const startedAt = Date.now()
  const found = await waitForZapReceipt({
    ...waitInput,
    relayUrls: [unendingRelay],
    timeoutMs: 400,
  })

  expect(found?.id).toBe(receipt.id)
  expect(Date.now() - startedAt).toBeLessThan(1_000)
})

test("a silent relay does not hold the wait past its deadline", async () => {
  const startedAt = Date.now()
  const found = await waitForZapReceipt({
    ...waitInput,
    relayUrls: [silentRelay],
    timeoutMs: 300,
  })

  expect(found).toBeNull()
  expect(Date.now() - startedAt).toBeLessThan(1_000)
})

test("a timeout of 0 reads nothing", async () => {
  const found = await waitForZapReceipt({
    ...waitInput,
    relayUrls: [answeringRelay],
    timeoutMs: 0,
  })

  expect(found).toBeNull()
  expect(socketsOpened).toEqual([])
})

test("the last look after the observation deadline still gets a full read", async () => {
  const lifecycle = {
    orderId: "zap-deadline-order",
    buyerPubkey: getPublicKey(buyerKey),
    merchantPubkey: recipientPubkey,
    buyerIdentityKind: "account",
    publicZapSigner: "shopper",
    totalMsats: expectedAmountMsats,
    invoice,
    zapRequestId: zapRequest.id,
    zapRequestCreatedAt: requestCreatedAt,
    zapLnurl: expectedLnurl,
    zapReceiptPubkey: lnurlNostrPubkey,
    zapReceiptRelayUrls: [answeringRelay],
    zapReceiptObservationDeadline: Date.now() - 1_000,
    zapReceiptStatus: "waiting",
    proofDeliveryStatus: "not_started",
  } as unknown as OrderLifecycle
  const budgets: number[] = []
  let timeoutRecorded = false

  await observeOrderPublicZapReceipt(lifecycle.orderId, undefined, {
    getOrderLifecycle: async () => lifecycle,
    waitForZapReceipt: async (input) => {
      budgets.push(input.timeoutMs ?? -1)
      return null
    },
    recordOrderPaymentReceiptTimeout: async () => {
      timeoutRecorded = true
      return { lifecycle } as never
    },
  })

  expect(budgets).toEqual([3_500])
  expect(timeoutRecorded).toBe(true)
})
