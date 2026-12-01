// Checkout's own read of a saved wallet whose reported balance or budget
// stops pay now. Every route reuses a reading younger than 30 s, so a buyer
// who topped the wallet up after the cart read it would stay blocked here.
import { useEffect, useRef } from "react"

/** Never more often than this, however often the block comes and goes. */
const MIN_READ_INTERVAL_MS = 10_000
const READ_INTERVAL_MS = 30_000

/**
 * While `blocked`, reads the wallet's balance and budget again: at once,
 * then every 30 s and when the tab is shown again, at most every 10 s from
 * the end of the last read. The block holds while a read runs (the amounts
 * last read stand until one replaces them).
 */
export function useBlockedWalletRefresh(
  walletId: string | null,
  blocked: boolean,
  refreshBalance: (walletId: string) => Promise<void>
): void {
  const lastRead = useRef<{ walletId: string; at: number } | null>(null)
  useEffect(() => {
    if (!walletId || !blocked) return
    if (typeof window === "undefined" || typeof document === "undefined") return
    const read = () => {
      if (document.visibilityState === "hidden") return
      const last = lastRead.current
      if (
        last?.walletId === walletId &&
        Date.now() - last.at < MIN_READ_INTERVAL_MS
      )
        return
      lastRead.current = { walletId, at: Date.now() }
      void refreshBalance(walletId)
        .catch(() => {
          // The wallet's own state carries the error.
        })
        .finally(() => {
          lastRead.current = { walletId, at: Date.now() }
        })
    }
    read()
    const interval = window.setInterval(read, READ_INTERVAL_MS)
    window.addEventListener("focus", read)
    document.addEventListener("visibilitychange", read)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener("focus", read)
      document.removeEventListener("visibilitychange", read)
    }
  }, [walletId, blocked, refreshBalance])
}
