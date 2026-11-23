export function uniqueRelayUrls(urls: readonly string[]): string[] {
  return Array.from(new Set(urls))
}
