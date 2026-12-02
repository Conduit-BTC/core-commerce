import { describe, expect, it } from "bun:test"
import { pairRemoteSignerFromNostrConnect } from "../src/platform-web/signers/remote-signer"

// Devin's review of #97: under local mock isolation the pairing relays are
// the local ws:// relay, which a phone signer can't reach. Pairing refuses
// with a message that says why and what to use instead (no public relay is
// opened during a local test run).
describe("remote-signer pairing in local mock mode", () => {
  it("explains that a phone signer needs a public wss:// relay", async () => {
    await expect(
      pairRemoteSignerFromNostrConnect(["ws://127.0.0.1:7777"])
    ).rejects.toThrow(
      "Pairing a phone signer needs a public wss:// relay, and this local test mode uses only the local relay. Sign in with a browser extension or a secret key here."
    )
  })
})
