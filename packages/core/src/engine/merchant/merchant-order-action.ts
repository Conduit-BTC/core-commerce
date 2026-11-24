export async function runExclusiveOrderAction<T>(
  lock: { current: boolean },
  action: () => Promise<T>
): Promise<T> {
  if (lock.current) {
    throw new Error("Another order action is already in progress.")
  }
  lock.current = true
  try {
    return await action()
  } finally {
    lock.current = false
  }
}
