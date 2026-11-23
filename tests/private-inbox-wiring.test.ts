import { describe, expect, it } from "bun:test"
import type {
  EnsurePrivateInboxOutcome,
  InboxDeclarationStatus,
} from "@conduit/core"
import { getOrderReplyInboxNotice } from "../apps/market/src/lib/order-reply-inbox-notice"
import {
  getProductInboxPublishStep,
  privateInboxSetupAllowsPublish,
} from "../apps/merchant/src/lib/productInboxReadiness"

const statuses: InboxDeclarationStatus[] = [
  "loading",
  "ready",
  "not_observed",
  "signed_empty",
  "malformed",
  "lookup_partial",
  "lookup_unavailable",
]

describe("merchant first product publish and the private inbox", () => {
  it("sets the inbox up automatically only when it is conclusively absent", () => {
    expect(
      Object.fromEntries(
        statuses.map((status) => [
          status,
          getProductInboxPublishStep(status, false, true),
        ])
      )
    ).toEqual({
      loading: "guidance",
      ready: "publish",
      not_observed: "setup_inbox",
      signed_empty: "guidance",
      malformed: "guidance",
      lookup_partial: "guidance",
      lookup_unavailable: "guidance",
    })
  })

  it("publishes edits and unchecked listings without an inbox step", () => {
    for (const status of statuses) {
      expect(getProductInboxPublishStep(status, true, true)).toBe("publish")
      expect(getProductInboxPublishStep(status, false, false)).toBe("publish")
    }
  })

  it("continues to publish after setup only when the inbox is usable", () => {
    const outcomes: EnsurePrivateInboxOutcome[] = [
      { status: "already_ready", relayUrls: [] },
      { status: "created", relayUrls: [], eventId: "id", delivered: true },
      { status: "could_not_check", reason: "lookup_partial" },
      { status: "needs_user_action", reason: "signed_empty" },
      { status: "signer_declined" },
      { status: "failed", message: "x" },
    ]
    expect(outcomes.map(privateInboxSetupAllowsPublish)).toEqual([
      true,
      true,
      false,
      false,
      false,
      false,
    ])
  })
})

describe("buyer notice about merchant replies", () => {
  it("is silent while checking and when the inbox is ready", () => {
    expect(getOrderReplyInboxNotice("loading")).toBeNull()
    expect(getOrderReplyInboxNotice("ready")).toBeNull()
  })

  it("warns for every state in which replies may not arrive", () => {
    for (const status of statuses.slice(2)) {
      expect(getOrderReplyInboxNotice(status)).toContain(
        "Merchant replies to your orders may not reach you"
      )
    }
  })

  it("does not call an incomplete lookup a missing setup", () => {
    expect(getOrderReplyInboxNotice("lookup_partial")).toContain(
      "could not confirm"
    )
    expect(getOrderReplyInboxNotice("lookup_unavailable")).toContain(
      "could not confirm"
    )
  })
})
