/**
 * Money-path batch 36 (real-payment run, 2026-11-22): the public Lightning
 * address was published lowercased. A provider may treat the address's
 * name as case-sensitive, so it is now published as the seller or shopper
 * typed it (trimmed); the checks that compare addresses already ignore case.
 *
 * `useWalletAddress` rendered with react-dom (`support/render-hook.ts`); the
 * account, the profile read and the profile publisher are stand-ins, so
 * nothing reaches a signer or a relay.
 */
import { afterAll, beforeAll, expect, it, spyOn } from "bun:test"
import * as authContext from "../src/react/AuthContext"
import * as profileHook from "../src/react/useProfile"
import * as updateProfileHook from "../src/react/useUpdateProfile"
import { useWalletAddress } from "../src/react/useWalletAddress"
import { config, configure, defineConduitConfig } from "../src/config"
import { normalizeLud16 } from "../src/protocol/orders/merchant-payment-verification"
import { assertProfileAddressChoice } from "../src/protocol/identity/profile-payload"
import { installHookWindow, renderHook } from "./support/render-hook"

const OWNER = "a".repeat(64)
const published: Array<{ lud16: string }> = []
const stubs: Array<{ mockRestore(): void }> = []
let restoreWindow: () => void

beforeAll(() => {
  restoreWindow = installHookWindow()
  stubs.push(
    spyOn(authContext, "useAuth").mockReturnValue({
      accountPubkey: OWNER,
      authGeneration: 1,
      signerReadiness: "ready",
      isAuthGenerationCurrent: () => true,
      isAccountIdentityCurrent: () => true,
    } as never),
    spyOn(profileHook, "useProfile").mockReturnValue({
      profileContext: null,
      evidenceData: { lud16: "old@wallet.example" },
      refetch: async () => ({}),
    } as never),
    spyOn(updateProfileHook, "useUpdateProfile").mockReturnValue({
      isPending: false,
      mutateAsync: async (input: { lud16: string }) => {
        published.push(input)
      },
    } as never)
  )
})
afterAll(() => {
  for (const stub of stubs) stub.mockRestore()
  restoreWindow()
})

it("money-path 36: saves the address as typed, trimmed (was: lowercased)", async () => {
  const view = await renderHook(
    () =>
      useWalletAddress({
        suggestion: null,
        onDismiss: () => {},
        appId: "merchant",
      }),
    undefined
  )
  let saved = false
  await view.run(async () => {
    saved = await view.result.save("  Satoshi.Nakamoto@Wallet.Example  ")
  })
  expect(saved).toBe(true)
  expect(published).toEqual([{ lud16: "Satoshi.Nakamoto@Wallet.Example" }])
  expect(view.result.draft).toBe("Satoshi.Nakamoto@Wallet.Example")

  // An invalid address is still refused, whatever its case.
  await view.run(async () => {
    saved = await view.result.save("Not An Address")
  })
  expect(saved).toBe(false)
  expect(published).toHaveLength(1)
  await view.unmount()
})

it("an address over the store's profile.maxLengths.lud16 is refused, not published (Devin, #97)", async () => {
  const original = { ...config }
  configure(
    defineConduitConfig({
      network: { defaultRelay: "wss://relay.example.com" },
      profile: { maxLengths: { lud16: 20 } },
    })
  )
  try {
    const view = await renderHook(
      () =>
        useWalletAddress({
          suggestion: null,
          onDismiss: () => {},
          appId: "merchant",
        }),
      undefined
    )
    const before = published.length
    let saved = true
    await view.run(async () => {
      saved = await view.result.save("a-long-name@wallet.example")
    })
    expect(saved).toBe(false)
    expect(published).toHaveLength(before)
    expect(view.result.error).toBe(
      "Lightning addresses can be at most 20 characters here."
    )
    await view.unmount()
  } finally {
    configure(original)
  }
})

it("comparisons of the published address ignore case", () => {
  expect(normalizeLud16("Satoshi.Nakamoto@Wallet.Example")).toBe(
    "satoshi.nakamoto@wallet.example"
  )
  expect(() =>
    assertProfileAddressChoice(
      JSON.stringify({ name: "Shop", lud16: "Satoshi@Wallet.Example" }),
      "satoshi@wallet.example"
    )
  ).not.toThrow()
})
