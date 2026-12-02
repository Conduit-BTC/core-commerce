/**
 * An in-process stand-in for the relay network, installed as the global
 * `WebSocket`. Every socket the core opens, the exact writer's and the
 * reader's, talks NIP-01 to this one in-memory network: REQ answers with the
 * stored events that match and EOSE, EVENT stores the event and answers OK.
 * Nothing leaves the process. Each write is recorded with the relay URL it
 * was sent to, and a relay can be set to refuse writes (OK false), so the
 * test sees what the real publish code chose and how it took a refusal.
 */
import { matchFilter, type Filter } from "nostr-tools"
import type { SignedPublicNostrEvent } from "../../packages/core/src/internal"

export type RelayWrite = { relayUrl: string; event: SignedPublicNostrEvent }

export interface InProcessRelayNetwork {
  /** Every event a relay accepted, readable from any relay URL. */
  readonly events: SignedPublicNostrEvent[]
  /** Every EVENT frame received, with the relay it was sent to, in order. */
  readonly writes: RelayWrite[]
  /** Every relay URL a socket was opened to, in order. */
  readonly opened: string[]
  /** Store an event as if it were already on the relays. */
  seed(event: SignedPublicNostrEvent): void
  /** Answer writes to `relayUrl` with OK false and this NIP-01 reason. */
  refuse(relayUrl: string, reason: string): void
  /** Put the global WebSocket back. */
  uninstall(): void
}

function normalize(url: string): string {
  return url.replace(/\/+$/, "").toLowerCase()
}

export function installInProcessRelayNetwork(): InProcessRelayNetwork {
  const original = globalThis.WebSocket
  const refusals = new Map<string, string>()
  const network: InProcessRelayNetwork = {
    events: [],
    writes: [],
    opened: [],
    seed(event) {
      network.events.push(event)
    },
    refuse(relayUrl, reason) {
      refusals.set(normalize(relayUrl), reason)
    },
    uninstall() {
      globalThis.WebSocket = original
    },
  }

  class InProcessRelaySocket {
    static readonly CONNECTING = 0
    static readonly OPEN = 1
    static readonly CLOSING = 2
    static readonly CLOSED = 3
    readyState = 0
    onopen: ((event: Event) => void) | null = null
    onmessage: ((event: MessageEvent<string>) => void) | null = null
    onerror: ((event: Event) => void) | null = null
    onclose: ((event: Event) => void) | null = null

    constructor(readonly url: string) {
      network.opened.push(url)
      queueMicrotask(() => {
        if (this.readyState !== 0) return
        this.readyState = 1
        this.onopen?.(new Event("open"))
      })
    }

    private reply(frame: unknown[]) {
      queueMicrotask(() => {
        if (this.readyState !== 1) return
        this.onmessage?.({
          data: JSON.stringify(frame),
        } as MessageEvent<string>)
      })
    }

    send(payload: string) {
      const [type, ...rest] = JSON.parse(payload) as [string, ...unknown[]]
      if (type === "EVENT") {
        const event = rest[0] as SignedPublicNostrEvent
        network.writes.push({ relayUrl: this.url, event })
        const refusal = refusals.get(normalize(this.url))
        if (refusal) {
          this.reply(["OK", event.id, false, refusal])
          return
        }
        if (!network.events.some((stored) => stored.id === event.id))
          network.events.push(event)
        this.reply(["OK", event.id, true, ""])
        return
      }
      if (type === "REQ") {
        const [subscription, ...filters] = rest as [string, ...Filter[]]
        for (const event of network.events)
          if (filters.some((filter) => matchFilter(filter, event as never)))
            this.reply(["EVENT", subscription, event])
        this.reply(["EOSE", subscription])
      }
    }

    close() {
      if (this.readyState >= 2) return
      this.readyState = 3
      queueMicrotask(() => this.onclose?.(new Event("close")))
    }

    addEventListener() {}
    removeEventListener() {}
  }

  globalThis.WebSocket = InProcessRelaySocket as unknown as typeof WebSocket
  return network
}
