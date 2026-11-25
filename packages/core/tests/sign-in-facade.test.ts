import { describe, expect, it } from "bun:test"
import type { AuthContextValue } from "../src"
import type { AccountSigner } from "../src/engine/ports/nostr-event-signer"
import { getCurrentUser, getLoginActions } from "../src/react/login"

const pubkey = "a".repeat(64)
const signer = { pubkey } as AccountSigner

describe("sign-in facade over useAuth", () => {
  it("returns the session's pubkey and signer when connected", () => {
    const user = getCurrentUser({ status: "connected", pubkey, signer })
    expect(user).toEqual({ pubkey, signer })
    expect(user?.signer).toBe(signer)
  })

  it("returns undefined when signed out or not yet connected", () => {
    expect(
      getCurrentUser({ status: "disconnected", pubkey: null, signer: null })
    ).toBeUndefined()
    expect(
      getCurrentUser({ status: "restoring", pubkey, signer: null })
    ).toBeUndefined()
    expect(getCurrentUser({ status: "error", pubkey, signer })).toBeUndefined()
  })

  it("maps each action to the existing connect or disconnect call", async () => {
    const calls: unknown[] = []
    const auth: Pick<AuthContextValue, "connect" | "disconnect"> = {
      connect: async (options) => {
        calls.push(options)
      },
      disconnect: async () => {
        calls.push("disconnect")
      },
    }
    const actions = getLoginActions(auth)
    const input = {} as HTMLInputElement

    await actions.extension()
    await actions.bunker("bunker://remote?relay=wss://relay.example")
    await actions.nsec(input)
    await actions.logout()

    expect(calls).toEqual([
      { method: "nip07" },
      {
        method: "nip46",
        nip46Flow: "bunker",
        bunkerUri: "bunker://remote?relay=wss://relay.example",
      },
      { method: "local", localKeyInput: input },
      "disconnect",
    ])
    expect((calls[2] as { localKeyInput: unknown }).localKeyInput).toBe(input)
  })
})
