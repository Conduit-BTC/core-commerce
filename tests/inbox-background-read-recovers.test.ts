/**
 * Known issues batch 4 (item 1): one failed background inbox read kept "Some
 * recent order updates may be missing" up until the user pressed Retry. The
 * inbox hook's background reads (every 30 s, on focus, on reconnect) only
 * reported failures, so a later read that worked never cleared the failure.
 *
 * Now a background read that completes reports it and the hook clears the
 * failure; a partial or failed read keeps it. A fake inbox stands in for the
 * relay reads, with a minimal window for the wake-up events.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import type {
  CommerceInbox,
  CommerceInboxSnapshot,
} from "../packages/core/src/engine/messaging/commerce-inbox"
import { observeInbox } from "../packages/core/src/react/useCommerceInbox"

type Read = "fails" | CommerceInboxSnapshot["diagnostics"]["coverage"]
const globals = globalThis as Record<string, unknown>
const listeners = new Map<string, () => void>()
let stop = () => {}

beforeEach(() => {
  globals.window = {
    addEventListener: (type: string, listener: () => void) =>
      listeners.set(type, listener),
    removeEventListener: (type: string) => listeners.delete(type),
  }
  globals.document = { visibilityState: "visible" }
})

afterEach(() => {
  stop()
  listeners.clear()
  delete globals.window
  delete globals.document
})

/** An inbox whose relay reads go as listed, one per wake-up. */
function inboxReading(reads: Read[]): CommerceInbox {
  const snapshot = (coverage: Exclude<Read, "fails">) =>
    ({ diagnostics: { coverage }, pending: false }) as CommerceInboxSnapshot
  return {
    initialize: async () => {},
    getSnapshot: () => snapshot("unavailable"),
    subscribe: () => () => {},
    syncRecent: async () => {
      const read = reads.shift()
      if (!read || read === "fails") throw new Error("relay read failed")
      return snapshot(read)
    },
  } as unknown as CommerceInbox
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("a failed background inbox read", () => {
  it("is cleared by a later complete background read, not by a partial or failed one", async () => {
    const events: string[] = []
    stop = observeInbox(
      inboxReading(["fails", "partial", "fails", "complete"]),
      true,
      () => {},
      () => events.push("failed"),
      () => events.push("recovered")
    )
    await settle()
    expect(events).toEqual(["failed"])

    listeners.get("focus")!()
    await settle()
    expect(events).toEqual(["failed"])

    listeners.get("online")!()
    await settle()
    expect(events).toEqual(["failed", "failed"])

    listeners.get("focus")!()
    await settle()
    expect(events).toEqual(["failed", "failed", "recovered"])
  })
})
