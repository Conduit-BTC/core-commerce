/**
 * Bounded-concurrency limiter shared by prepared cart reads so a wide cart
 * cannot start an unbounded relay/network wave. FIFO, no starvation.
 */
export function createBoundedLimiter(
  maxConcurrent: number
): <T>(task: () => Promise<T>) => Promise<T> {
  let active = 0
  const waiting: Array<() => void> = []

  const acquire = async (): Promise<void> => {
    if (active < maxConcurrent) {
      active += 1
      return
    }
    await new Promise<void>((resolve) => waiting.push(resolve))
    active += 1
  }

  const releaseSlot = (): void => {
    active -= 1
    waiting.shift()?.()
  }

  return async <T>(task: () => Promise<T>): Promise<T> => {
    await acquire()
    try {
      return await task()
    } finally {
      releaseSlot()
    }
  }
}
