export function createSerialOperationQueue() {
  let tail = Promise.resolve()

  return {
    enqueue<T>(operation: () => Promise<T>): Promise<T> {
      const next = tail.then(operation, operation)
      tail = next.then(
        () => undefined,
        () => undefined
      )
      return next
    },
  }
}
