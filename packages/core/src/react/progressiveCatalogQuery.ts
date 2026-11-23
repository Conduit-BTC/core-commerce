import type { QueryClient, QueryKey } from "@tanstack/react-query"

/** One query owns a catalog stream, so matching consumers share its in-flight read. */
export function createProgressiveCatalogQuery<T>(input: {
  queryClient: QueryClient
  queryKey: QueryKey
  read: (onProgress: (snapshot: T) => void, signal: AbortSignal) => Promise<T>
  isCurrent: () => boolean
}): (context: { signal: AbortSignal }) => Promise<T> {
  return async ({ signal }) => {
    let pending: T | undefined
    let flushHandle: number | null = null
    let active = true
    const isCurrent = () => active && !signal.aborted && input.isCurrent()
    const flush = () => {
      flushHandle = null
      if (!isCurrent() || pending === undefined) return
      input.queryClient.setQueryData(input.queryKey, pending)
      pending = undefined
    }
    const schedule = () => {
      if (flushHandle !== null) return
      flushHandle =
        typeof requestAnimationFrame === "function"
          ? requestAnimationFrame(flush)
          : (setTimeout(flush, 16) as unknown as number)
    }
    const clearScheduled = () => {
      if (flushHandle === null) return
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(flushHandle)
      } else {
        clearTimeout(flushHandle)
      }
      flushHandle = null
    }

    try {
      const result = await input.read((snapshot) => {
        if (!isCurrent()) return
        pending = snapshot
        schedule()
      }, signal)
      signal.throwIfAborted()
      if (!input.isCurrent())
        throw new DOMException("Catalog scope changed", "AbortError")
      return result
    } catch (error) {
      // Keep the latest authoritative cumulative result if later relays fail.
      if (isCurrent() && pending !== undefined) flush()
      throw error
    } finally {
      active = false
      clearScheduled()
    }
  }
}
