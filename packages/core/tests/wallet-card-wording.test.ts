/**
 * Known issues batch 2: the wallet card both apps share said "Used for
 * spending at checkout" on the seller app, which has no checkout. The
 * default spending wallet now reads "Default for spending" in both.
 *
 * The shared Wallets screen is rendered on the server (no DOM in bun test)
 * with one ready Connected Wallet that is the default for spending.
 */
import { describe, expect, it } from "bun:test"
import { createElement } from "react"
import { renderToString } from "react-dom/server"
import { Wallets } from "../../ui/src/components/Wallets"

const wallet = {
  id: "wallet-1",
  kind: "external",
  providerId: "nwc",
  label: "Seller wallet",
  network: "mainnet",
  capabilities: ["pay_invoice", "receive"],
  status: "active",
  defaultIntents: ["pay_invoice"],
  createdAt: 1,
  updatedAt: 1,
}

function renderWallets(): string {
  return renderToString(
    createElement(Wallets, {
      auth: { accountPubkey: "a".repeat(64), authGeneration: 1 } as never,
      wallets: {
        wallets: [wallet],
        connectedWallets: [wallet],
        runtime: {
          [wallet.id]: { status: "ready", balanceMsats: 21_000, error: null },
        },
        nwcSnapshots: {},
        loading: false,
        initializationError: null,
      } as never,
      addressController: { confirmed: false, existing: null } as never,
      onSuggestAddress: () => {},
    })
  )
}

describe("the default spending wallet's card", () => {
  it("says it is the default for spending, without naming a checkout", () => {
    const html = renderWallets()
    expect(html).toContain("Default for spending")
    expect(html).not.toContain("at checkout")
  })
})
