export function formatWalletMsatsAsSats(msats: number): string {
  return Math.floor(msats / 1_000).toLocaleString()
}

export function formatBalanceFreshness(
  fetchedAt: number | null,
  nowMs = Date.now()
): string | null {
  if (!fetchedAt) return null

  const elapsedSeconds = Math.max(0, Math.floor((nowMs - fetchedAt) / 1000))
  if (elapsedSeconds < 60) return "Updated just now"

  const elapsedMinutes = Math.floor(elapsedSeconds / 60)
  if (elapsedMinutes < 60) {
    return `Updated ${elapsedMinutes} min ago`
  }

  const elapsedHours = Math.floor(elapsedMinutes / 60)
  if (elapsedHours < 24) {
    return `Updated ${elapsedHours} hr ago`
  }

  const elapsedDays = Math.floor(elapsedHours / 24)
  return `Updated ${elapsedDays} day${elapsedDays === 1 ? "" : "s"} ago`
}
