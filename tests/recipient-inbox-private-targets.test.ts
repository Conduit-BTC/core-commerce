import { afterEach, describe, expect, it } from "bun:test"
import { finalizeEvent, getPublicKey } from "nostr-tools"
import {
  applyE2eRelayIsolation,
  config,
  configure,
} from "../packages/core/src/config"
import {
  __resetInboxDeclarationCache,
  __resetRelayPublishTestOverrides,
  __setRelayPublishTestOverrides,
  admitPublicEvent,
  configuredRelayTargets,
  createInMemoryInboxDeclarationEvidenceRepository,
  mergeInboxDeclarationEvidence,
  publishPrivateDeliveryLeg,
} from "../packages/core/src/internal"
import { __resetRelayHealth } from "../packages/core/src/platform-web/relay/relay-health"
import {
  mergeRelayTargets,
  relayTargetsFromUrls,
} from "../packages/core/src/protocol/network/relay-authority"

// A recipient's kind-10050 inbox list is written by somebody else. Sending to
// it must not open sockets to private, loopback or plain ws:// addresses. No
// real socket is opened here: the exact relay writer is replaced and records
// each URL it would have connected to.

const original = { ...config }
const recipientKey = new Uint8Array(32).fill(41)
const senderKey = new Uint8Array(32).fill(42)
const recipient = getPublicKey(recipientKey)
const sender = getPublicKey(senderKey)

const publicInbox = "wss://inbox.recipient-fixture.net"
const foreignUnsafe = [
  "ws://inbox.recipient-fixture.net",
  "ws://127.0.0.1:4848",
  "wss://127.0.0.1:8443",
  "wss://localhost:7777",
  "wss://192.168.1.20",
  "wss://10.1.2.3",
  "wss://169.254.10.10",
  "wss://[::1]:7447",
  "wss://printer.local",
]
const configuredPrivate = "wss://relay.home.lan"
const e2eRelay = "ws://127.0.0.1:7777"

async function recipientInbox(relayUrls: readonly string[]) {
  const wire = finalizeEvent(
    {
      kind: 10050,
      content: "",
      created_at: 1_000,
      tags: relayUrls.map((url) => ["relay", url]),
    },
    recipientKey
  )
  const admission = await admitPublicEvent(wire)
  if (admission.status !== "verified") throw new Error("fixture admission")
  const repository = createInMemoryInboxDeclarationEvidenceRepository(
    [],
    () => 2_000
  )
  await mergeInboxDeclarationEvidence(
    {
      pubkey: recipient,
      signedEvent: admission.event,
      sourceRelayUrls: [publicInbox],
      observedAt: 2_000,
      cachedAt: 2_000,
    },
    repository
  )
  return repository
}

function giftWrap() {
  return finalizeEvent(
    {
      kind: 1059,
      content: "sealed",
      created_at: 1_500,
      tags: [["p", recipient]],
    },
    new Uint8Array(32).fill(43)
  )
}

function recordSockets(): string[] {
  const opened: string[] = []
  __setRelayPublishTestOverrides({
    publishSignedEventFrameToRelay: async ({ relayUrl }) => {
      opened.push(relayUrl)
      return "acked"
    },
  })
  return opened
}

async function sendToInbox(input: {
  inbox: readonly string[]
  configured?: readonly string[]
  accountPubkey: string | null
}) {
  const repository = await recipientInbox(input.inbox)
  const relayUrls = [...input.inbox, ...(input.configured ?? [])]
  await publishPrivateDeliveryLeg({
    senderPubkey: sender,
    accountPubkey: input.accountPubkey,
    authenticatedPubkey: input.accountPubkey,
    accountNetworkLocalStateRepository: { get: async () => undefined },
    inboxDeclarationEvidenceRepository: repository,
    requireAck: false,
    leg: {
      recipientPubkey: recipient,
      event: giftWrap(),
      relayUrls,
      ownerSelectedRelayUrls: [],
      compatibility: false,
      relayTargets: mergeRelayTargets(
        relayTargetsFromUrls(input.inbox, {
          kind: "recipient_nip17",
          operation: "write",
          recipientPubkey: recipient,
        }),
        configuredRelayTargets(
          { kind: "app", operation: "write", bucket: "recipient_fallback" },
          input.configured ?? []
        )
      ),
      acknowledged: [],
      failed: [],
    },
  })
}

afterEach(() => {
  configure(original)
  __resetRelayPublishTestOverrides()
  __resetInboxDeclarationCache()
  __resetRelayHealth()
})

describe("a recipient's inbox list cannot point the sender at private addresses", () => {
  for (const [label, accountPubkey] of [
    ["guest sender", null],
    ["signed-in sender", sender],
  ] as const) {
    it(`${label}: skips loopback, private, .local and ws:// entries; keeps public and configured relays`, async () => {
      configure({
        ...original,
        commerceDmFallbackRelayUrls: [
          configuredPrivate,
          ...original.commerceDmFallbackRelayUrls,
        ],
      })
      const opened = recordSockets()
      await sendToInbox({
        inbox: [...foreignUnsafe, publicInbox],
        configured: [configuredPrivate],
        accountPubkey,
      })
      expect(opened.sort()).toEqual([configuredPrivate, publicInbox].sort())
    })
  }

  it("mock mode: the E2E loopback relay listed in an inbox is still used", async () => {
    configure(applyE2eRelayIsolation(original, [e2eRelay]))
    const opened = recordSockets()
    await sendToInbox({ inbox: [e2eRelay], accountPubkey: null })
    expect(opened).toEqual([e2eRelay])
  })
})
