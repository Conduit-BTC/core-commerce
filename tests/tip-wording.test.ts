/**
 * Known issues batch 33 (owner decision D11): the tip dialog ("Help us build
 * a more open market.") and the seller's completed-order panel ("Glad you
 * fulfilled this order? Support the project.") spoke of Conduit's mission in
 * every store. They now use neutral wording, or the store's own tip message
 * (`tips.message`) when it sets one (`getStoreTipMessage`).
 */
import { describe, expect, it } from "bun:test"
import { getStoreTipMessage } from "../packages/ui/src/components/ProjectTip"

describe("the store's own tip message", () => {
  it("is none while tips.message is the default", () => {
    expect(
      getStoreTipMessage({ message: "Supporting My Shop." }, "My Shop")
    ).toBeNull()
  })

  it("is the message a store set", () => {
    expect(
      getStoreTipMessage(
        { message: "Supporting Conduit's open market mission." },
        "Conduit"
      )
    ).toBe("Supporting Conduit's open market mission.")
  })
})
