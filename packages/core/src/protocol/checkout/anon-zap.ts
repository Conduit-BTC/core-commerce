export type AnonZapRequestDraft = {
  kind: number
  createdAt: number
  content: string
  tags: string[][]
}

export type SignedAnonZapRequest = {
  id: string
  rawEvent: unknown
}

/**
 * A relay URL a zap request may name: wss://, or ws:// on this machine, with
 * no credentials, query string or fragment.
 */
export function isAllowedRelayUrl(raw: string): boolean {
  try {
    const url = new URL(raw)
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1"
    return (
      (url.protocol === "wss:" || (url.protocol === "ws:" && local)) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    )
  } catch {
    return false
  }
}
