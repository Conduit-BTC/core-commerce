/**
 * Known issues batch 23 (Devin's review of batch 2): checkout reused a
 * wallet balance the cart had read less than 30 s before. A buyer who topped
 * the wallet up in between stayed blocked from paying at checkout ("balance
 * is below this invoice total"), and waiting on the page did not read it
 * again. Checkout now reads the wallet again whenever its balance or budget
 * is what blocks pay now: at once, then every 30 s and when the tab is shown
 * again, never more often than every 10 s.
 *
 * The hook renders with react-dom (no DOM); window events are captured.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  expect,
  it,
  setSystemTime,
} from "bun:test"
import { useBlockedWalletRefresh } from "../src/react/useBlockedWalletRefresh"
import { installHookWindow, renderHook } from "./support/render-hook"

const listeners = new Map<string, () => void>()
const globals = globalThis as Record<string, unknown>
let restoreWindow: () => void

beforeAll(() => {
  restoreWindow = installHookWindow()
  const window = globals.window as Record<string, unknown>
  window.addEventListener = (type: string, listener: () => void) =>
    listeners.set(type, listener)
  window.removeEventListener = (type: string) => listeners.delete(type)
  window.setInterval = () => 1
  window.clearInterval = () => {}
  globals.document = {
    visibilityState: "visible",
    addEventListener: () => {},
    removeEventListener: () => {},
  }
})

afterEach(() => setSystemTime())

afterAll(() => {
  restoreWindow()
  delete globals.document
})

it("known issues 23: a balance that blocks pay now is read again at once, and when the tab is shown again (was: reused for 30 s and never read again on checkout)", async () => {
  const reads: string[] = []
  const refreshBalance = async (walletId: string) => {
    reads.push(walletId)
  }
  let now = 1_000_000
  setSystemTime(new Date(now))
  const view = await renderHook(
    (blocked: boolean) =>
      useBlockedWalletRefresh("wallet-1", blocked, refreshBalance),
    false
  )
  expect(reads).toEqual([])

  await view.rerender(true)
  expect(reads).toEqual(["wallet-1"])

  // The read itself lifts the block while it runs, then the low balance
  // blocks again: no second read so soon.
  await view.rerender(false)
  await view.rerender(true)
  expect(reads).toEqual(["wallet-1"])

  // The buyer comes back from the wallet app.
  now += 11_000
  setSystemTime(new Date(now))
  await view.run(async () => listeners.get("focus")?.())
  expect(reads).toEqual(["wallet-1", "wallet-1"])

  // Not blocked: nothing is read and nothing listens.
  await view.rerender(false)
  expect(listeners.has("focus")).toBe(false)
  await view.unmount()
})
